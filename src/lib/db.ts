/**
 * The Passport Registry.
 *
 * The separation this file exists to enforce: the image carries only a
 * passport *id*. Everything about what that passport permits lives here, and
 * can be changed at any time without touching a single copy of the image
 * already in circulation. Revoke a permit at 7:25 and the editor that checks
 * at 7:26 sees the revocation.
 *
 * SQLite via `node:sqlite` — no external database process to fail on demo day.
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  DEFAULT_POLICY,
  normalizePolicy,
  type Operation,
  type Permit,
  type Policy,
} from "./policy";
import { signDocument, verifyDocument } from "./signing";
import { generatePassportId } from "./watermark/payload";

const DATA_DIR = path.join(process.cwd(), "data");
export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  display_name  TEXT NOT NULL,
  role          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS passports (
  id             TEXT PRIMARY KEY,
  owner_id       TEXT NOT NULL REFERENCES users(id),
  entity_id      TEXT NOT NULL,
  subject_label  TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  created_at     TEXT NOT NULL,
  revoked        INTEGER NOT NULL DEFAULT 0
);

-- Policies are versioned rather than mutated: a decision made last Tuesday
-- should still be explainable against the rules that were live last Tuesday.
CREATE TABLE IF NOT EXISTS passport_policies (
  passport_id  TEXT NOT NULL REFERENCES passports(id),
  version      INTEGER NOT NULL,
  policy_json  TEXT NOT NULL,
  signature    TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  PRIMARY KEY (passport_id, version)
);

CREATE TABLE IF NOT EXISTS assets (
  id             TEXT PRIMARY KEY,
  passport_id    TEXT NOT NULL REFERENCES passports(id),
  owner_id       TEXT NOT NULL REFERENCES users(id),
  filename       TEXT NOT NULL,
  width          INTEGER NOT NULL,
  height         INTEGER NOT NULL,
  protected_file TEXT NOT NULL,
  psnr           REAL NOT NULL,
  redundancy     INTEGER NOT NULL,
  created_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS protected_entities (
  id          TEXT PRIMARY KEY,
  passport_id TEXT NOT NULL REFERENCES passports(id),
  asset_id    TEXT REFERENCES assets(id),
  label       TEXT NOT NULL,
  bbox_json   TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS permission_requests (
  id               TEXT PRIMARY KEY,
  passport_id      TEXT NOT NULL REFERENCES passports(id),
  requester_id     TEXT NOT NULL,
  requester_label  TEXT NOT NULL,
  prompt           TEXT NOT NULL,
  operations_json  TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL,
  status           TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  decided_at       TEXT,
  permit_id        TEXT,
  deny_reason      TEXT
);

CREATE TABLE IF NOT EXISTS permits (
  id                      TEXT PRIMARY KEY,
  passport_id             TEXT NOT NULL REFERENCES passports(id),
  request_id              TEXT NOT NULL REFERENCES permission_requests(id),
  requester_id            TEXT NOT NULL,
  allowed_operations_json TEXT NOT NULL,
  context_json            TEXT NOT NULL,
  issued_at               TEXT NOT NULL,
  expires_at              TEXT NOT NULL,
  status                  TEXT NOT NULL,
  signature               TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receipts (
  id          TEXT PRIMARY KEY,
  passport_id TEXT NOT NULL,
  kind        TEXT NOT NULL,
  decision    TEXT,
  summary     TEXT NOT NULL,
  actor       TEXT NOT NULL,
  detail_json TEXT,
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_receipts_passport ON receipts(passport_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_requests_passport ON permission_requests(passport_id, created_at DESC);
`;

// Next.js dev reloads modules; the connection must not be reopened per reload.
const globalForDb = globalThis as unknown as { __apDb?: DatabaseSync };

function connect(): DatabaseSync {
  if (globalForDb.__apDb) return globalForDb.__apDb;
  mkdirSync(UPLOAD_DIR, { recursive: true });
  const db = new DatabaseSync(path.join(DATA_DIR, "passport.db"));
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  globalForDb.__apDb = db;
  return db;
}

export const db = () => connect();

const now = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export interface User {
  id: string;
  display_name: string;
  role: string;
  created_at: string;
}

export function upsertUser(id: string, displayName: string, role: string): User {
  const d = db();
  d.prepare(
    `INSERT INTO users (id, display_name, role, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name`,
  ).run(id, displayName, role, now());
  return d.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as User;
}

export function getUser(id: string): User | null {
  return (db().prepare("SELECT * FROM users WHERE id = ?").get(id) as
    | User
    | undefined) ?? null;
}

// ---------------------------------------------------------------------------
// Passports
// ---------------------------------------------------------------------------

export interface PassportRecord {
  passport_id: string;
  owner_id: string;
  entity_id: string;
  subject_label: string;
  policy_version: number;
  policy: Policy;
  created_at: string;
  signature: string;
  signatureValid: boolean;
  revoked: boolean;
}

/** The bytes that get signed. Changing any of them invalidates the signature. */
function passportDocument(p: {
  passport_id: string;
  entity_id: string;
  owner_id: string;
  policy_version: number;
  policy: Policy;
  created_at: string;
}) {
  return {
    passport_id: p.passport_id,
    entity_id: p.entity_id,
    owner_id: p.owner_id,
    policy_version: p.policy_version,
    policy: p.policy,
    created_at: p.created_at,
  };
}

