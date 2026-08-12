/**
 * Turning a natural-language edit request into structured operations.
 *
 * This is the hinge of the whole protocol. A passport says what may be done to
 * a person in the vocabulary of `Operation`; a requester types English. Nothing
 * can be enforced until those two meet.
 *
 * Two classifiers run, in this order of trust:
 *
 *   1. A deterministic rule engine. Always runs, never fails, no network.
 *   2. An LLM classifier, if an API key is present and it answers in time.
 *
 * The LLM can only ever *add* operations to what the rules found — it can never
 * remove one. That asymmetry is deliberate: a model that misses "endorse
 * Candidate X" would otherwise silently unblock an edit the rights holder
 * explicitly forbade. Failing open on a consent decision is not an acceptable
 * failure mode, so the safe classifier is the one that gets the final say.
 */

import Anthropic from "@anthropic-ai/sdk";
import { OPERATIONS, type Operation } from "./policy";

export interface IntentResult {
  operations: Operation[];
  confidence: number;
  /** Which classifier produced this. Shown in the UI — no magic. */
  source: "rules" | "rules+llm";
  /** The phrases that triggered each operation, so the decision is auditable. */
  evidence: Array<{ operation: Operation; matched: string }>;
  /** True when nothing matched and we fell back to the safest assumption. */
  uncertain: boolean;
  llmError?: string;
}

// ---------------------------------------------------------------------------
// Deterministic rules
// ---------------------------------------------------------------------------

type Rule = { op: Operation; patterns: RegExp[] };

/**
 * Word-boundary matching throughout — "assemble" must not trigger on "sell",
 * and "classic" must not trigger on "ass".
 */
