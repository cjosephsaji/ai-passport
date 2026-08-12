import { HONEST_CLAIM, LIMITATIONS, VS_C2PA } from "@/lib/limitations";
import { OPERATIONS, OPERATION_META } from "@/lib/policy";
import { MRZ_CODES } from "@/lib/mrz";

export const metadata = {
  title: "Protocol — AI Passport",
};

/**
 * The specification, including the parts that are inconvenient.
 *
 * A consent system that oversells itself makes people less safe, because they
 * make riskier decisions believing they are covered. The limitations are on
 * the same page as the claims, at the same weight.
 */
export default function ProtocolPage() {
  return (
    <div className="mx-auto max-w-[900px] px-5 py-10">
      <header className="mb-10">
        <p className="eyebrow">Specification</p>
        <h1 className="doc-title mt-2 text-[clamp(2rem,4.4vw,3.1rem)] text-fg">
          How it works, and what it does not do
        </h1>
        <p className="mt-4 border-l-2 border-foil pl-4 text-[1.05rem] leading-relaxed text-fg">
          {HONEST_CLAIM}
        </p>
      </header>

      <Section title="The chain">
        <ol className="space-y-3">
          {[
            {
              step: "Pixels",
              text: "The image carries a compact locator in its luminance channel — a magic marker, a version, the passport id, and a checksum. Nothing else. Not the policy.",
            },
            {
              step: "Locator",
              text: "AP1 | P-A7F291 | crc. Forty-eight bits, tiled redundantly across the image so a crop still resolves.",
            },
            {
              step: "Registry",
              text: "The id resolves to the passport, which holds the current policy — signed, versioned, and changeable at any time by the rights holder.",
            },
            {
              step: "Intent",
              text: "The requester's prompt is classified into a fixed vocabulary of operations. Rules first, language model second, and the model may only add operations, never remove one.",
            },
            {
              step: "Decision",
              text: "The policy engine returns ALLOW, DENY, or REQUEST_PERMISSION. Deny overrides everything. Permits unlock what needs asking; they never unlock what was refused.",
            },
          ].map((item, i) => (
            <li key={item.step} className="flex gap-4">
              <span className="font-mono text-[0.7rem] font-bold text-foil">
                {String(i + 1).padStart(2, "0")}
              </span>
              <div>
                <p className="doc-title text-[0.95rem] text-fg">{item.step}</p>
                <p className="mt-1 text-[0.88rem] leading-relaxed text-fg-dim">
                  {item.text}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Why the policy is not in the image">
        <p className="text-[0.92rem] leading-relaxed text-fg-dim">
          Because people change their minds, and because they cannot recall a
          photograph. If the rules travelled inside the file, revising them would mean
          finding and rewriting every copy that ever left your hands. Embedding only an
          identifier means the answer is looked up at the moment it matters. The image
          says <em>who</em>; the registry says <em>what is allowed, now</em>.
        </p>
      </Section>

      <Section title="Operation vocabulary">
        <p className="mb-4 text-[0.88rem] leading-relaxed text-fg-dim">
          Policies are structured, not prose. Two independent implementations must
          reach the same verdict on the same passport, which rules out
          natural-language rules as the primary mechanism.
        </p>
        <dl className="panel divide-y divide-ink-700">
          {OPERATIONS.map((op) => (
            <div key={op} className="flex flex-wrap gap-x-4 gap-y-1 p-3">
              <dt className="w-full">
                <span className="font-mono text-[0.7rem] font-bold text-foil">
                  {MRZ_CODES[op]}
                </span>
                <span className="ml-2 text-[0.88rem] font-semibold text-fg">
                  {OPERATION_META[op].label}
                </span>
                <span className="ml-2 font-mono text-[0.62rem] text-fg-faint">
                  {op}
                </span>
              </dt>
              <dd className="text-[0.8rem] leading-relaxed text-fg-dim">
                {OPERATION_META[op].description}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 font-mono text-[0.68rem] text-fg-faint">
          Each takes one of three stances: allow · permission_required · deny
        </p>
      </Section>

      <Section title="What this does not do">
        <ul className="space-y-4">
          {LIMITATIONS.map((limitation) => (
            <li key={limitation.claim} className="panel p-4">
              <p className="text-[0.88rem] font-semibold text-stamp-deny line-through decoration-stamp-deny/50">
                {limitation.claim}
              </p>
              <p className="mt-1.5 text-[0.88rem] leading-relaxed text-fg-dim">
                {limitation.reality}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Not the same question as provenance">
        <div className="panel grid gap-4 p-4 sm:grid-cols-2">
          <div>
            <p className="field-label text-fg-faint">Provenance asks</p>
            <p className="mt-1 text-[0.88rem] text-fg">{VS_C2PA.provenance}</p>
          </div>
          <div>
            <p className="field-label text-foil">A passport asks</p>
            <p className="mt-1 text-[0.88rem] text-fg">{VS_C2PA.passport}</p>
          </div>
        </div>
        <p className="mt-3 text-[0.88rem] leading-relaxed text-fg-dim">
          {VS_C2PA.note}
        </p>
      </Section>

      <Section title="Implementing it">
        <p className="text-[0.92rem] leading-relaxed text-fg-dim">
          Everything a third party needs — the registry&rsquo;s Ed25519 public key, the
          operation vocabulary, and the locator wire format — is served at{" "}
          <code className="rounded-[2px] bg-ink-800 px-1.5 py-0.5 font-mono text-[0.8rem] text-foil">
            GET /api/registry
          </code>
          .
        </p>
      </Section>

      <footer className="mt-14 border-t border-ink-600 pt-5">
        <p className="text-[0.8rem] text-fg-dim">
          Built by{" "}
          <a
            href="https://github.com/cjosephsaji"
            className="text-foil underline"
            rel="author"
          >
            Chris Joseph Saji
          </a>{" "}
          for the AI Passport Ideathon, Creative Track &middot; August 2026.
        </p>
        <p className="mt-1 font-mono text-[0.65rem] text-fg-faint">
          &copy; 2026 Chris Joseph Saji &middot; AGPL-3.0 &middot; source and
          licence terms in the repository
        </p>
      </footer>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-10">
      <div className="mb-4 flex items-baseline gap-3">
        <h2 className="doc-title text-[1.25rem] text-fg">{title}</h2>
        <span className="rule-foil flex-1" />
      </div>
      {children}
    </section>
  );
}