export class PassportIdTakenError extends Error {
  constructor(readonly passportId: string) {
    super(`Passport ${passportId} already exists in this registry.`);
    this.name = "PassportIdTakenError";
  }
}

export function createPassport(input: {
  ownerId: string;
  subjectLabel: string;
  policy?: Partial<Record<string, string>>;
  passportId?: string;
}): PassportRecord {
  const d = db();
  const taken = (id: string) =>
    Boolean(d.prepare("SELECT 1 FROM passports WHERE id = ?").get(id));

  let passportId: string;
  if (input.passportId) {
    // An explicitly requested id is honoured or refused — never quietly swapped
    // for another. A caller that asked for P-A7F291 and silently received
    // something else would only find out when the demo pointed at the wrong
    // document.
    if (taken(input.passportId)) {
      throw new PassportIdTakenError(input.passportId);
    }
    passportId = input.passportId;
  } else {
    // 24 bits of id space: collisions are unlikely, but the registry must never
    // hand two people the same identifier.
    passportId = generatePassportId();
    while (taken(passportId)) passportId = generatePassportId();
  }

  const entityId = "E" + randomUUID().slice(0, 8).toUpperCase();
  const policy = input.policy ? normalizePolicy(input.policy) : { ...DEFAULT_POLICY };
  const createdAt = now();

  const doc = passportDocument({
    passport_id: passportId,
    entity_id: entityId,
    owner_id: input.ownerId,
    policy_version: 1,
    policy,
    created_at: createdAt,
  });
  const signature = signDocument(doc);

  d.prepare(
    `INSERT INTO passports (id, owner_id, entity_id, subject_label, policy_version, created_at, revoked)
     VALUES (?, ?, ?, ?, 1, ?, 0)`,
  ).run(passportId, input.ownerId, entityId, input.subjectLabel, createdAt);

  d.prepare(
    `INSERT INTO passport_policies (passport_id, version, policy_json, signature, created_at)
     VALUES (?, 1, ?, ?, ?)`,
  ).run(passportId, JSON.stringify(policy), signature, createdAt);

  return {
    passport_id: passportId,
    owner_id: input.ownerId,
    entity_id: entityId,
    subject_label: input.subjectLabel,
    policy_version: 1,
    policy,
    created_at: createdAt,
    signature,
    signatureValid: true,
    revoked: false,
  };
}

