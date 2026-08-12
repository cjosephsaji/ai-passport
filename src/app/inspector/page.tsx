"use client";

import { useState } from "react";

import { Dropzone } from "@/components/Dropzone";
import { PassportDocument } from "@/components/PassportDocument";
import type { DecodeDetail, PublicPassport } from "@/lib/clientTypes";

/**
 * Scan any image.
 *
 * Three outcomes, kept distinct: nothing found, a locator found that this
 * registry cannot resolve, and a locator resolved. The middle one is the
 * honest answer to "is this protected?" when the answer is "yes, but not by
 * anyone I can reach" — collapsing it into "no" would be a lie of convenience.
 */

interface InspectResult {
  detected: boolean;
  known?: boolean;
  passport: PublicPassport | null;
  decode: DecodeDetail;
  scan_ms: number;
  deep_scan: boolean;
  message: string;
}

interface VisualizeResult {
  image: string;
  detected: boolean;
  passport_id: string | null;
  blocks: number;
  agreeing: number;
  agreement: number;
  mean_strength: number;
  mode: "agreement" | "bits";
}

export default function InspectorPage() {
  const [file, setFile] = useState<File | null>(null);
  const [deep, setDeep] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<InspectResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [viz, setViz] = useState<VisualizeResult | null>(null);
  const [vizMode, setVizMode] = useState<"bits" | "agreement">("bits");
  const [rendering, setRendering] = useState(false);

  const render = async (mode: "bits" | "agreement") => {
    if (!file) return;
    setRendering(true);
    setVizMode(mode);
    try {
      const form = new FormData();
      form.append("image", file);
      form.append("mode", mode);
      const res = await fetch("/api/visualize", { method: "POST", body: form });
      const data = (await res.json()) as VisualizeResult & { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not render the map.");
        return;
      }
      setViz(data);
    } catch {
      setError("Could not reach the registry.");
    } finally {
      setRendering(false);
    }
  };

  const scan = async () => {
    if (!file) return;
    setScanning(true);
    setError(null);
    setResult(null);
    setViz(null);
    try {
      const form = new FormData();
      form.append("image", file);
      form.append("deep", String(deep));
      const res = await fetch("/api/inspect", { method: "POST", body: form });
      const data = (await res.json()) as InspectResult & { error?: string };
      if (!res.ok) {
        setError(data.error || "The scan failed.");
        return;
      }
      setResult(data);
    } catch {
      setError("Could not reach the registry.");
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-8">
      <header className="mb-7">
        <p className="eyebrow">Verification surface</p>
        <h1 className="doc-title mt-2 text-[clamp(2rem,4.4vw,3.1rem)] text-fg">
          Passport inspector
        </h1>
        <p className="mt-3 max-w-[60ch] text-[0.95rem] leading-relaxed text-fg-dim">
          Read the locator out of any image. Try a screenshot, a re-saved JPEG, or a
          crop of the protected file — the signal lives in the pixels, so it survives
          things that strip metadata.
        </p>
      </header>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-4">
          <Dropzone
            file={file}
            onFile={(f) => {
              setFile(f);
              setResult(null);
              setViz(null);
            }}
            label="Drop an image to scan"
            hint="Protected or not — the inspector reports what it actually finds."
          />

          <div className="panel space-y-3 p-4">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={deep}
                onChange={(e) => setDeep(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--color-foil)]"
              />
              <span>
                <span className="block text-[0.85rem] font-semibold text-fg">
                  Deep scan
                </span>
                <span className="block text-[0.75rem] leading-relaxed text-fg-faint">
                  Also try undoing a rescale. Slower, and it is what recovers a
                  passport from an image that has been resized.
                </span>
              </span>
            </label>
            <button
              type="button"
              onClick={scan}
              disabled={!file || scanning}
              className="btn btn-primary w-full"
            >
              {scanning ? "Scanning pixels…" : "Scan image"}
            </button>
            {error && (
              <p className="border-l-2 border-stamp-deny pl-3 text-[0.82rem] text-stamp-deny">
                {error}
              </p>
            )}
          </div>

          <div className="panel p-4">
            <p className="field-label text-fg-faint">See the watermark</p>
            <p className="mt-2 text-[0.78rem] leading-relaxed text-fg-dim">
              Paint what the decoder reads out of every 8&times;8 block. On a
              protected image the 48-bit tile repeats across the frame and the
              pattern is plainly visible. On an unprotected one the same rendering
              is static.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => render("bits")}
                disabled={!file || rendering}
                className="btn btn-ghost"
              >
                {rendering && vizMode === "bits" ? "Rendering…" : "Bit pattern"}
              </button>
              <button
                type="button"
                onClick={() => render("agreement")}
                disabled={!file || rendering}
                className="btn btn-ghost"
              >
                {rendering && vizMode === "agreement"
                  ? "Rendering…"
                  : "Block agreement"}
              </button>
            </div>

            {viz && (
              <div className="mt-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`data:image/png;base64,${viz.image}`}
                  alt={
                    viz.detected
                      ? "Watermark bit pattern rendered over the image"
                      : "Block readings over an image with no watermark"
                  }
                  className="w-full rounded-[2px] border border-ink-600"
                />
                <dl className="mt-2 space-y-1 font-mono text-[0.64rem]">
                  <Row k="Blocks read" v={viz.blocks.toLocaleString()} />
                  <Row
                    k="Mean signal strength"
                    v={`${viz.mean_strength} DCT units`}
                  />
                  {viz.detected ? (
                    <Row
                      k="Blocks agreeing with payload"
                      v={`${viz.agreeing.toLocaleString()} (${(viz.agreement * 100).toFixed(1)}%)`}
                    />
                  ) : (
                    <Row k="Payload recovered" v="none — this is the noise floor" />
                  )}
                </dl>
                <p className="mt-2 text-[0.72rem] leading-relaxed text-fg-faint">
                  {viz.detected
                    ? vizMode === "bits"
                      ? "Light blocks are 1 bits, dark are 0. The repetition is the 6×8 tile — that regularity cannot occur by accident."
                      : "Green blocks read the same bit the recovered payload expects. Red would be blocks that disagree."
                    : "No structure to show. The colours here are just whatever the photograph happened to contain in those two frequency bands."}
                </p>
              </div>
            )}
          </div>
        </div>

        <div>
          {!result ? (
            <div className="panel flex h-full min-h-[300px] items-center justify-center border-dashed p-6 text-center">
              <p className="max-w-[34ch] text-[0.85rem] text-fg-faint">
                Results appear here: whether a locator was found, how confidently, and
                what the registry says about it.
              </p>
            </div>
          ) : (
            <Result result={result} />
          )}
        </div>
      </div>
    </div>
  );
}

