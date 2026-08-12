"use client";

import { MRZ_CODES, STANCE_CODES, mrzLines } from "@/lib/mrz";
import { OPERATIONS, OPERATION_META, type Policy } from "@/lib/policy";

/**
 * A passport, rendered as the document it is.
 *
 * The machine-readable zone at the foot is the real thing: line one is the
 * locator embedded in the pixels, line two is the current policy. A reader can
 * decode it by hand with the key below it, which is the whole point —
 * machine-readable does not have to mean opaque.
 */

export function PassportDocument({
  passportId,
  policy,
  policyVersion,
  subjectRef,
  createdAt,
  signatureValid,
  animateMrz = false,
  footer,
}: {
  passportId: string;
  policy: Policy;
  policyVersion: number;
  subjectRef: string;
  createdAt?: string;
  signatureValid: boolean;
  animateMrz?: boolean;
  footer?: React.ReactNode;
}) {
  const [line1, line2] = mrzLines(passportId, policy, policyVersion);

  return (
    <article className="document overflow-hidden p-5 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="field-label text-ink-900/55">Consent document</p>
          <h3 className="doc-title mt-1 text-[1.9rem] text-ink-900">{passportId}</h3>
          <p className="mt-1 text-[0.82rem] text-ink-900/70">{subjectRef}</p>
        </div>
        <div className="text-right">
          <p className="field-label text-ink-900/55">Policy version</p>
          <p className="font-mono text-[1.5rem] font-bold leading-none text-ink-900">
            {String(policyVersion).padStart(2, "0")}
          </p>
          {createdAt && (
            <p className="mt-1 font-mono text-[0.62rem] text-ink-900/55">
              {new Date(createdAt).toLocaleDateString()}
            </p>
          )}
        </div>
      </header>

      <div
        className="my-4 h-px w-full"
        style={{ background: "rgba(140,118,69,0.4)" }}
        aria-hidden="true"
      />

      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {OPERATIONS.map((op) => (
          <div
            key={op}
            className="flex items-center justify-between gap-3 border-b border-dashed border-ink-900/15 pb-1.5"
          >
            <dt className="text-[0.8rem] text-ink-900/85">
              {OPERATION_META[op].label}
            </dt>
            <dd>
              <StanceMark stance={policy[op]} />
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-5 flex items-center justify-between gap-3">
        <p className="font-mono text-[0.62rem] text-ink-900/60">
          {signatureValid ? (
            <>
              <span className="font-bold text-stamp-allow">Ed25519 verified</span> ·
              registry signature intact
            </>
          ) : (
            <span className="font-bold text-stamp-deny">
              Signature does not verify — treat as untrusted
            </span>
          )}
        </p>
        {footer}
      </div>

      <div className="mt-4 border-t-2 border-dashed border-ink-900/25 pt-3">
        <p className="mrz">
          <span className={animateMrz ? "mrz-line block" : "block"}>{line1}</span>
          <span
            className={animateMrz ? "mrz-line block" : "block"}
            style={animateMrz ? { animationDelay: "160ms" } : undefined}
          >
            {line2}
          </span>
        </p>
        <p className="mt-2 font-mono text-[0.58rem] leading-relaxed text-ink-900/55">
          {OPERATIONS.map((op) => `${MRZ_CODES[op]}=${OPERATION_META[op].label}`).join(
            "  ",
          )}
          {"  ·  "}
          A=allow P=permission required D=deny
        </p>
      </div>
    </article>
  );
}

function StanceMark({ stance }: { stance: Policy[keyof Policy] }) {
  const map = {
    allow: { label: "Allow", cls: "text-stamp-allow border-stamp-allow/45" },
    permission_required: {
      label: "Ask me",
      cls: "text-stamp-hold border-stamp-hold/50",
    },
    deny: { label: "Deny", cls: "text-stamp-deny border-stamp-deny/50" },
  } as const;
  const s = map[stance];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[2px] border px-1.5 py-0.5 font-mono text-[0.6rem] font-bold uppercase tracking-[0.1em] ${s.cls}`}
    >
      {STANCE_CODES[stance]}
      <span className="font-sans tracking-normal">{s.label}</span>
    </span>
  );
}
