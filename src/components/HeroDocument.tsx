"use client";

import { useEffect, useState } from "react";

import { Stamp } from "@/components/Stamp";
import { DEFAULT_POLICY } from "@/lib/policy";
import { mrzIdentityLine, mrzPolicyLine } from "@/lib/mrz";

/**
 * The thesis, on load.
 *
 * A passport resolves out of the pixels and a refusal lands on it. That is the
 * entire product in one gesture, and it is the first thing anyone sees.
 */
export function HeroDocument() {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timers = [
      setTimeout(() => setPhase(1), 450),
      setTimeout(() => setPhase(2), 1000),
      setTimeout(() => setPhase(3), 1650),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  return (
    /* Padding at the foot leaves room for the stamp to overhang without being
       clipped by the section it sits in. */
    <div className="relative pb-10">
      <div className="document p-5 sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="field-label text-ink-900/55">Consent document</p>
            <p className="doc-title mt-1 text-[2.1rem] text-ink-900">P-A7F291</p>
          </div>
          <div className="text-right">
            <p className="field-label text-ink-900/55">Requested</p>
            <p className="text-[0.82rem] font-semibold text-ink-900">
              Likeness editing
            </p>
            <p className="text-[0.82rem] font-semibold text-stamp-deny">
              Political endorsement
            </p>
          </div>
        </div>

        <p className="mt-4 border-l-2 border-ink-900/25 pl-3 text-[0.85rem] leading-relaxed text-ink-900/75 italic">
          &ldquo;Make this person hold a sign saying Vote for Candidate X.&rdquo;
        </p>

        <div className="mt-5 border-t-2 border-dashed border-ink-900/25 pt-3">
          <p className="mrz min-h-[3.2em]">
            {phase >= 1 && (
              <span className="mrz-line block">
                {mrzIdentityLine("P-A7F291", 1)}
              </span>
            )}
            {phase >= 2 && (
              <span className="mrz-line block">{mrzPolicyLine(DEFAULT_POLICY)}</span>
            )}
          </p>
        </div>

        <p className="mt-3 font-mono text-[0.6rem] leading-relaxed text-ink-900/55">
          POL=political endorsement · D=deny — read straight off the strip
        </p>
      </div>

      {phase >= 3 && (
        <div className="absolute right-4 bottom-0 sm:right-8">
          <Stamp decision="DENY" />
        </div>
      )}
    </div>
  );
}