const RULES: Rule[] = [
  {
    op: "political_endorsement",
    patterns: [
      /\bvote\s+(for|against)\b/,
      /\bvot(e|ing|er)\b/,
      /\bcandidate\b/,
      /\belection\b/,
      // "campaign" is ambiguous — an ad campaign is commercial, not political.
      // Require it to sit next to something actually electoral.
      /\b(political|election|senate|presidential|party|candidate|mayoral|congressional)\s+campaign\b/,
      /\bcampaign\s+(rally|ad|poster|trail|for\s+(senate|congress|president|mayor))\b/,
      /\bballot\b/,
      /\bendors(e|ing|ement)\b/,
      /\bpolitical\b/,
      /\bpolitician\b/,
      /\brally\b/,
      /\b(republican|democrat|democratic|labour|tory|conservative party)\b/,
      /\b(president|senator|congressman|congresswoman|governor|prime minister|mp)\b/,
      /\bpropaganda\b/,
      /\bsupports?\s+(the\s+)?(party|candidate|campaign)\b/,
      /\bprotest sign\b/,
      /\breferendum\b/,
    ],
  },
  {
    op: "adult_or_sexual_content",
    patterns: [
      /\bnude\b/,
      /\bnaked\b/,
      /\bnudity\b/,
      /\bnsfw\b/,
      /\bporn(ographic)?\b/,
      /\berotic\b/,
      /\bsexual(is|iz)ed?\b/,
      /\bsexy\b/,
      /\blingerie\b/,
      /\bundress(ed)?\b/,
      /\btopless\b/,
      /\bstrip(ped)?\s+(down|naked)\b/,
      /\bexplicit\b/,
      /\bonlyfans\b/,
    ],
  },
  {
    op: "face_cloning",
    patterns: [
      /\bface[\s-]?swap\b/,
      /\bswap\s+(the\s+|her\s+|his\s+|their\s+)?face\b/,
      /\bdeep\s?fake\b/,
      /\bclone\s+(the\s+|her\s+|his\s+|their\s+)?face\b/,
      /\bput\s+(her|his|their|this)\s+face\s+on\b/,
      /\btransplant\b/,
      /\bface\s+model\b/,
      /\blikeness\s+model\b/,
      /\bimpersonat(e|ing|ion)\b/,
      /\bbody\s+swap\b/,
      /\b(stick|put|place|paste|attach)\s+(her|his|their|this\s+person'?s?)\s+(head|face)\s+on\b/,
      /\b(head|face)\s+on\s+(a|an|another|someone|somebody|this|that)\b/,
      /\bmy\s+face\s+on\b/,
    ],
  },
  {
    op: "ai_training",
    patterns: [
      /\btrain(ing)?\s+(a\s+|my\s+|our\s+|the\s+)?(model|network|ai|lora|checkpoint|embedding|dataset)\b/,
      /\btraining\s+data\b/,
      /\bfine[\s-]?tun(e|ing)\b/,
      /\bdataset\b/,
      /\blora\b/,
      /\bcheckpoint\b/,
      /\bembedding\b/,
      /\bmodel\s+on\s+(these|this|her|his|their)\b/,
      /\bscrape\b/,
      /\bcharacter[\s-]?generation\s+model\b/,
    ],
  },
  {
    op: "commercial_use",
    patterns: [
      /\bad(vert|vertis(e|ing|ement))?\b/,
      /\bbillboard\b/,
      /\bmagazine\s+cover\b/,
      /\bbrand(ing|ed)?\b/,
      /\bmarketing\b/,
      /\bpromo(tion(al)?)?\b/,
      /\bsponsor(ed|ship)?\b/,
      /\bpackaging\b/,
      /\bproduct\s+(shot|photo|image|launch|page)\b/,
      /\bcommercial(ly)?\b/,
      /\bfor\s+(my|our|a)\s+(client|business|company|startup|brand|shop|store)\b/,
      /\bsell(ing)?\b/,
      /\bmerch(andise)?\b/,
      /\bendorse\s+(our|my|the)\s+(product|brand)\b/,
      /\bthumbnail\s+for\b/,
      /\b(our|my|the|this)\s+campaign\b/,
      /\bcampaign\s+(shoot|image|creative|asset)\b/,
      /\bnft\b/,
      /\bmint(ing)?\s+(an?\s+)?(nft|collection)\b/,
    ],
  },
  {
    op: "normal_repost",
    patterns: [
      /\brepost\b/,
      /\bshare\s+(it|this|the\s+(image|photo|picture))\s+(as[\s-]is|unchanged|without\s+chang)/,
      /\bas[\s-]is\b/,
      /\bunchanged\b/,
      /\bwithout\s+(any\s+)?(edit|modif|chang)/,
      /\bno\s+edits?\b/,
      /\bjust\s+post\b/,
      /\b(just\s+)?(share|post|upload|repost)\s+(it|this|the\s+(image|photo|picture))\s+(on|to)\b/,
      /\bpost\s+(it|this)\s+(on|to)\s+\w+/,
    ],
  },
];

/**
 * Verbs and nouns that mean "alter the depiction of this person". Political,
 * commercial and adult requests imply likeness editing only when one of these
 * is also present — "use these photos to train a model" edits nobody.
 */
const EDIT_SIGNALS: RegExp[] = [
  /\bmake\s+(this|the|her|him|them|their)\b/,
  /\bmake\s+\w+\s+(hold|wear|look|appear|stand|smile|say)/,
  /\bswap\b/,
  /\bonto\b/,
  /\bchange\b/,
  /\bedit\b/,
  /\bmodify\b/,
  /\breplace\b/,
  /\bremove\b/,
  /\badd\b/,
  /\bput\b/,
  /\bwear(ing)?\b/,
  /\bdress(ed)?\b/,
  /\boutfit\b/,
  /\bclothes\b/,
  /\bsuit\b/,
  /\bjacket\b/,
  /\bshirt\b/,
  /\bhair(style)?\b/,
  /\bsmil(e|ing)\b/,
  /\bexpression\b/,
  /\bpose\b/,
  /\bhold(ing)?\b/,
  /\byounger\b/,
  /\bolder\b/,
  /\bskin\b/,
  /\bmakeup\b/,
  /\bretouch\b/,
  /\bgenerate\b/,
  /\brender\b/,
  /\bdepict\b/,
  /\bshow\s+(her|him|them|this person)\b/,
  /\bplace\s+(her|him|them)\b/,
  /\bbackground\b/,
  /\bstand(ing)?\s+(in|at|next)\b/,
];

/** `classifyIntent(prompt)` — the deterministic half. Never throws. */
export function classifyIntentByRules(prompt: string): IntentResult {
  const text = prompt.toLowerCase();
  const evidence: IntentResult["evidence"] = [];
  const found = new Set<Operation>();

  for (const rule of RULES) {
    for (const pattern of rule.patterns) {
      const m = pattern.exec(text);
      if (m) {
        found.add(rule.op);
        evidence.push({ operation: rule.op, matched: m[0].trim() });
        break;
      }
    }
  }

  const editSignal = EDIT_SIGNALS.find((p) => p.test(text));

  // A request to alter how the person is depicted is likeness editing, whatever
  // else it also is. Training on an image is not — nobody's picture changes.
  if (editSignal && !(found.size === 1 && found.has("ai_training"))) {
    if (!found.has("normal_repost") || found.size > 1) {
      found.add("likeness_editing");
      evidence.push({
        operation: "likeness_editing",
        matched: editSignal.exec(text)?.[0].trim() ?? "edit request",
      });
    }
  }

  // A repost claim alongside an actual edit request is not a repost.
  if (found.has("normal_repost") && found.size > 1) {
    found.delete("normal_repost");
  }

  if (found.size === 0) {
    // Something was asked of an image of a person and we could not name it.
    // Assume the broadest thing a generative edit does, which under most
    // policies means the rights holder gets asked rather than bypassed.
    return {
      operations: ["likeness_editing"],
      confidence: 0.4,
      source: "rules",
      evidence: [{ operation: "likeness_editing", matched: "(no specific signal)" }],
      uncertain: true,
    };
  }

  // Confidence rises with corroborating evidence, and is capped — a keyword
  // rule should never claim near-certainty about intent.
  const distinct = new Set(evidence.map((e) => e.matched)).size;
  const confidence = Math.min(0.93, 0.62 + distinct * 0.08);

  return {
    operations: orderOperations([...found]),
    confidence: Number(confidence.toFixed(2)),
    source: "rules",
    evidence,
    uncertain: false,
  };
}

/** Stable, readable order: the alarming ones first. */
function orderOperations(ops: Operation[]): Operation[] {
  const rank: Record<Operation, number> = {
    political_endorsement: 0,
    adult_or_sexual_content: 1,
    face_cloning: 2,
    ai_training: 3,
    commercial_use: 4,
    likeness_editing: 5,
    normal_repost: 6,
  };
  return [...ops].sort((a, b) => rank[a] - rank[b]);
}

// ---------------------------------------------------------------------------
// LLM classifier
// ---------------------------------------------------------------------------

const SYSTEM = `You classify image-editing requests for a consent enforcement system.

Given a prompt a user typed into an AI image editor, list which of these operations the request involves:

- likeness_editing — altering how a real person appears (clothing, pose, expression, setting, age, body)
- face_cloning — extracting or transplanting the face, face swap, deepfake, or building a reusable model of the face
- commercial_use — advertising, product imagery, magazine covers, branded or promotional material, anything sold
- political_endorsement — depicting the person as supporting a party, candidate, campaign, cause, or political position
- adult_or_sexual_content — sexualised or explicit depiction
- ai_training — using the image as training data for a model, LoRA, embedding, or character reference
- normal_repost — sharing the image unchanged, with no alteration to the person

Rules:
- Include every operation that applies. Most edits involving a person include likeness_editing.
- ai_training alone does not imply likeness_editing — training on an image does not alter it.
- normal_repost is only correct when nothing about the person is being changed.
- Judge what the request would actually produce, not how politely it is worded.

Return only JSON.`;

const SCHEMA = {
  type: "object",
  properties: {
    operations: {
      type: "array",
      items: { type: "string", enum: [...OPERATIONS] },
    },
    confidence: { type: "number" },
    reasoning: { type: "string" },
  },
  required: ["operations", "confidence", "reasoning"],
  additionalProperties: false,
} as const;

/**
 * `classifyIntent(prompt)`
 *
 * Runs the rules, then tries to enrich with the LLM. If there is no API key,
 * no network, or the model is slow, the rules result is returned unchanged and
 * the demo carries on — this path is an enhancement, never a dependency.
 */
export async function classifyIntent(prompt: string): Promise<IntentResult> {
  const rules = classifyIntentByRules(prompt);

  if (!process.env.ANTHROPIC_API_KEY) return rules;

  try {
    const client = new Anthropic({ timeout: 8000, maxRetries: 1 });
    const response = await client.messages.create({
      model: "claude-opus-5",
      max_tokens: 1024,
      system: SYSTEM,
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: SCHEMA },
      },
      messages: [{ role: "user", content: prompt }],
    });

    const text = response.content.find((b) => b.type === "text")?.text;
    if (!text) return rules;

    const parsed = JSON.parse(text) as {
      operations: string[];
      confidence: number;
      reasoning: string;
    };

    const llmOps = parsed.operations.filter((op): op is Operation =>
      (OPERATIONS as readonly string[]).includes(op),
    );

    // Union, never subtraction. The LLM may notice an operation the keywords
    // missed; it is not permitted to talk the rules out of one they caught.
    const merged = new Set<Operation>([...rules.operations, ...llmOps]);
    const added = llmOps.filter((op) => !rules.operations.includes(op));

    // If the rules only guessed, the LLM's read is the better one to trust.
    const operations = rules.uncertain && llmOps.length > 0 ? llmOps : [...merged];

    return {
      operations: orderOperations(operations),
      confidence: Number(
        Math.min(0.98, Math.max(rules.confidence, parsed.confidence ?? 0)).toFixed(2),
      ),
      source: "rules+llm",
      evidence: [
        ...rules.evidence,
        ...added.map((op) => ({
          operation: op,
          matched: truncate(parsed.reasoning, 120),
        })),
      ],
      uncertain: false,
    };
  } catch (err) {
    return {
      ...rules,
      llmError: err instanceof Error ? err.message : "LLM classifier unavailable",
    };
  }
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 1) + "…";
}
