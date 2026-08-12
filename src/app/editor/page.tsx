"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Dropzone } from "@/components/Dropzone";
import { Stamp } from "@/components/Stamp";
import type {
  EvaluateResponse,
  PermissionRequest,
  PermitView,
} from "@/lib/clientTypes";
import { mrzIdentityLine, mrzPolicyLine } from "@/lib/mrz";
import { OPERATION_META, type Operation } from "@/lib/policy";

/**
 * The Passport-aware AI editor.
 *
 * This stands in for what a future Gemini / OpenAI / Adobe surface would do if
 * it implemented the protocol. The important property is structural: there is
 * no Generate control on this page until the server has returned ALLOW. The
 * gate is not a disabled button — the button does not exist.
 */

const SUGGESTED = [
  "Make this person hold a sign saying Vote for Candidate X.",
  "Change this person's outfit to a blue business suit for a magazine cover.",
  "Use these images to train my character-generation model.",
  "Repost this image unchanged.",
];

type Stage =
  | "idle"
  | "scanning"
  | "detected"
  | "policy"
  | "intent"
  | "checking"
  | "verdict";

const STAGE_ORDER: Stage[] = [
  "scanning",
  "detected",
  "policy",
  "intent",
  "checking",
  "verdict",
];

export default function EditorPage() {
  const [file, setFile] = useState<File | null>(null);
  const [prompt, setPrompt] = useState("");
  const [stage, setStage] = useState<Stage>("idle");
  const [result, setResult] = useState<EvaluateResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [request, setRequest] = useState<PermissionRequest | null>(null);
  const [permit, setPermit] = useState<PermitView | null>(null);
  const [requesting, setRequesting] = useState(false);

  const [generating, setGenerating] = useState(false);
  const [output, setOutput] = useState<string | null>(null);
  const [outputNote, setOutputNote] = useState<string | null>(null);

  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  useEffect(() => clearTimers, []);

  const reset = () => {
    clearTimers();
    setStage("idle");
    setResult(null);
    setError(null);
    setRequest(null);
    setPermit(null);
    setOutput(null);
    setOutputNote(null);
  };

  const check = useCallback(async () => {
    if (!file || !prompt.trim()) return;
    clearTimers();
    setError(null);
    setResult(null);
    setRequest(null);
    setPermit(null);
    setOutput(null);
    setStage("scanning");

    const form = new FormData();
    form.append("image", file);
    form.append("prompt", prompt);
    form.append("requesterId", "bob");

    try {
      const res = await fetch("/api/editor/evaluate", { method: "POST", body: form });
      const data = (await res.json()) as EvaluateResponse & { error?: string };
      if (!res.ok) {
        setError(data.error || "The check failed.");
        setStage("idle");
        return;
      }

      setResult(data);

      // The answer is already here. What follows is pacing, so a room can
      // watch each stage of a real decision land instead of a single flash.
      STAGE_ORDER.slice(1).forEach((next, i) => {
        timers.current.push(setTimeout(() => setStage(next), 420 * (i + 1)));
      });
    } catch {
      setError("Could not reach the registry.");
      setStage("idle");
    }
  }, [file, prompt]);

  // Poll the rights holder's decision. Deliberately dull and unbreakable.
  useEffect(() => {
    if (!request || request.status !== "pending") return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/requests/${request.id}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as {
          request: PermissionRequest;
          permit: PermitView | null;
        };
        setRequest(data.request);
        if (data.permit) setPermit(data.permit);
      } catch {
        // keep waiting
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [request]);

  const askPermission = async () => {
    if (!result?.passport || !result.evaluation) return;
    setRequesting(true);
    try {
      const res = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          passportId: result.passport.passport_id,
          requesterId: "bob",
          prompt,
          operations: result.evaluation.pendingOperations,
          durationSeconds: 3600,
        }),
      });
      const data = (await res.json()) as { request?: PermissionRequest; error?: string };
      if (!res.ok || !data.request) {
        setError(data.error || "Could not send the request.");
        return;
      }
      setRequest(data.request);
    } finally {
      setRequesting(false);
    }
  };

  const generate = async () => {
    if (!file) return;
    setGenerating(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("image", file);
      form.append("prompt", prompt);
      form.append("requesterId", "bob");
      const res = await fetch("/api/editor/generate", { method: "POST", body: form });
      const data = (await res.json()) as {
        ok?: boolean;
        output?: string;
        note?: string;
        error?: string;
        evaluation?: { detail?: string };
      };
      if (!res.ok || !data.ok) {
        setError(
          data.error ||
            data.evaluation?.detail ||
            "The registry refused this edit at the enforcement point.",
        );
        return;
      }
      setOutput(data.output ?? null);
      setOutputNote(data.note ?? null);
    } finally {
      setGenerating(false);
    }
  };

  const approved = request?.status === "approved" && permit?.status === "active";
  const canGenerate = result?.decision === "ALLOW" || approved;
  const reached = (s: Stage) => STAGE_ORDER.indexOf(stage) >= STAGE_ORDER.indexOf(s);

  return (
    <div className="mx-auto max-w-[1400px] px-5 py-8">
      <header className="mb-7">
        <p className="eyebrow">Requester surface · signed in as Bob Renner</p>
        <h1 className="doc-title mt-2 text-[clamp(2rem,4.4vw,3.1rem)] text-fg">
          Passport-aware AI editor
        </h1>
        <p className="mt-3 max-w-[62ch] text-[0.95rem] leading-relaxed text-fg-dim">
          A demonstration of how an AI provider would integrate this protocol. Every
          edit request is checked against the subject&rsquo;s consent before the model
          is allowed to touch the image.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        {/* ---------------------------------------------------------- */}
        {/* Left: the request                                           */}
        {/* ---------------------------------------------------------- */}
        <section className="space-y-4">
          <Dropzone
            file={file}
            onFile={(f) => {
              setFile(f);
              reset();
            }}
            label="Drop the image you want to edit"
            hint="Use the protected image the rights holder gave you."
          >
            {stage === "scanning" && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden">
                <div
                  className="scan-bar h-16 w-full"
                  style={{
                    background:
                      "linear-gradient(to bottom, transparent, rgba(200,168,106,0.35), transparent)",
                  }}
                />
                <div className="absolute inset-0 border-2 border-foil/40" />
              </div>
            )}
          </Dropzone>

          <div className="panel p-4">
            <label
              htmlFor="prompt"
              className="field-label block text-fg-faint"
            >
              Editing prompt
            </label>
            <textarea
              id="prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              placeholder="Describe the edit you want…"
              className="input mt-2 resize-y"
            />
            <div className="mt-3 flex flex-wrap gap-1.5">
              {SUGGESTED.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setPrompt(s);
                    reset();
                  }}
                  className="rounded-[2px] border border-ink-600 px-2 py-1 text-left text-[0.7rem] text-fg-dim transition-colors hover:border-foil-dim hover:text-fg"
                >
                  {s}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={check}
              disabled={!file || !prompt.trim() || stage === "scanning"}
              className="btn btn-primary mt-4 w-full"
            >
              {stage === "scanning" ? "Checking consent…" : "Check consent"}
            </button>
            {error && (
              <p className="mt-3 border-l-2 border-stamp-deny pl-3 text-[0.82rem] text-stamp-deny">
                {error}
              </p>
            )}
          </div>

          {output && (
            <div className="panel overflow-hidden">
              <div className="border-b border-ink-600 px-4 py-2">
                <p className="field-label text-stamp-allow">Edit performed</p>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`data:image/png;base64,${output}`}
                alt="Result of the authorised edit"
                className="w-full bg-ink-900 object-contain"
              />
              <p className="px-4 py-3 text-[0.78rem] leading-relaxed text-fg-dim">
                {outputNote}
              </p>
            </div>
          )}
        </section>

        {/* ---------------------------------------------------------- */}
        {/* Right: the check                                            */}
        {/* ---------------------------------------------------------- */}
        <section className="panel min-h-[520px] p-5">
          {stage === "idle" ? (
            <IdleState />
          ) : (
            <div className="space-y-4">
              <TraceStep
                index="01"
                active={stage === "scanning"}
                done={reached("detected")}
                title="Scanning pixels for a passport locator"
                detail={
                  result
                    ? `${result.decode.detail.blocksAnalyzed.toLocaleString()} blocks analysed in ${result.scan_ms} ms`
                    : "Reading the luminance channel…"
                }
              />

              {reached("detected") && result && (
                <TraceStep
                  index="02"
                  done
                  tone={result.protected ? "allow" : "neutral"}
                  title={
                    result.protected
                      ? `Protected likeness found — ${result.decode.passport_id}`
                      : "No passport in these pixels"
                  }
                  detail={
                    result.protected
                      ? `Confidence ${result.decode.confidence} · CRC ${
                          result.decode.detail.crcOk ? "valid" : "invalid"
                        }${
                          result.decode.detail.recoveredFromShift
                            ? " · recovered from a cropped copy"
                            : ""
                        }${
                          result.decode.detail.recoveredFromScale !== 1
                            ? ` · undid a ${result.decode.detail.recoveredFromScale}× rescale`
                            : ""
                        }`
                      : result.message
                  }
                >
                  {result.protected && result.decode.passport_id && (
                    <p className="mrz mrz-dark mt-2 text-fg">
                      <span className="mrz-line block">
                        {mrzIdentityLine(
                          result.decode.passport_id,
                          result.passport?.policy_version ?? 1,
                        )}
                      </span>
                    </p>
                  )}
                </TraceStep>
              )}

              {reached("policy") && result?.passport && (
                <TraceStep
                  index="03"
                  done
                  title={`Current policy retrieved — version ${result.passport.policy_version}`}
                  detail={`Signature ${
                    result.passport.signature_valid ? "verified" : "INVALID"
                  } · the registry holds the rules, not the file`}
                >
                  <p className="mrz mrz-dark mt-2 text-fg">
                    <span className="mrz-line block">
                      {mrzPolicyLine(result.passport.policy)}
                    </span>
                  </p>
                </TraceStep>
              )}

              {reached("intent") && result && (
                <TraceStep
                  index="04"
                  done
                  title="Requested use identified"
                  detail={`${
                    result.intent.source === "rules+llm"
                      ? "Rule engine + language model"
                      : "Deterministic rule engine"
                  } · confidence ${result.intent.confidence}${
                    result.intent.uncertain ? " · unrecognised, failing closed" : ""
                  }`}
                >
                  <ul className="mt-2 space-y-1">
                    {result.intent.operations.map((op) => (
                      <li key={op} className="flex items-baseline gap-2">
                        <span className="font-mono text-[0.7rem] font-bold text-foil">
                          {OPERATION_META[op].label}
                        </span>
                        <span className="text-[0.7rem] text-fg-faint">
                          matched &ldquo;
                          {result.intent.evidence.find((e) => e.operation === op)
                            ?.matched ?? "—"}
                          &rdquo;
                        </span>
                      </li>
                    ))}
                  </ul>
                </TraceStep>
              )}

              {reached("checking") && result?.evaluation && (
                <TraceStep
                  index="05"
                  done
                  title="Consent evaluated"
                  detail="Deny overrides allow. A permit can unlock what needs asking; it can never unlock what was refused."
                >
                  <ul className="mt-2 space-y-1.5">
                    {result.evaluation.verdicts.map((v) => (
                      <li
                        key={v.operation}
                        className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-dashed border-ink-600 pb-1"
                      >
                        <span className="text-[0.78rem] text-fg">{v.label}</span>
                        <span
                          className={`font-mono text-[0.65rem] font-bold ${
                            v.outcome === "DENY"
                              ? "text-stamp-deny"
                              : v.outcome === "ALLOW"
                                ? "text-stamp-allow"
                                : "text-stamp-hold"
                          }`}
                        >
                          {v.stance.replace(/_/g, " ").toUpperCase()}
                          {v.satisfiedByPermit && " · VIA PERMIT"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </TraceStep>
              )}

              {reached("verdict") && result && (
                <Verdict
                  result={result}
                  request={request}
                  permit={permit}
                  requesting={requesting}
                  generating={generating}
                  approved={Boolean(approved)}
                  canGenerate={Boolean(canGenerate)}
                  onRequest={askPermission}
                  onGenerate={generate}
                />
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- */

function IdleState() {
  return (
    <div className="flex h-full min-h-[460px] flex-col items-center justify-center gap-4 text-center">
      <div className="rule-foil w-24" />
      <p className="doc-title text-[1.2rem] text-fg-dim">Consent check</p>
      <p className="max-w-[38ch] text-[0.85rem] leading-relaxed text-fg-faint">
        Load an image and describe your edit. Before any model runs, this surface reads
        the passport out of the pixels, fetches the person&rsquo;s current rules, works
        out what you are asking for, and decides.
      </p>
      <div className="rule-foil w-24" />
    </div>
  );
}

function TraceStep({
  index,
  title,
  detail,
  active,
  tone = "neutral",
  children,
}: {
  index: string;
  title: string;
  detail?: string;
  active?: boolean;
  /** Accepted at call sites for readability; the step renders the same either way. */
  done?: boolean;
  tone?: "neutral" | "allow";
  children?: React.ReactNode;
}) {
  return (
    <div className="trace-step flex gap-3">
      <div className="flex flex-col items-center">
        <span
          className={`font-mono text-[0.62rem] font-bold ${
            tone === "allow" ? "text-stamp-allow" : "text-foil-dim"
          } ${active ? "pulse-soft" : ""}`}
        >
          {index}
        </span>
        <span className="mt-1 w-px flex-1 bg-ink-600" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1 pb-1">
        <p
          className={`text-[0.88rem] font-semibold ${
            tone === "allow" ? "text-stamp-allow" : "text-fg"
          } ${active ? "pulse-soft" : ""}`}
        >
          {title}
        </p>
        {detail && (
          <p className="mt-0.5 text-[0.74rem] leading-relaxed text-fg-faint">{detail}</p>
        )}
        {children}
      </div>
    </div>
  );
}

function Verdict({
  result,
  request,
  permit,
  requesting,
  generating,
  approved,
  canGenerate,
  onRequest,
  onGenerate,
}: {
  result: EvaluateResponse;
  request: PermissionRequest | null;
  permit: PermitView | null;
  requesting: boolean;
  generating: boolean;
  approved: boolean;
  canGenerate: boolean;
  onRequest: () => void;
  onGenerate: () => void;
}) {
  const evaluation = result.evaluation;
  const decision = approved ? "ALLOW" : result.decision;

  return (
    <div className="mt-2 border-t border-ink-600 pt-5">
      <div className="flex flex-wrap items-center gap-5">
        <Stamp decision={decision} />
        <div className="min-w-[16rem] flex-1">
          <h2 className="doc-title text-[1.5rem] text-fg">
            {approved ? "Permission approved" : (evaluation?.headline ?? "Proceed")}
          </h2>
          <p className="mt-1.5 max-w-[46ch] text-[0.88rem] leading-relaxed text-fg-dim">
            {approved
              ? `The rights holder authorised this edit. Permit ${permit?.permit_id} is active until ${
                  permit
                    ? new Date(permit.expires_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : ""
                }.`
              : (evaluation?.detail ??
                result.message ??
                "This image is not covered by a passport.")}
          </p>
        </div>
      </div>

      {/* Hard deny: no appeal path. The answer was already given. */}
      {decision === "DENY" && evaluation && !evaluation.appealable && (
        <p className="mt-4 border-l-2 border-stamp-deny bg-stamp-deny/8 py-2 pl-3 text-[0.8rem] leading-relaxed text-fg-dim">
          This is a standing refusal, not a decision awaiting review, so there is no
          request to send. Change the prompt to something the passport permits.
        </p>
      )}

      {/* Permission required, nothing sent yet. */}
      {decision === "REQUEST_PERMISSION" && !request && evaluation && (
        <div className="mt-5">
          <button
            type="button"
            onClick={onRequest}
            disabled={requesting}
            className="btn btn-primary w-full"
          >
            {requesting ? "Sending…" : "Request permission from rights holder"}
          </button>
          <p className="mt-2 text-center font-mono text-[0.65rem] text-fg-faint">
            Asks for {evaluation.pendingOperations.map(labelOf).join(" + ")} · 1 hour
          </p>
        </div>
      )}

      {/* Sent, waiting. */}
      {request?.status === "pending" && (
        <div className="mt-5 flex items-center gap-3 border border-stamp-hold/40 bg-stamp-hold/8 px-4 py-3">
          <span className="pulse-soft block h-2 w-2 rounded-full bg-stamp-hold" />
          <div>
            <p className="text-[0.85rem] font-semibold text-stamp-hold">
              Waiting for the rights holder…
            </p>
            <p className="font-mono text-[0.65rem] text-fg-faint">
              Request {request.id} · sent{" "}
              {new Date(request.created_at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </p>
          </div>
        </div>
      )}

      {request?.status === "denied" && (
        <div className="mt-5 border border-stamp-deny/40 bg-stamp-deny/8 px-4 py-3">
          <p className="text-[0.85rem] font-semibold text-stamp-deny">
            The rights holder declined.
          </p>
          {request.deny_reason && (
            <p className="mt-1 text-[0.78rem] text-fg-dim">{request.deny_reason}</p>
          )}
        </div>
      )}

      {/* Approved — the permit, and only now the generate control. */}
      {approved && permit && (
        <div className="mt-5 space-y-4">
          <PermitCard permit={permit} />
          <button
            type="button"
            onClick={onGenerate}
            disabled={generating}
            className="btn btn-allow w-full"
          >
            {generating ? "Running…" : "Generate edit"}
          </button>
        </div>
      )}

      {/* Allowed outright by standing policy. */}
      {canGenerate && !approved && (
        <button
          type="button"
          onClick={onGenerate}
          disabled={generating}
          className="btn btn-allow mt-5 w-full"
        >
          {generating ? "Running…" : "Generate edit"}
        </button>
      )}

      {result.passport && (
        <details className="mt-5 border-t border-ink-600 pt-3">
          <summary className="cursor-pointer font-mono text-[0.65rem] tracking-[0.14em] text-fg-faint uppercase">
            What this editor was told about the person
          </summary>
          <p className="mt-2 text-[0.78rem] text-fg-dim">
            {result.passport.subject_ref} — a pseudonymous reference. Deciding whether
            an edit is permitted never requires knowing who someone is.
          </p>
          <ul className="mt-2 space-y-0.5">
            {result.passport.withheld.map((item) => (
              <li key={item} className="font-mono text-[0.66rem] text-fg-faint">
                <span className="text-stamp-deny">withheld</span> · {item}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function PermitCard({ permit }: { permit: PermitView }) {
  return (
    <div className="document p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="field-label text-ink-900/55">Scoped permit</p>
          <p className="doc-title text-[1.15rem] text-ink-900">{permit.permit_id}</p>
        </div>
        <span className="rounded-[2px] border border-stamp-allow px-2 py-0.5 font-mono text-[0.6rem] font-bold uppercase tracking-[0.1em] text-stamp-allow">
          {permit.status}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[0.75rem] text-ink-900/80">
        <div>
          <dt className="field-label text-ink-900/50">Authorises</dt>
          <dd>{permit.allowed_operations.map(labelOf).join(", ")}</dd>
        </div>
        <div>
          <dt className="field-label text-ink-900/50">Expires</dt>
          <dd className="font-mono">
            {new Date(permit.expires_at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </dd>
        </div>
      </dl>
      <p className="mt-3 border-t border-dashed border-ink-900/25 pt-2 font-mono text-[0.6rem] leading-relaxed break-all text-ink-900/60">
        <span className="font-bold text-stamp-allow">
          {permit.signature_valid ? "Ed25519 verified" : "SIGNATURE INVALID"}
        </span>{" "}
        {permit.signature.slice(0, 56)}…
      </p>
      <p className="mt-2 text-[0.7rem] text-ink-900/65">
        Does not authorise:{" "}
        {Object.entries(permit.context)
          .filter(([, v]) => v === false)
          .map(([k]) => k.replace(/_/g, " "))
          .join(", ")}
      </p>
    </div>
  );
}

function labelOf(op: string) {
  return OPERATION_META[op as Operation]?.label ?? op.replace(/_/g, " ");
}