export function getPassport(passportId: string): PassportRecord | null {
  const d = db();
  const row = d
    .prepare("SELECT * FROM passports WHERE id = ?")
    .get(passportId) as
    | {
        id: string;
        owner_id: string;
        entity_id: string;
        subject_label: string;
        policy_version: number;
        created_at: string;
        revoked: number;
      }
    | undefined;
  if (!row) return null;

  const pol = d
    .prepare(
      "SELECT policy_json, signature FROM passport_policies WHERE passport_id = ? AND version = ?",
    )
    .get(passportId, row.policy_version) as
    | { policy_json: string; signature: string }
    | undefined;
  if (!pol) return null;

  const policy = normalizePolicy(JSON.parse(pol.policy_json));
  const doc = passportDocument({
    passport_id: row.id,
    entity_id: row.entity_id,
    owner_id: row.owner_id,
    policy_version: row.policy_version,
    policy,
    created_at: row.created_at,
  });

  return {
    passport_id: row.id,
    owner_id: row.owner_id,
    entity_id: row.entity_id,
    subject_label: row.subject_label,
    policy_version: row.policy_version,
    policy,
    created_at: row.created_at,
    signature: pol.signature,
    // Verified on every read, not trusted because we wrote it.
    signatureValid: verifyDocument(doc, pol.signature),
    revoked: row.revoked === 1,
  };
}

export function listPassports(ownerId: string): PassportRecord[] {
  const ids = db()
    .prepare("SELECT id FROM passports WHERE owner_id = ? ORDER BY created_at DESC")
    .all(ownerId) as unknown as Array<{ id: string }>;
  return ids
    .map((r) => getPassport(r.id))
    .filter((p): p is PassportRecord => p !== null);
}

