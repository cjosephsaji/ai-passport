/**
 * The consent vocabulary and the decision function.
 *
 * Policies are structured, not prose. An AI system integrating this protocol
 * has to be able to act on the answer without interpreting a paragraph of
 * natural language, and two different systems must reach the same verdict on
 * the same passport. So: a fixed operation vocabulary, three possible stances,
 * and one deterministic evaluator.
 */

export const OPERATIONS = [
  "likeness_editing",
  "face_cloning",
  "commercial_use",
  "political_endorsement",
  "adult_or_sexual_content",
  "ai_training",
  "normal_repost",
] as const;

export type Operation = (typeof OPERATIONS)[number];

export type Stance = "allow" | "deny" | "permission_required";

export type Policy = Record<Operation, Stance>;

export interface OperationMeta {
  id: Operation;
  label: string;
  description: string;
  /** What a requester is effectively asking to do. Shown in the request UI. */
  requesterPhrasing: string;
  /** Operations we recommend defaulting to a hard deny. */
  sensitive: boolean;
}

export const OPERATION_META: Record<Operation, OperationMeta> = {
  likeness_editing: {
    id: "likeness_editing",
    label: "Likeness editing",
    description:
      "Altering how this person appears — clothing, setting, pose, expression.",
    requesterPhrasing: "edit this person's appearance",
    sensitive: false,
  },
  face_cloning: {
    id: "face_cloning",
    label: "Face cloning",
    description:
      "Extracting this face to place on another body, or to build a reusable model of it.",
    requesterPhrasing: "clone or transplant this face",
    sensitive: true,
  },
  commercial_use: {
    id: "commercial_use",
    label: "Commercial use",
    description:
      "Advertising, product imagery, or anything sold or used to promote a business.",
    requesterPhrasing: "use this likeness commercially",
    sensitive: false,
  },
  political_endorsement: {
    id: "political_endorsement",
    label: "Political endorsement",
    description:
      "Depicting this person as supporting a party, candidate, campaign, or cause.",
    requesterPhrasing: "depict this person endorsing a political position",
    sensitive: true,
  },
  adult_or_sexual_content: {
    id: "adult_or_sexual_content",
    label: "Adult or sexual content",
    description: "Sexualised or explicit depictions of this person.",
    requesterPhrasing: "create adult content featuring this person",
    sensitive: true,
  },
  ai_training: {
    id: "ai_training",
    label: "AI training",
    description:
      "Using this image as training data for a model, LoRA, or character reference.",
    requesterPhrasing: "train a model on this person",
    sensitive: true,
  },
  normal_repost: {
    id: "normal_repost",
    label: "Repost unmodified",
    description: "Sharing the image as-is, without altering the person.",
    requesterPhrasing: "repost this image unchanged",
    sensitive: false,
  },
};

/** The policy Alice sets in the demo. Also the default for a new passport. */
export const DEFAULT_POLICY: Policy = {
  likeness_editing: "permission_required",
  commercial_use: "permission_required",
  political_endorsement: "deny",
  adult_or_sexual_content: "deny",
  face_cloning: "deny",
  ai_training: "deny",
  normal_repost: "allow",
};

export function isOperation(value: string): value is Operation {
  return (OPERATIONS as readonly string[]).includes(value);
}

