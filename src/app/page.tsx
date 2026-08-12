import Link from "next/link";

import { HeroDocument } from "@/components/HeroDocument";
import { HONEST_CLAIM } from "@/lib/limitations";

export default function Home() {
  return (
    <div className="mx-auto max-w-[1400px] px-5 py-10">
      {/* Hero: the refusal, because that is the moment the idea lands. */}
      <section className="grid items-center gap-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-16">
        <div>
          <p className="eyebrow">Ideathon prototype · creative track</p>
          <h1 className="doc-title mt-3 text-[clamp(2.4rem,6vw,4.4rem)] text-fg">
            Consent that
            <br />
            travels with
            <br />
            <span className="text-foil">the picture.</span>
          </h1>
          <p className="mt-6 max-w-[52ch] text-[1.05rem] leading-relaxed text-fg-dim">
            AI Passport turns a person&rsquo;s consent into a machine-readable
            permission that rides inside the image itself — and that an AI can check
            before it acts, not after.
          </p>

          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/editor" className="btn btn-primary">
              See it refuse an edit
            </Link>
            <Link href="/creator/protect" className="btn btn-ghost">
              Protect an image
            </Link>
          </div>

          <p className="mt-8 max-w-[54ch] border-l-2 border-ink-500 pl-4 text-[0.85rem] leading-relaxed text-fg-faint">
            {HONEST_CLAIM}{" "}
            <Link href="/protocol" className="text-foil underline">
              What it does not do
            </Link>
          </p>
        </div>

        <div className="lg:pb-8">
          <HeroDocument />
        </div>
      </section>

      {/* The chain, stated once, plainly. */}
      <section className="mt-24">
        <div className="mb-6 flex items-baseline gap-3">
          <h2 className="doc-title text-[1.3rem] text-fg">The separation that matters</h2>
          <span className="rule-foil flex-1" />
        </div>
        <div className="grid gap-4 md:grid-cols-4">
          {[
            {
              k: "The watermark",
              v: "identifies the passport",
              d: "48 bits in the luminance channel — magic, version, id, checksum. Survives re-encoding, cropping, and metadata stripping. Nothing about the rules is in the file.",
            },
            {
              k: "The passport",
              v: "defines the current rules",
              d: "Held in the registry, signed, versioned. The rights holder can change it at any moment without needing to reach a single distributed copy.",
            },
            {
              k: "The AI",
              v: "understands the request",
              d: "The prompt is classified into a fixed vocabulary of operations, so a decision does not depend on interpreting prose.",
            },
            {
              k: "The engine",
              v: "decides whether it may proceed",
              d: "Allow, deny, or ask. Deny always wins. A permit can unlock what needs asking; it can never unlock what was refused.",
            },
          ].map((item) => (
            <article key={item.k} className="panel p-4">
              <p className="doc-title text-[0.95rem] text-foil">{item.k}</p>
              <p className="mt-0.5 text-[0.95rem] font-semibold text-fg">{item.v}</p>
              <p className="mt-2 text-[0.8rem] leading-relaxed text-fg-faint">
                {item.d}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* Doors. */}
      <section className="mt-20 grid gap-5 md:grid-cols-3">
        <Door
          href="/creator"
          role="Rights holder"
          title="Set your rules"
          body="Protect a photograph, choose what AI may do with your likeness, answer requests, and read the receipt trail."
        />
        <Door
          href="/editor"
          role="Requester"
          title="Try to edit a protected image"
          body="The Passport-aware editor. Ask for a political edit and watch it refuse; ask for an outfit change and watch it ask."
          accent
        />
        <Door
          href="/inspector"
          role="Anyone"
          title="Scan an image"
          body="Read the locator out of any file. Screenshot it, crop it, re-save it as a JPEG — see what survives."
        />
      </section>
    </div>
  );
}

function Door({
  href,
  role,
  title,
  body,
  accent,
}: {
  href: string;
  role: string;
  title: string;
  body: string;
  accent?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`panel group flex flex-col gap-2 p-5 transition-colors hover:border-foil-dim ${
        accent ? "border-foil-dim/60" : ""
      }`}
    >
      <p className="field-label text-fg-faint">{role}</p>
      <p className="doc-title text-[1.25rem] text-fg">{title}</p>
      <p className="text-[0.85rem] leading-relaxed text-fg-dim">{body}</p>
      <span className="mt-auto pt-3 font-mono text-[0.68rem] text-foil transition-transform group-hover:translate-x-1">
        Open →
      </span>
    </Link>
  );
}
