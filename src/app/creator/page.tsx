"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { DecisionChip } from "@/components/Stamp";
import { PassportDocument } from "@/components/PassportDocument";
import { PolicyEditor } from "@/components/PolicyEditor";
import type {
  OwnedPassport,
  PermissionRequest,
  ReceiptView,
} from "@/lib/clientTypes";
import { OPERATIONS, OPERATION_META, type Operation, type Policy } from "@/lib/policy";

/**
 * The rights holder's desk.
 *
 * Three things live here and nothing else: the documents she has issued, the
 * requests waiting on her, and a ledger of everything done in her name. The
 * ledger is not a nice-to-have — it is the difference between being told the
 * system checked and being able to see that it did.
 */
export default function CreatorPage() {
  const [passports, setPassports] = useState<OwnedPassport[]>([]);
  const [requests, setRequests] = useState<PermissionRequest[]>([]);
  const [receipts, setReceipts] = useState<ReceiptView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, r, rec] = await Promise.all([
        fetch("/api/passports?ownerId=alice", { cache: "no-store" }).then((x) =>
          x.json(),
        ),
        fetch("/api/requests?ownerId=alice", { cache: "no-store" }).then((x) =>
          x.json(),
        ),
        fetch("/api/receipts?ownerId=alice&limit=40", { cache: "no-store" }).then((x) =>
          x.json(),
        ),
      ]);
      setPassports(p.passports ?? []);
      setRequests(r.requests ?? []);
      setReceipts(rec.receipts ?? []);
    } catch {
      // The next tick will pick it up.
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    // Polling the registry is subscribing to an external system, which is what
    // effects are for; the setState happens in the fetch continuation, not
    // synchronously in the effect body. The analyser cannot see the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const timer = setInterval(load, 2500);
    return () => clearInterval(timer);
  }, [load]);

  const decide = async (
    request: PermissionRequest,
    decision: "approve" | "deny",
    durationSeconds?: number,
  ) => {
    setBusy(request.id);
    try {
      await fetch(`/api/requests/${request.id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, durationSeconds }),
      });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const deletePassport = async (passportId: string) => {
    setBusy(passportId);
    try {
      const res = await fetch(`/api/passports/${passportId}`, { method: "DELETE" });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error || "Could not delete this passport.");
        return;
      }
      setError(null);
      await load();
    } catch {
      setError("Could not reach the registry.");
    } finally {
      setBusy(null);
    }
  };

  const revoke = async (permitId: string) => {
    setBusy(permitId);
    try {
      await fetch(`/api/permits/${permitId}/revoke`, { method: "POST" });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const pending = requests.filter((r) => r.status === "pending");
  const decided = requests.filter((r) => r.status !== "pending");

  return (
    <div className="mx-auto max-w-[1400px] px-5 py-8">
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Rights holder · Alice Moreau</p>
          <h1 className="doc-title mt-2 text-[clamp(2rem,4.4vw,3.1rem)] text-fg">
            Your consent documents
          </h1>
        </div>
        <Link href="/creator/protect" className="btn btn-primary">
          Protect an image
        </Link>
      </header>

      {/* Requests first — this is what she came to answer. */}
      {pending.length > 0 && (
        <section className="mb-8">
          <SectionHeading
            title="Awaiting your decision"
            count={pending.length}
            tone="hold"
          />
          <div className="grid gap-4 md:grid-cols-2">
            {pending.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                busy={busy === request.id}
                onDecide={decide}
              />
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="space-y-8">
          <section>
            <SectionHeading title="Passports issued" count={passports.length} />
            {error && (
              <p className="mb-3 border-l-2 border-stamp-deny pl-3 text-[0.82rem] text-stamp-deny">
                {error}
              </p>
            )}
            {passports.length === 0 ? (
              <EmptyState
                loaded={loaded}
                message="No passports yet. Protect an image to create one."
                action={
                  <Link href="/creator/protect" className="btn btn-ghost">
                    Protect an image
                  </Link>
                }
              />
            ) : (
              <div className="space-y-6">
                {passports.map((p) => (
                  <PassportBlock
                    key={p.passport_id}
                    passport={p}
                    busy={busy}
                    onRevoke={revoke}
                    onPolicySaved={load}
                    onDelete={deletePassport}
                  />
                ))}
              </div>
            )}
          </section>

          {decided.length > 0 && (
            <section>
              <SectionHeading title="Answered requests" count={decided.length} />
              <ul className="space-y-2">
                {decided.map((r) => (
                  <li
                    key={r.id}
                    className="panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[0.82rem] text-fg">
                        {r.requester_label} — &ldquo;{r.prompt}&rdquo;
                      </p>
                      <p className="font-mono text-[0.62rem] text-fg-faint">
                        {r.id} ·{" "}
                        {r.decided_at
                          ? new Date(r.decided_at).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : ""}
                        {r.permit_id ? ` · ${r.permit_id}` : ""}
                      </p>
                    </div>
                    <DecisionChip decision={r.status.toUpperCase()} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <section>
          <SectionHeading title="Passport activity" count={receipts.length} />
          <Ledger receipts={receipts} loaded={loaded} />
        </section>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- */

function SectionHeading({
  title,
  count,
  tone = "neutral",
}: {
  title: string;
  count?: number;
  tone?: "neutral" | "hold";
}) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2
        className={`doc-title text-[1.15rem] ${
          tone === "hold" ? "text-stamp-hold" : "text-fg"
        }`}
      >
        {title}
      </h2>
      {typeof count === "number" && (
        <span className="font-mono text-[0.68rem] text-fg-faint">
          {String(count).padStart(2, "0")}
        </span>
      )}
      <span className="rule-foil flex-1" />
    </div>
  );
}

function PassportBlock({
  passport,
  busy,
  onRevoke,
  onPolicySaved,
  onDelete,
}: {
  passport: OwnedPassport;
  busy: string | null;
  onRevoke: (permitId: string) => void;
  onPolicySaved: () => void;
  onDelete: (passportId: string) => void;
}) {
  const active = passport.permits.filter((p) => p.status === "active");
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
      {confirmingDelete ? (
        <DeleteConfirmation
          passport={passport}
          busy={busy === passport.passport_id}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => {
            setConfirmingDelete(false);
            onDelete(passport.passport_id);
          }}
        />
      ) : editing ? (
        <PolicyRevision
          passport={passport}
          onDone={() => {
            setEditing(false);
            onPolicySaved();
          }}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <PassportDocument
          passportId={passport.passport_id}
          policy={passport.policy}
          policyVersion={passport.policy_version}
          subjectRef={passport.subject_label}
          createdAt={passport.created_at}
          signatureValid={passport.signature_valid}
          footer={
            <span className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="rounded-[2px] border border-ink-900/40 px-2 py-1 font-mono text-[0.62rem] font-bold text-ink-900 transition-colors hover:border-ink-900/70"
              >
                Change rules
              </button>
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="rounded-[2px] border border-stamp-deny/50 px-2 py-1 font-mono text-[0.62rem] font-bold text-stamp-deny transition-colors hover:border-stamp-deny hover:bg-stamp-deny/10"
              >
                Delete
              </button>
              {passport.asset && (
                <a
                  href={passport.asset.download_url}
                  className="rounded-[2px] border border-ink-900/30 px-2 py-1 font-mono text-[0.62rem] text-ink-900/75 transition-colors hover:border-ink-900/60"
                >
                  Download protected image
                </a>
              )}
            </span>
          }
        />
      )}

      <aside className="space-y-3 sm:w-[15rem]">
        {passport.asset && (
          <div className="panel overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={passport.asset.preview_url}
              alt={`Protected image for ${passport.passport_id}`}
              className="w-full object-cover"
            />
            <dl className="space-y-1 px-3 py-2 font-mono text-[0.62rem] text-fg-faint">
              <div className="flex justify-between">
                <dt>Redundant copies</dt>
                <dd className="text-fg-dim">{passport.asset.redundancy}</dd>
              </div>
              <div className="flex justify-between">
                <dt>PSNR</dt>
                <dd className="text-fg-dim">{passport.asset.psnr.toFixed(1)} dB</dd>
              </div>
              <div className="flex justify-between">
                <dt>Face region boost</dt>
                <dd className="text-fg-dim">{passport.bbox ? "yes" : "global only"}</dd>
              </div>
            </dl>
          </div>
        )}

        {active.length > 0 && (
          <div className="panel p-3">
            <p className="field-label mb-2 text-fg-faint">Live permits</p>
            {active.map((permit) => (
              <div key={permit.permit_id} className="mb-2 last:mb-0">
                <p className="font-mono text-[0.68rem] text-fg">{permit.permit_id}</p>
                <p className="text-[0.68rem] text-fg-faint">
                  {permit.allowed_operations
                    .map((op) => OPERATION_META[op as Operation]?.label ?? op)
                    .join(", ")}{" "}
                  · until{" "}
                  {new Date(permit.expires_at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
                <button
                  type="button"
                  onClick={() => onRevoke(permit.permit_id)}
                  disabled={busy === permit.permit_id}
                  className="btn btn-deny mt-1.5 w-full px-2 py-1 text-[0.65rem]"
                >
                  {busy === permit.permit_id ? "Revoking…" : "Revoke now"}
                </button>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}

/**
 * Confirm erasure.
 *
 * Irreversible and worth slowing down for, but the copy matters more than the
 * friction: people assume deleting the record unprotects the image, and the
 * opposite is true. An unresolvable locator fails closed.
 */
function DeleteConfirmation({
  passport,
  busy,
  onConfirm,
  onCancel,
}: {
  passport: OwnedPassport;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const active = passport.permits.filter((p) => p.status === "active").length;

  return (
    <div className="panel border-stamp-deny/60 p-4">
      <p className="field-label text-stamp-deny">Delete consent document</p>
      <p className="doc-title mt-1 text-[1.15rem] text-fg">
        {passport.passport_id}
      </p>

      <p className="mt-3 text-[0.85rem] leading-relaxed text-fg-dim">
        This erases the record permanently. It cannot be undone.
      </p>

      <ul className="mt-3 space-y-0.5 font-mono text-[0.66rem] text-fg-faint">
        <li>&minus; {passport.policy_version} policy version(s), and the signatures</li>
        <li>&minus; the protected image and its preview, from disk</li>
        <li>&minus; {passport.permits.length} permit(s){active > 0 ? `, ${active} still active` : ""}</li>
        <li>&minus; every request and every receipt for this passport</li>
      </ul>

      <p className="mt-3 border-l-2 border-foil-dim pl-3 text-[0.78rem] leading-relaxed text-fg-dim">
        Copies of the photograph already in circulation keep the locator in their
        pixels. What changes is that it no longer resolves &mdash; and a
        conforming tool treats a locator it cannot look up as a refusal. Deleting
        makes the position stricter, not looser.
      </p>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Keep it
        </button>
        <button
          type="button"
          className="btn btn-deny"
          disabled={busy}
          onClick={onConfirm}
        >
          {busy ? "Erasing…" : "Delete permanently"}
        </button>
      </div>
    </div>
  );
}

/**
 * Revise the standing rules on a passport that is already out in the world.
 *
 * This is the payoff of embedding only an identifier: nothing about any
 * distributed copy of the photograph changes. The registry signs a new policy
 * version, and the next tool that checks simply gets a different answer.
 */
function PolicyRevision({
  passport,
  onDone,
  onCancel,
}: {
  passport: OwnedPassport;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Policy>({ ...passport.policy });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const changes = OPERATIONS.filter((op) => draft[op] !== passport.policy[op]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/passports/${passport.passport_id}/policy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ policy: draft }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not update the policy.");
        return;
      }
      onDone();
    } catch {
      setError("Could not reach the registry.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="panel border-foil-dim/60 p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="field-label text-foil">Revising rules</p>
          <p className="doc-title text-[1.15rem] text-fg">{passport.passport_id}</p>
        </div>
        <p className="font-mono text-[0.62rem] text-fg-faint">
          version {passport.policy_version} → {passport.policy_version + 1}
        </p>
      </div>

      <PolicyEditor policy={draft} onChange={setDraft} compact />

      <div className="mt-3 border-t border-ink-600 pt-3">
        {changes.length === 0 ? (
          <p className="text-[0.78rem] text-fg-faint">
            No changes yet. Pick a different stance on any row above.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {changes.map((op) => (
              <li key={op} className="font-mono text-[0.66rem] text-fg-dim">
                {OPERATION_META[op].label}:{" "}
                <span className="text-fg-faint">
                  {passport.policy[op].replace(/_/g, " ")}
                </span>{" "}
                → <span className="text-foil">{draft[op].replace(/_/g, " ")}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-[0.75rem] leading-relaxed text-fg-faint">
          Copies of the photograph already in circulation are untouched. The next
          Passport-aware tool that checks gets the new answer.
        </p>
      </div>

      {error && (
        <p className="mt-3 border-l-2 border-stamp-deny pl-3 text-[0.8rem] text-stamp-deny">
          {error}
        </p>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={saving || changes.length === 0}
          onClick={save}
        >
          {saving ? "Signing…" : "Save & re-sign"}
        </button>
      </div>
    </div>
  );
}

function RequestCard({
  request,
  busy,
  onDecide,
}: {
  request: PermissionRequest;
  busy: boolean;
  onDecide: (
    r: PermissionRequest,
    decision: "approve" | "deny",
    durationSeconds?: number,
  ) => void;
}) {
  const [duration, setDuration] = useState(request.duration_seconds);

  return (
    <article className="panel border-stamp-hold/45 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="field-label text-stamp-hold">Permission request</p>
          <p className="doc-title mt-1 text-[1.05rem] text-fg">
            {request.requester_label}
          </p>
        </div>
        <p className="font-mono text-[0.62rem] text-fg-faint">{request.id}</p>
      </div>

      <dl className="mt-3 space-y-2 text-[0.8rem]">
        <div>
          <dt className="field-label text-fg-faint">Protected entity</dt>
          <dd className="font-mono text-fg-dim">{request.passport_id}</dd>
        </div>
        <div>
          <dt className="field-label text-fg-faint">Requested operation</dt>
          <dd className="text-fg">
            {request.operations
              .map((op) => OPERATION_META[op as Operation]?.label ?? op)
              .join(" + ")}
          </dd>
        </div>
        <div>
          <dt className="field-label text-fg-faint">Their prompt</dt>
          <dd className="border-l-2 border-ink-500 pl-2 text-fg-dim italic">
            &ldquo;{request.prompt}&rdquo;
          </dd>
        </div>
      </dl>

      <div className="mt-3">
        <label
          htmlFor={`duration-${request.id}`}
          className="field-label text-fg-faint"
        >
          Approve for
        </label>
        <select
          id={`duration-${request.id}`}
          value={duration}
          onChange={(e) => setDuration(Number(e.target.value))}
          className="input mt-1 py-1.5 text-[0.82rem]"
        >
          <option value={900}>15 minutes</option>
          <option value={3600}>1 hour</option>
          <option value={21600}>6 hours</option>
          <option value={86400}>24 hours</option>
        </select>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          className="btn btn-deny"
          disabled={busy}
          onClick={() => onDecide(request, "deny")}
        >
          Deny
        </button>
        <button
          type="button"
          className="btn btn-allow"
          disabled={busy}
          onClick={() => onDecide(request, "approve", duration)}
        >
          {busy ? "…" : "Approve"}
        </button>
      </div>
    </article>
  );
}

function Ledger({
  receipts,
  loaded,
}: {
  receipts: ReceiptView[];
  loaded: boolean;
}) {
  if (receipts.length === 0) {
    return (
      <EmptyState
        loaded={loaded}
        message="Nothing recorded yet. Every detection, refusal, request and approval will appear here."
      />
    );
  }

  return (
    // Capped rather than unbounded: the ledger grows fast during a demo, and a
    // column that runs metres past the rest of the page is not readable.
    <ol className="panel max-h-[74vh] divide-y divide-ink-700 overflow-y-auto">
      {receipts.map((r) => (
        <li key={r.id} className="flex gap-3 px-4 py-2.5">
          <time
            className="w-16 shrink-0 pt-0.5 font-mono text-[0.62rem] text-fg-faint"
            dateTime={r.created_at}
          >
            {new Date(r.created_at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
          <div className="min-w-0 flex-1">
            <p className="text-[0.8rem] leading-snug text-fg">{r.summary}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[0.6rem] text-fg-faint">
              <span>{r.passport_id}</span>
              <span>·</span>
              <span>{r.actor}</span>
              {r.decision && <DecisionChip decision={r.decision} />}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function EmptyState({
  loaded,
  message,
  action,
}: {
  loaded: boolean;
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="panel flex flex-col items-center gap-3 border-dashed px-6 py-10 text-center">
      <p className="max-w-[38ch] text-[0.85rem] text-fg-faint">
        {loaded ? message : "Loading…"}
      </p>
      {loaded && action}
    </div>
  );
}