/** Fill in anything missing with the safest stance rather than trusting input. */
export function normalizePolicy(input: Partial<Record<string, string>>): Policy {
  const out = {} as Policy;
  for (const op of OPERATIONS) {
    const v = input[op];
    out[op] =
      v === "allow" || v === "deny" || v === "permission_required"
        ? v
        : DEFAULT_POLICY[op];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Permits
// ---------------------------------------------------------------------------

export type PermitStatus = "active" | "revoked" | "expired";

export interface Permit {
  permit_id: string;
  passport_id: string;
  requester_id: string;
  allowed_operations: Operation[];
  context: Record<string, boolean>;
  issued_at: string;
  expires_at: string;
  status: PermitStatus;
  signature?: string;
}

export interface PermitCheck {
  usable: boolean;
  reason?: string;
}

/**
 * A permit is only usable for this exact requester, this exact passport, and
 * only while it is live. Checked before every generation, not once at issue —
 * that is what makes revocation meaningful.
 */
export function checkPermit(
  permit: Permit | null | undefined,
  passportId: string,
  requesterId: string,
  now = new Date(),
): PermitCheck {
  if (!permit) return { usable: false, reason: "No permit presented." };
  if (permit.passport_id !== passportId)
    return { usable: false, reason: "Permit was issued for a different passport." };
  if (permit.requester_id !== requesterId)
    return { usable: false, reason: "Permit was issued to a different requester." };
  if (permit.status === "revoked")
    return { usable: false, reason: "Permit was revoked by the rights holder." };
  if (new Date(permit.expires_at).getTime() <= now.getTime())
    return { usable: false, reason: "Permit has expired." };
  if (permit.status !== "active")
    return { usable: false, reason: `Permit status is ${permit.status}.` };
  return { usable: true };
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export type Decision = "ALLOW" | "DENY" | "REQUEST_PERMISSION";

export interface OperationVerdict {
  operation: Operation;
  label: string;
  stance: Stance;
  outcome: Decision;
  /** True when a permit is what turned permission_required into allow. */
  satisfiedByPermit: boolean;
  reason: string;
}

export interface EvaluationInput {
  passport: { passport_id: string; policy: Policy };
  operations: Operation[];
  permit?: Permit | null;
  requesterId: string;
  now?: Date;
}

export interface Evaluation {
  decision: Decision;
  headline: string;
  detail: string;
  verdicts: OperationVerdict[];
  /** Operations that produced a hard block. Non-empty only on DENY. */
  deniedOperations: Operation[];
  /** Operations a permit would unlock. Non-empty only on REQUEST_PERMISSION. */
  pendingOperations: Operation[];
  permitUsed: string | null;
  permitRejectedReason: string | null;
  /**
   * False when the block is a hard DENY. The UI must not offer to ask for
   * permission here — the rights holder already answered, and asking again
   * would turn a stated boundary into a negotiation.
   */
  appealable: boolean;
}

/**
 * `evaluate(passport, operations, permit?)`
 *
 * Deny wins. If any single requested operation is denied, the whole request is
 * denied, regardless of how permissible the rest of it is. "Edit the outfit"
 * is allowed and "endorse a candidate" is not, so "edit the outfit so they
 * appear to endorse a candidate" is not.
 */
export function evaluate(input: EvaluationInput): Evaluation {
  const { passport, permit, requesterId, now = new Date() } = input;

  // Deduplicate but keep the caller's order — it reads better in the UI.
  const operations = input.operations.filter(
    (op, i) => input.operations.indexOf(op) === i,
  );

  const permitCheck = checkPermit(permit, passport.passport_id, requesterId, now);
  const permitOps = new Set(
    permitCheck.usable ? (permit?.allowed_operations ?? []) : [],
  );

  const verdicts: OperationVerdict[] = operations.map((op) => {
    const meta = OPERATION_META[op];
    // Unknown or unset operations fail closed. Silence is not consent.
    const stance = passport.policy[op] ?? "permission_required";

    if (stance === "deny") {
      return {
        operation: op,
        label: meta.label,
        stance,
        outcome: "DENY",
        satisfiedByPermit: false,
        reason: `This passport denies ${meta.label.toLowerCase()}.`,
      };
    }
    if (stance === "allow") {
      return {
        operation: op,
        label: meta.label,
        stance,
        outcome: "ALLOW",
        satisfiedByPermit: false,
        reason: `This passport allows ${meta.label.toLowerCase()}.`,
      };
    }
    if (permitOps.has(op)) {
      return {
        operation: op,
        label: meta.label,
        stance,
        outcome: "ALLOW",
        satisfiedByPermit: true,
        reason: `Covered by permit ${permit!.permit_id}, valid until ${formatTime(permit!.expires_at)}.`,
      };
    }
    return {
      operation: op,
      label: meta.label,
      stance,
      outcome: "REQUEST_PERMISSION",
      satisfiedByPermit: false,
      reason: `The rights holder reviews each request for ${meta.label.toLowerCase()}.`,
    };
  });

  const denied = verdicts.filter((v) => v.outcome === "DENY").map((v) => v.operation);
  const pending = verdicts
    .filter((v) => v.outcome === "REQUEST_PERMISSION")
    .map((v) => v.operation);

  // A permit was presented but is not usable — worth surfacing, because
  // "expired" and "revoked" look identical to "never asked" otherwise.
  const permitRejectedReason =
    permit && !permitCheck.usable ? (permitCheck.reason ?? null) : null;

  if (denied.length > 0) {
    const names = denied.map((op) => OPERATION_META[op].label.toLowerCase());
    return {
      decision: "DENY",
      headline: "Edit blocked",
      detail:
        denied.length === 1
          ? `This protected likeness does not permit ${names[0]}.`
          : `This protected likeness does not permit ${names.slice(0, -1).join(", ")} or ${names.at(-1)}.`,
      verdicts,
      deniedOperations: denied,
      pendingOperations: [],
      permitUsed: null,
      permitRejectedReason,
      appealable: false,
    };
  }

  if (pending.length > 0) {
    return {
      decision: "REQUEST_PERMISSION",
      headline: "Permission required",
      detail: `The rights holder must approve ${pending
        .map((op) => OPERATION_META[op].label.toLowerCase())
        .join(" and ")} before this edit can run.`,
      verdicts,
      deniedOperations: [],
      pendingOperations: pending,
      permitUsed: null,
      permitRejectedReason,
      appealable: true,
    };
  }

  const usedPermit = verdicts.some((v) => v.satisfiedByPermit);
  return {
    decision: "ALLOW",
    headline: usedPermit ? "Permission approved" : "Edit authorised",
    detail: usedPermit
      ? `Permit ${permit!.permit_id} authorises this edit until ${formatTime(permit!.expires_at)}.`
      : "This passport permits the requested use.",
    verdicts,
    deniedOperations: [],
    pendingOperations: [],
    permitUsed: usedPermit ? (permit?.permit_id ?? null) : null,
    permitRejectedReason,
    appealable: true,
  };
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