/** Change the rules. Creates a new signed version; old copies of the image are unaffected. */
export function updatePolicy(
  passportId: string,
  policyInput: Partial<Record<string, string>>,
): PassportRecord | null {
  const d = db();
  const existing = getPassport(passportId);
  if (!existing) return null;

  const policy = normalizePolicy(policyInput);
  const version = existing.policy_version + 1;
  const createdAt = now();
  const signature = signDocument(
    passportDocument({
      passport_id: passportId,
      entity_id: existing.entity_id,
      owner_id: existing.owner_id,
      policy_version: version,
      policy,
      // The passport's own creation time, not this version's. It identifies the
      // document; using the version timestamp here would sign something the
      // verifier never reconstructs, and every read after an edit would report
      // a broken signature.
      created_at: existing.created_at,
    }),
  );

  d.prepare(
    `INSERT INTO passport_policies (passport_id, version, policy_json, signature, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(passportId, version, JSON.stringify(policy), signature, createdAt);
  d.prepare("UPDATE passports SET policy_version = ? WHERE id = ?").run(
    version,
    passportId,
  );

  return getPassport(passportId);
}

// ---------------------------------------------------------------------------
// Assets and entities
// ---------------------------------------------------------------------------

export interface AssetRecord {
  id: string;
  passport_id: string;
  owner_id: string;
  filename: string;
  width: number;
  height: number;
  protected_file: string;
  psnr: number;
  redundancy: number;
  created_at: string;
}

export function createAsset(input: Omit<AssetRecord, "id" | "created_at">): AssetRecord {
  const id = "A" + randomUUID().slice(0, 8).toUpperCase();
  const createdAt = now();
  db()
    .prepare(
      `INSERT INTO assets (id, passport_id, owner_id, filename, width, height, protected_file, psnr, redundancy, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.passport_id,
      input.owner_id,
      input.filename,
      input.width,
      input.height,
      input.protected_file,
      input.psnr,
      input.redundancy,
      createdAt,
    );
  return { ...input, id, created_at: createdAt };
}

export function getAsset(id: string): AssetRecord | null {
  return (
    (db().prepare("SELECT * FROM assets WHERE id = ?").get(id) as
      | AssetRecord
      | undefined) ?? null
  );
}

export function getAssetForPassport(passportId: string): AssetRecord | null {
  return (
    (db()
      .prepare(
        "SELECT * FROM assets WHERE passport_id = ? ORDER BY created_at DESC LIMIT 1",
      )
      .get(passportId) as AssetRecord | undefined) ?? null
  );
}

export interface EntityRecord {
  id: string;
  passport_id: string;
  asset_id: string | null;
  label: string;
  bbox: { x: number; y: number; width: number; height: number } | null;
  created_at: string;
}

export function createEntity(input: {
  entityId: string;
  passportId: string;
  assetId: string | null;
  label: string;
  bbox: { x: number; y: number; width: number; height: number } | null;
}): EntityRecord {
  const createdAt = now();
  db()
    .prepare(
      `INSERT INTO protected_entities (id, passport_id, asset_id, label, bbox_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.entityId,
      input.passportId,
      input.assetId,
      input.label,
      input.bbox ? JSON.stringify(input.bbox) : null,
      createdAt,
    );
  return {
    id: input.entityId,
    passport_id: input.passportId,
    asset_id: input.assetId,
    label: input.label,
    bbox: input.bbox,
    created_at: createdAt,
  };
}

export function getEntityForPassport(passportId: string): EntityRecord | null {
  const row = db()
    .prepare("SELECT * FROM protected_entities WHERE passport_id = ? LIMIT 1")
    .get(passportId) as
    | {
        id: string;
        passport_id: string;
        asset_id: string | null;
        label: string;
        bbox_json: string | null;
        created_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    passport_id: row.passport_id,
    asset_id: row.asset_id,
    label: row.label,
    bbox: row.bbox_json ? JSON.parse(row.bbox_json) : null,
    created_at: row.created_at,
  };
}

// ---------------------------------------------------------------------------
// Permission requests
// ---------------------------------------------------------------------------

export type RequestStatus = "pending" | "approved" | "denied";

export interface PermissionRequestRecord {
  id: string;
  passport_id: string;
  requester_id: string;
  requester_label: string;
  prompt: string;
  operations: Operation[];
  duration_seconds: number;
  status: RequestStatus;
  created_at: string;
  decided_at: string | null;
  permit_id: string | null;
  deny_reason: string | null;
}

export function createPermissionRequest(input: {
  passportId: string;
  requesterId: string;
  requesterLabel: string;
  prompt: string;
  operations: Operation[];
  durationSeconds: number;
}): PermissionRequestRecord {
  const id = "REQ-" + String(Math.floor(10000 + Math.random() * 89999));
  const createdAt = now();
  db()
    .prepare(
      `INSERT INTO permission_requests
        (id, passport_id, requester_id, requester_label, prompt, operations_json, duration_seconds, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    )
    .run(
      id,
      input.passportId,
      input.requesterId,
      input.requesterLabel,
      input.prompt,
      JSON.stringify(input.operations),
      input.durationSeconds,
      createdAt,
    );
  return {
    id,
    passport_id: input.passportId,
    requester_id: input.requesterId,
    requester_label: input.requesterLabel,
    prompt: input.prompt,
    operations: input.operations,
    duration_seconds: input.durationSeconds,
    status: "pending",
    created_at: createdAt,
    decided_at: null,
    permit_id: null,
    deny_reason: null,
  };
}

interface RawRequest {
  id: string;
  passport_id: string;
  requester_id: string;
  requester_label: string;
  prompt: string;
  operations_json: string;
  duration_seconds: number;
  status: RequestStatus;
  created_at: string;
  decided_at: string | null;
  permit_id: string | null;
  deny_reason: string | null;
}

const hydrateRequest = (r: RawRequest): PermissionRequestRecord => ({
  ...r,
  operations: JSON.parse(r.operations_json) as Operation[],
});

export function getRequest(id: string): PermissionRequestRecord | null {
  const row = db()
    .prepare("SELECT * FROM permission_requests WHERE id = ?")
    .get(id) as RawRequest | undefined;
  return row ? hydrateRequest(row) : null;
}

export function listRequestsForOwner(ownerId: string): PermissionRequestRecord[] {
  const rows = db()
    .prepare(
      `SELECT r.* FROM permission_requests r
       JOIN passports p ON p.id = r.passport_id
       WHERE p.owner_id = ?
       ORDER BY r.created_at DESC`,
    )
    .all(ownerId) as unknown as RawRequest[];
  return rows.map(hydrateRequest);
}

export function listRequestsForRequester(
  requesterId: string,
): PermissionRequestRecord[] {
  const rows = db()
    .prepare(
      "SELECT * FROM permission_requests WHERE requester_id = ? ORDER BY created_at DESC",
    )
    .all(requesterId) as unknown as RawRequest[];
  return rows.map(hydrateRequest);
}

// ---------------------------------------------------------------------------
// Permits
// ---------------------------------------------------------------------------

function permitDocument(p: Omit<Permit, "signature">) {
  return {
    permit_id: p.permit_id,
    passport_id: p.passport_id,
    requester_id: p.requester_id,
    allowed_operations: p.allowed_operations,
    context: p.context,
    issued_at: p.issued_at,
    expires_at: p.expires_at,
  };
}

/**
 * Approving a request never edits the passport. The passport is the standing
 * policy; a permit is a scoped, expiring exception granted to one requester.
 */
export function issuePermit(input: {
  request: PermissionRequestRecord;
  allowedOperations: Operation[];
  durationSeconds: number;
}): Permit {
  const d = db();
  const permitId = "PERMIT-" + String(Math.floor(10000 + Math.random() * 89999));
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + input.durationSeconds * 1000);

  // What the permit explicitly does NOT authorise, recorded alongside it, so a
  // permit can never be read as a general licence.
  const context = {
    political_endorsement: false,
    adult_content: false,
    face_cloning: false,
    ai_training: false,
  };

  const unsigned: Omit<Permit, "signature"> = {
    permit_id: permitId,
    passport_id: input.request.passport_id,
    requester_id: input.request.requester_id,
    allowed_operations: input.allowedOperations,
    context,
    issued_at: issuedAt.toISOString(),
    expires_at: expiresAt.toISOString(),
    status: "active",
  };
  const signature = signDocument(permitDocument(unsigned));

  d.prepare(
    `INSERT INTO permits
      (id, passport_id, request_id, requester_id, allowed_operations_json, context_json, issued_at, expires_at, status, signature)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
  ).run(
    permitId,
    unsigned.passport_id,
    input.request.id,
    unsigned.requester_id,
    JSON.stringify(input.allowedOperations),
    JSON.stringify(context),
    unsigned.issued_at,
    unsigned.expires_at,
    signature,
  );

  d.prepare(
    "UPDATE permission_requests SET status = 'approved', decided_at = ?, permit_id = ? WHERE id = ?",
  ).run(now(), permitId, input.request.id);

  return { ...unsigned, signature };
}

export function denyRequest(requestId: string, reason?: string): void {
  db()
    .prepare(
      "UPDATE permission_requests SET status = 'denied', decided_at = ?, deny_reason = ? WHERE id = ?",
    )
    .run(now(), reason ?? null, requestId);
}

interface RawPermit {
  id: string;
  passport_id: string;
  request_id: string;
  requester_id: string;
  allowed_operations_json: string;
  context_json: string;
  issued_at: string;
  expires_at: string;
  status: string;
  signature: string;
}

function hydratePermit(r: RawPermit): Permit & { signatureValid: boolean } {
  const permit: Permit = {
    permit_id: r.id,
    passport_id: r.passport_id,
    requester_id: r.requester_id,
    allowed_operations: JSON.parse(r.allowed_operations_json) as Operation[],
    context: JSON.parse(r.context_json) as Record<string, boolean>,
    issued_at: r.issued_at,
    expires_at: r.expires_at,
    // Expiry is derived at read time, not by a background job — a permit whose
    // clock ran out while nobody was looking is still expired.
    status:
      r.status === "active" && new Date(r.expires_at).getTime() <= Date.now()
        ? "expired"
        : (r.status as Permit["status"]),
    signature: r.signature,
  };
  return {
    ...permit,
    signatureValid: verifyDocument(
      permitDocument({ ...permit, status: "active" }),
      r.signature,
    ),
  };
}

export function getPermit(id: string): (Permit & { signatureValid: boolean }) | null {
  const row = db().prepare("SELECT * FROM permits WHERE id = ?").get(id) as
    | RawPermit
    | undefined;
  return row ? hydratePermit(row) : null;
}

/** The permit an editor should present for this requester on this passport. */
export function findUsablePermit(
  passportId: string,
  requesterId: string,
): (Permit & { signatureValid: boolean }) | null {
  const rows = db()
    .prepare(
      `SELECT * FROM permits
       WHERE passport_id = ? AND requester_id = ?
       ORDER BY issued_at DESC`,
    )
    .all(passportId, requesterId) as unknown as RawPermit[];
  const permits = rows.map(hydratePermit);
  return permits.find((p) => p.status === "active") ?? permits[0] ?? null;
}

export function listPermitsForPassport(
  passportId: string,
): Array<Permit & { signatureValid: boolean }> {
  const rows = db()
    .prepare("SELECT * FROM permits WHERE passport_id = ? ORDER BY issued_at DESC")
    .all(passportId) as unknown as RawPermit[];
  return rows.map(hydratePermit);
}

export interface DeletionSummary {
  passport_id: string;
  policy_versions: number;
  assets: number;
  entities: number;
  requests: number;
  permits: number;
  receipts: number;
  files_removed: string[];
}

/**
 * Erase a passport and everything the registry holds about it.
 *
 * A consent system that will not let you withdraw is not a consent system, and
 * withdrawal has to mean the record goes, not that a flag is set. So this is a
 * real delete: policy versions, assets, entities, requests, permits, receipts,
 * and the image files on disk.
 *
 * What it does *not* do is make the distributed copies unprotected. The locator
 * is still in those pixels; the registry simply no longer resolves it. A
 * conforming tool that reads an id it cannot look up refuses to proceed, which
 * is the fail-closed path. Deleting is therefore the most restrictive thing a
 * rights holder can do, not the least.
 *
 * Returns null when the passport does not exist, so the caller can 404 rather
 * than report a success that did nothing.
 */
export function deletePassport(passportId: string): DeletionSummary | null {
  const d = db();
  const existing = d
    .prepare("SELECT id FROM passports WHERE id = ?")
    .get(passportId);
  if (!existing) return null;

  const assets = d
    .prepare("SELECT id FROM assets WHERE passport_id = ?")
    .all(passportId) as unknown as Array<{ id: string }>;

  const count = (sql: string) =>
    (
      d.prepare(sql).get(passportId) as unknown as { n: number } | undefined
    )?.n ?? 0;

  const summary: DeletionSummary = {
    passport_id: passportId,
    policy_versions: count(
      "SELECT COUNT(*) AS n FROM passport_policies WHERE passport_id = ?",
    ),
    assets: assets.length,
    entities: count(
      "SELECT COUNT(*) AS n FROM protected_entities WHERE passport_id = ?",
    ),
    requests: count(
      "SELECT COUNT(*) AS n FROM permission_requests WHERE passport_id = ?",
    ),
    permits: count("SELECT COUNT(*) AS n FROM permits WHERE passport_id = ?"),
    receipts: count("SELECT COUNT(*) AS n FROM receipts WHERE passport_id = ?"),
    files_removed: [],
  };

  // Children before parents: foreign keys are enforced on this connection.
  d.exec("BEGIN");
  try {
    d.prepare("DELETE FROM permits WHERE passport_id = ?").run(passportId);
    d.prepare("DELETE FROM permission_requests WHERE passport_id = ?").run(
      passportId,
    );
    d.prepare("DELETE FROM protected_entities WHERE passport_id = ?").run(
      passportId,
    );
    d.prepare("DELETE FROM assets WHERE passport_id = ?").run(passportId);
    d.prepare("DELETE FROM passport_policies WHERE passport_id = ?").run(
      passportId,
    );
    d.prepare("DELETE FROM receipts WHERE passport_id = ?").run(passportId);
    d.prepare("DELETE FROM passports WHERE id = ?").run(passportId);
    d.exec("COMMIT");
  } catch (err) {
    d.exec("ROLLBACK");
    throw err;
  }

  // Only once the rows are gone: an orphaned row pointing at a missing file is
  // worse than a file with no row.
  for (const asset of assets) {
    for (const name of [`${asset.id}.png`, `${asset.id}.preview.jpg`]) {
      const file = path.join(UPLOAD_DIR, path.basename(name));
      try {
        rmSync(file, { force: true });
        summary.files_removed.push(name);
      } catch {
        // Already gone, or never written. Nothing to recover from.
      }
    }
  }

  return summary;
}

export function revokePermit(permitId: string): boolean {
  const info = db()
    .prepare("UPDATE permits SET status = 'revoked' WHERE id = ? AND status = 'active'")
    .run(permitId);
  return info.changes > 0;
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

export interface Receipt {
  id: string;
  passport_id: string;
  kind: string;
  decision: string | null;
  summary: string;
  actor: string;
  detail: unknown;
  created_at: string;
}

/**
 * Every consequential moment is written down. Without this, "the AI checked
 * and decided" is a claim; with it, it is a record the rights holder can read.
 */
export function recordReceipt(input: {
  passportId: string;
  kind: string;
  decision?: string | null;
  summary: string;
  actor: string;
  detail?: unknown;
}): Receipt {
  const id = "RCP-" + randomUUID().slice(0, 8).toUpperCase();
  const createdAt = now();
  db()
    .prepare(
      `INSERT INTO receipts (id, passport_id, kind, decision, summary, actor, detail_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.passportId,
      input.kind,
      input.decision ?? null,
      input.summary,
      input.actor,
      input.detail ? JSON.stringify(input.detail) : null,
      createdAt,
    );
  return {
    id,
    passport_id: input.passportId,
    kind: input.kind,
    decision: input.decision ?? null,
    summary: input.summary,
    actor: input.actor,
    detail: input.detail ?? null,
    created_at: createdAt,
  };
}

interface RawReceipt {
  id: string;
  passport_id: string;
  kind: string;
  decision: string | null;
  summary: string;
  actor: string;
  detail_json: string | null;
  created_at: string;
}

const hydrateReceipt = (r: RawReceipt): Receipt => ({
  id: r.id,
  passport_id: r.passport_id,
  kind: r.kind,
  decision: r.decision,
  summary: r.summary,
  actor: r.actor,
  detail: r.detail_json ? JSON.parse(r.detail_json) : null,
  created_at: r.created_at,
});

export function listReceipts(passportId: string, limit = 50): Receipt[] {
  const rows = db()
    .prepare(
      "SELECT * FROM receipts WHERE passport_id = ? ORDER BY created_at DESC LIMIT ?",
    )
    .all(passportId, limit) as unknown as RawReceipt[];
  return rows.map(hydrateReceipt);
}

export function listReceiptsForOwner(ownerId: string, limit = 50): Receipt[] {
  const rows = db()
    .prepare(
      `SELECT r.* FROM receipts r
       JOIN passports p ON p.id = r.passport_id
       WHERE p.owner_id = ?
       ORDER BY r.created_at DESC LIMIT ?`,
    )
    .all(ownerId, limit) as unknown as RawReceipt[];
  return rows.map(hydrateReceipt);
}
