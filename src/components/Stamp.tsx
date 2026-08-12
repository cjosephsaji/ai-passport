"use client";

import type { Decision } from "@/lib/policy";

/**
 * The verdict, as a rubber stamp.
 *
 * The decision is the product, so it gets the one piece of theatre in the
 * interface: it lands rotated and slightly over-inked, the way a stamp does.
 * Everything around it stays quiet.
 */

const STYLES: Record<
  Decision,
  { className: string; word: string; sub: string }
> = {
  ALLOW: { className: "stamp-allow", word: "Authorised", sub: "Edit may proceed" },
  DENY: { className: "stamp-deny", word: "Blocked", sub: "Edit refused" },
  REQUEST_PERMISSION: {
    className: "stamp-hold",
    word: "Held",
    sub: "Awaiting rights holder",
  },
};

export function Stamp({
  decision,
  animate = true,
  size = "lg",
}: {
  decision: Decision;
  animate?: boolean;
  size?: "sm" | "lg";
}) {
  const style = STYLES[decision];
  return (
    <div
      className={`stamp ${style.className} ${animate ? "stamp-strike" : ""} ${
        size === "lg" ? "text-[1.6rem]" : "text-[0.95rem] px-3 py-1.5"
      }`}
      role="status"
    >
      <span>{style.word}</span>
      <span
        className={`font-mono font-medium tracking-[0.14em] ${
          size === "lg" ? "text-[0.6rem]" : "text-[0.5rem]"
        }`}
      >
        {style.sub.toUpperCase()}
      </span>
    </div>
  );
}

/** A compact inline chip for lists, where a full stamp would shout. */
export function DecisionChip({ decision }: { decision: string }) {
  const tone =
    decision === "ALLOW" || decision === "APPROVED"
      ? "border-stamp-allow/60 text-stamp-allow"
      : decision === "DENY" || decision === "DENIED" || decision === "REVOKED"
        ? "border-stamp-deny/60 text-stamp-deny"
        : "border-stamp-hold/60 text-stamp-hold";
  return (
    <span
      className={`inline-block rounded-[2px] border px-1.5 py-0.5 font-mono text-[0.6rem] font-bold tracking-[0.12em] ${tone}`}
    >
      {decision.replace(/_/g, " ")}
    </span>
  );
}
