/**
 * Ed25519 signing for Passports and Permits.
 *
 * The threat this addresses is narrow but important: a requester who receives
 * a Passport document should not be able to flip
 *
 *     "political_endorsement": "deny"   ->   "allow"
 *
 * and have a Passport-aware AI accept it. Every document the registry hands
 * out is signed over a canonical serialisation, so any edit breaks the
 * signature and a conforming verifier rejects it.
 *
 * The private key stays server-side. In production this would be an HSM or a
 * KMS key per registry operator; for the prototype it is a file on disk,
 * generated on first run.
 */

import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as nodeSign,
  verify as nodeVerify,
  type KeyObject,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "data");
const KEY_FILE = path.join(DATA_DIR, "registry-key.json");

interface KeyPair {
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicKeyBase64: string;
  keyId: string;
}

let cached: KeyPair | null = null;

function loadOrCreateKeys(): KeyPair {
  if (cached) return cached;
  mkdirSync(DATA_DIR, { recursive: true });

  let privatePem: string;
  if (existsSync(KEY_FILE)) {
    privatePem = JSON.parse(readFileSync(KEY_FILE, "utf8")).privateKeyPem;
  } else {
    const { privateKey } = generateKeyPairSync("ed25519");
    privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    writeFileSync(
      KEY_FILE,
      JSON.stringify({ algorithm: "Ed25519", privateKeyPem: privatePem }, null, 2),
      { mode: 0o600 },
    );
  }

  const privateKey = createPrivateKey(privatePem);
  const publicKey = createPublicKey(privateKey);
  const raw = publicKey.export({ type: "spki", format: "der" });
  const publicKeyBase64 = Buffer.from(raw).toString("base64");

  cached = {
    privateKey,
    publicKey,
    publicKeyBase64,
    // Short, quotable fingerprint so the UI can show which registry key signed.
    keyId: "REG-" + publicKeyBase64.replace(/[^A-Za-z0-9]/g, "").slice(-8).toUpperCase(),
  };
  return cached;
}

/** The registry's public key — safe to publish, needed to verify anything. */
export function registryPublicKey(): { keyId: string; publicKey: string; algorithm: string } {
  const { keyId, publicKeyBase64 } = loadOrCreateKeys();
  return { keyId, publicKey: publicKeyBase64, algorithm: "Ed25519" };
}

/**
 * Deterministic serialisation. Two parties must agree byte-for-byte on what
 * was signed, so key order cannot depend on whoever built the object.
 */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => k !== "signature" && obj[k] !== undefined)
    .sort();
  return (
    "{" +
    keys.map((k) => JSON.stringify(k) + ":" + canonicalize(obj[k])).join(",") +
    "}"
  );
}

/** Sign a document. The `signature` field is excluded from its own input. */
export function signDocument(doc: Record<string, unknown>): string {
  const { privateKey } = loadOrCreateKeys();
  const payload = Buffer.from(canonicalize(doc), "utf8");
  return nodeSign(null, payload, privateKey).toString("base64");
}

/** Verify a document that carries its own `signature` field. */
export function verifyDocument(
  doc: Record<string, unknown>,
  signature?: string,
): boolean {
  const sig = signature ?? (doc.signature as string | undefined);
  if (!sig) return false;
  try {
    const { publicKey } = loadOrCreateKeys();
    const payload = Buffer.from(canonicalize(doc), "utf8");
    return nodeVerify(null, payload, publicKey, Buffer.from(sig, "base64"));
  } catch {
    return false;
  }
}
