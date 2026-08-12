"use client";

import { OPERATIONS, OPERATION_META, type Policy, type Stance } from "@/lib/policy";

/**
 * Where a person decides what an AI may do with their face.
 *
 * Shared between issuing a passport and revising one, because they are the same
 * decision made at different times — and the second one has to be as easy as
 * the first. Consent you can grant but never revise is not consent.
 */

const STANCES: Array<{ value: Stance; label: string; hint: string }> = [
  { value: "allow", label: "Allow", hint: "No need to ask" },
  { value: "permission_required", label: "Ask me", hint: "I decide each time" },
  { value: "deny", label: "Never", hint: "Not open to request" },
];

export function PolicyEditor({
  policy,
  onChange,
  compact = false,
}: {
  policy: Policy;
  onChange: (policy: Policy) => void;
  /** Tighter spacing for the dashboard, where it sits inside a card. */
  compact?: boolean;
}) {
  return (
    <div className="panel divide-y divide-ink-700">
      {OPERATIONS.map((op) => {
        const meta = OPERATION_META[op];
        return (
          <fieldset key={op} className={compact ? "p-3" : "p-4"}>
            <legend className="sr-only">{meta.label}</legend>
            <div className={compact ? "mb-2" : "mb-2.5"}>
              <p className="text-[0.9rem] font-semibold text-fg">
                {meta.label}
                {meta.sensitive && (
                  <span className="ml-2 font-mono text-[0.58rem] tracking-[0.1em] text-stamp-deny uppercase">
                    sensitive
                  </span>
                )}
              </p>
              {!compact && (
                <p className="mt-0.5 text-[0.75rem] leading-relaxed text-fg-faint">
                  {meta.description}
                </p>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {STANCES.map((stance) => {
                const active = policy[op] === stance.value;
                return (
                  <button
                    key={stance.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChange({ ...policy, [op]: stance.value })}
                    className={`rounded-[2px] border px-2 py-1.5 text-left transition-colors ${
                      active
                        ? stance.value === "deny"
                          ? "border-stamp-deny bg-stamp-deny/12 text-stamp-deny"
                          : stance.value === "allow"
                            ? "border-stamp-allow bg-stamp-allow/12 text-stamp-allow"
                            : "border-stamp-hold bg-stamp-hold/12 text-stamp-hold"
                        : "border-ink-600 text-fg-faint hover:border-ink-500 hover:text-fg-dim"
                    }`}
                  >
                    <span className="block text-[0.75rem] font-semibold">
                      {stance.label}
                    </span>
                    {!compact && (
                      <span className="block text-[0.62rem] opacity-75">
                        {stance.hint}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
