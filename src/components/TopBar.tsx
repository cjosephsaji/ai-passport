"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * The header of the document.
 *
 * The pending-request count is live because the demo depends on it: when the
 * requester asks for permission, the rights holder's desk should visibly light
 * up without anyone touching a keyboard.
 */

const LINKS = [
  { href: "/creator", label: "Rights holder desk" },
  { href: "/editor", label: "AI editor" },
  { href: "/inspector", label: "Inspector" },
  { href: "/protocol", label: "Protocol" },
];

export function TopBar() {
  const pathname = usePathname();
  const [pending, setPending] = useState(0);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch("/api/requests?ownerId=alice", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as {
          requests: Array<{ status: string }>;
        };
        if (alive) {
          setPending(data.requests.filter((r) => r.status === "pending").length);
        }
      } catch {
        // A dropped poll is not worth surfacing; the next one will land.
      }
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <header className="sticky top-0 z-40 border-b border-ink-600 bg-ink-900/92 backdrop-blur">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-8 gap-y-3 px-5 py-3">
        <Link href="/" className="group flex items-center gap-3">
          <Seal />
          <span className="leading-none">
            <span className="doc-title block text-[1.05rem] text-fg">AI PASSPORT</span>
            <span className="field-label block text-fg-faint">
              Consent registry · prototype
            </span>
          </span>
        </Link>

        <nav className="flex flex-wrap items-center gap-x-1 gap-y-1">
          {LINKS.map((link) => {
            const active =
              pathname === link.href || pathname.startsWith(`${link.href}/`);
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={`relative rounded-[3px] px-3 py-1.5 text-[0.82rem] font-medium transition-colors ${
                  active
                    ? "bg-ink-700 text-fg"
                    : "text-fg-dim hover:bg-ink-800 hover:text-fg"
                }`}
              >
                {link.label}
                {link.href === "/creator" && pending > 0 && (
                  <span
                    className="ml-2 inline-flex min-w-[1.15rem] items-center justify-center rounded-full bg-stamp-hold px-1.5 py-0.5 font-mono text-[0.62rem] font-bold text-ink-900"
                    aria-label={`${pending} request${pending === 1 ? "" : "s"} awaiting a decision`}
                  >
                    {pending}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}

/** A foil seal, drawn rather than imported. */
function Seal() {
  return (
    <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
      <circle
        cx="15"
        cy="15"
        r="13"
        fill="none"
        stroke="var(--color-foil)"
        strokeWidth="1.2"
      />
      <circle
        cx="15"
        cy="15"
        r="10"
        fill="none"
        stroke="var(--color-foil-dim)"
        strokeWidth="0.7"
        strokeDasharray="2 2"
      />
      <path
        d="M15 7.5 L21 12 L18.7 19.5 L11.3 19.5 L9 12 Z"
        fill="none"
        stroke="var(--color-foil)"
        strokeWidth="1.1"
      />
      <circle cx="15" cy="15" r="2" fill="var(--color-foil)" />
    </svg>
  );
}
