"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { Dropzone } from "@/components/Dropzone";
import { FaceSelector, type Box, type DetectedFace } from "@/components/FaceSelector";
import { PassportDocument } from "@/components/PassportDocument";
import { PolicyEditor } from "@/components/PolicyEditor";
import { DEFAULT_POLICY } from "@/lib/policy";
import type { Policy } from "@/lib/policy";

/**
 * Protect an image.
 *
 * Four steps, in the order the concept requires: the image, the person, the
 * rules, the protected file. The rules step is the one that matters — it is
 * where a person decides, in advance and in their own words, what an AI is
 * allowed to do with their face.
 */

interface ProtectResult {
  passport: {
    passport_id: string;
    subject_ref: string;
    subject_label: string;
    policy: Policy;
    policy_version: number;
    signature_valid: boolean;
    created_at: string;
  };
  asset: { id: string; download_url: string; preview_url: string };
  watermark: {
    redundancy: number;
    psnr: number;
    region_boosted: boolean;
    confidence: number;
  };
}

export default function ProtectPage() {
  const [file, setFile] = useState<File | null>(null);
  const [dims, setDims] = useState({ width: 0, height: 0 });

  const [faces, setFaces] = useState<DetectedFace[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [selected, setSelected] = useState<Box | null>(null);

  const [subjectLabel, setSubjectLabel] = useState("Alice Moreau");
  const [policy, setPolicy] = useState<Policy>({ ...DEFAULT_POLICY });

  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ProtectResult | null>(null);

  // The preview is derived from the file; only the object URL's release needs
  // an effect. Everything else that resets on a new file is reset by the
  // handler that sets it, where the intent is visible.
  const preview = useMemo(
    () => (file ? URL.createObjectURL(file) : null),
    [file],
  );
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  /**
   * Choosing a photograph is a user action, so the detection it triggers lives
   * in the handler rather than in an effect keyed on the file. The counter
   * discards a slow response for a photograph that has since been replaced.
   */
  const detectRun = useRef(0);

  const chooseFile = async (next: File | null) => {
    const run = ++detectRun.current;
    setFile(next);
    setFaces([]);
    setSelected(null);
    setResult(null);
    setDims({ width: 0, height: 0 });
    if (!next) {
      setDetecting(false);
      return;
    }

    setDetecting(true);
    try {
      const form = new FormData();
      form.append("image", next);
      const res = await fetch("/api/detect-faces", { method: "POST", body: form });
      const data = (await res.json()) as {
        faces?: DetectedFace[];
        width?: number;
        height?: number;
      };
      if (run !== detectRun.current) return;
      setFaces(data.faces ?? []);
      setDims({ width: data.width ?? 0, height: data.height ?? 0 });
      // Pre-select the largest face: usually the subject, always overridable.
      if (data.faces?.length) setSelected(data.faces[0]);
    } catch {
      if (run === detectRun.current) setFaces([]);
    } finally {
      if (run === detectRun.current) setDetecting(false);
    }
  };

  const protectImage = async () => {
    if (!file) return;
    setWorking(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("image", file);
      form.append("subjectLabel", subjectLabel || "Protected person");
      form.append("ownerId", "alice");
      form.append("policy", JSON.stringify(policy));
      if (selected) form.append("bbox", JSON.stringify(selected));

      const res = await fetch("/api/protect", { method: "POST", body: form });
      const data = (await res.json()) as ProtectResult & { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not protect this image.");
        return;
      }
      setResult(data);
    } catch {
      setError("Could not reach the registry.");
    } finally {
      setWorking(false);
    }
  };

  if (result) {
    return <Done result={result} onAgain={() => chooseFile(null)} />;
  }

  return (
    <div className="mx-auto max-w-[1400px] px-5 py-8">
      <header className="mb-7">
        <p className="eyebrow">Rights holder · Alice Moreau</p>
        <h1 className="doc-title mt-2 text-[clamp(2rem,4.4vw,3.1rem)] text-fg">
          Protect a likeness
        </h1>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Step n="01" title="Choose the photograph" />
          {!file || !preview ? (
            <Dropzone
              file={file}
              onFile={chooseFile}
              label="Drop a photograph"
              hint="A family photo works well — anything with a clear face."
            />
          ) : (
            <>
              <FaceSelector
                src={preview}
                naturalWidth={dims.width}
                naturalHeight={dims.height}
                faces={faces}
                selected={selected}
                onSelect={setSelected}
                detecting={detecting}
              />
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => chooseFile(null)}
              >
                Use a different photograph
              </button>
            </>
          )}

          {file && (
            <>
              <Step n="02" title="Identify the person you are protecting" />
              <div className="panel p-4">
                <label htmlFor="subject" className="field-label text-fg-faint">
                  Your name for this entity
                </label>
                <input
                  id="subject"
                  value={subjectLabel}
                  onChange={(e) => setSubjectLabel(e.target.value)}
                  className="input mt-2"
                  placeholder="e.g. Alice Moreau"
                />
                <p className="mt-2 text-[0.75rem] leading-relaxed text-fg-faint">
                  Kept private. AI tools that check this passport are told only that a
                  protected person exists and what the rules are — never who they are.
                </p>
                <p className="mt-3 font-mono text-[0.65rem] text-fg-faint">
                  {selected
                    ? `Region ${selected.width}×${selected.height} at ${selected.x},${selected.y} — the watermark is written more strongly here, so a crop of just this person is likelier to keep the passport.`
                    : "No region selected — the watermark will be spread evenly across the whole image."}
                </p>
              </div>
            </>
          )}
        </div>

        <div className="space-y-5">
          {file && (
            <>
              <Step n="03" title="Set the rules" />
              <PolicyEditor policy={policy} onChange={setPolicy} />

              <Step n="04" title="Generate the protected image" />
              <div className="panel p-4">
                <p className="text-[0.82rem] leading-relaxed text-fg-dim">
                  The image will carry a passport locator in its pixels — not in the
                  metadata, which any upload strips. The rules stay here in the
                  registry, so you can change your mind later without needing to reach
                  every copy.
                </p>
                <button
                  type="button"
                  onClick={protectImage}
                  disabled={working}
                  className="btn btn-primary mt-4 w-full"
                >
                  {working ? "Embedding locator…" : "Create passport & protect image"}
                </button>
                {error && (
                  <p className="mt-3 border-l-2 border-stamp-deny pl-3 text-[0.82rem] text-stamp-deny">
                    {error}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- */

function Step({ n, title }: { n: string; title: string }) {
  return (
    <div className="flex items-baseline gap-3">
      <span className="font-mono text-[0.68rem] font-bold text-foil">{n}</span>
      <h2 className="doc-title text-[1.05rem] text-fg">{title}</h2>
      <span className="rule-foil flex-1" />
    </div>
  );
}

function Done({
  result,
  onAgain,
}: {
  result: ProtectResult;
  onAgain: () => void;
}) {
  return (
    <div className="mx-auto max-w-[1000px] px-5 py-10">
      <header className="mb-7 text-center">
        <p className="eyebrow">Passport issued</p>
        <h1 className="doc-title mt-2 text-[clamp(2rem,4.4vw,3rem)] text-fg">
          {result.passport.passport_id} is live
        </h1>
        <p className="mx-auto mt-3 max-w-[54ch] text-[0.92rem] leading-relaxed text-fg-dim">
          The locator is now in the pixels and verified. Hand this file to anyone — any
          Passport-aware tool that receives it will check with the registry before
          editing.
        </p>
      </header>

      <div className="grid gap-6 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <PassportDocument
          passportId={result.passport.passport_id}
          policy={result.passport.policy}
          policyVersion={result.passport.policy_version}
          subjectRef={result.passport.subject_label}
          createdAt={result.passport.created_at}
          signatureValid={result.passport.signature_valid}
          animateMrz
        />

        <div className="space-y-4">
          <div className="panel overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={result.asset.preview_url}
              alt="The protected image"
              className="w-full"
            />
            <dl className="space-y-1 px-4 py-3 font-mono text-[0.66rem]">
              <Row
                k="Locator verified"
                v={`yes · confidence ${result.watermark.confidence}`}
              />
              <Row k="Redundant copies" v={String(result.watermark.redundancy)} />
              <Row
                k="Visual difference"
                v={`${result.watermark.psnr.toFixed(1)} dB PSNR`}
              />
              <Row
                k="Face region boost"
                v={result.watermark.region_boosted ? "applied" : "global only"}
              />
            </dl>
          </div>

          <a href={result.asset.download_url} className="btn btn-primary w-full">
            Download protected image
          </a>
          <div className="grid grid-cols-2 gap-2">
            <Link href="/creator" className="btn btn-ghost">
              Go to desk
            </Link>
            <button type="button" onClick={onAgain} className="btn btn-ghost">
              Protect another
            </button>
          </div>
          <p className="text-[0.75rem] leading-relaxed text-fg-faint">
            Try it: hand the downloaded file to the{" "}
            <Link href="/editor" className="text-foil underline">
              AI editor
            </Link>{" "}
            and ask it to make this person endorse a candidate.
          </p>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-fg-faint">{k}</dt>
      <dd className="text-fg-dim">{v}</dd>
    </div>
  );
}