function Result({ result }: { result: InspectResult }) {
  const tone = !result.detected
    ? "neutral"
    : result.known
      ? "allow"
      : "hold";

  return (
    <div className="space-y-4">
      <div
        className={`panel p-5 ${
          tone === "allow"
            ? "border-stamp-allow/50"
            : tone === "hold"
              ? "border-stamp-hold/50"
              : ""
        }`}
      >
        <p
          className={`field-label ${
            tone === "allow"
              ? "text-stamp-allow"
              : tone === "hold"
                ? "text-stamp-hold"
                : "text-fg-faint"
          }`}
        >
          {result.detected
            ? result.known
              ? "Passport detected and resolved"
              : "Passport detected, not resolvable"
            : "No passport found"}
        </p>
        <p className="mt-2 text-[0.88rem] leading-relaxed text-fg-dim">
          {result.message}
        </p>

        <dl className="mt-4 space-y-1 border-t border-ink-600 pt-3 font-mono text-[0.66rem]">
          <Row k="Scan time" v={`${result.scan_ms} ms`} />
          <Row
            k="Blocks analysed"
            v={result.decode.detail.blocksAnalyzed.toLocaleString()}
          />
          {result.detected && (
            <>
              <Row k="Confidence" v={String(result.decode.confidence)} />
              <Row k="CRC" v={result.decode.detail.crcOk ? "valid" : "invalid"} />
              <Row
                k="Grid recovery"
                v={
                  result.decode.detail.recoveredFromShift
                    ? `shifted — image was cropped (offset ${result.decode.detail.pixelOffset?.x},${result.decode.detail.pixelOffset?.y})`
                    : "aligned — image not cropped"
                }
              />
              <Row
                k="Rescale"
                v={
                  result.decode.detail.recoveredFromScale !== 1
                    ? `undid ${result.decode.detail.recoveredFromScale}×`
                    : "none detected"
                }
              />
              <Row
                k="Rotation"
                v={
                  result.decode.detail.recoveredFromRotation !== 0
                    ? `undid ${result.decode.detail.recoveredFromRotation}°`
                    : "none detected"
                }
              />
              <Row
                k="Mirroring"
                v={result.decode.detail.recoveredFromMirror ? "undid a flip" : "none detected"}
              />
            </>
          )}
          <Row k="Deep scan" v={result.deep_scan ? "on" : "off"} />
        </dl>
      </div>

      {result.passport && (
        <PassportDocument
          passportId={result.passport.passport_id}
          policy={result.passport.policy}
          policyVersion={result.passport.policy_version}
          subjectRef={result.passport.subject_ref}
          createdAt={result.passport.created_at}
          signatureValid={result.passport.signature_valid}
          animateMrz
        />
      )}

      {result.detected && !result.known && (
        <p className="panel border-stamp-hold/40 p-4 text-[0.82rem] leading-relaxed text-fg-dim">
          A conforming AI tool should treat this as protected and decline to edit until
          it can resolve the passport. An identifier it cannot look up is not
          permission.
        </p>
      )}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-fg-faint">{k}</dt>
      <dd className="text-right text-fg-dim">{v}</dd>
    </div>
  );
}
