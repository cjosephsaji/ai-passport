/** Shapes the browser receives. Kept in one place so pages agree on them. */

import type { Decision, Evaluation, Operation, Policy } from "./policy";

export interface PublicPassport {
  passport_id: string;
  subject_ref: string;
  policy_version: number;
  policy: Policy;
  created_at: string;
  signature_valid: boolean;
  revoked: boolean;
  withheld: string[];
}

export interface DecodeDetail {
  detected: boolean;
  passport_id: string | null;
  confidence: number;
  detail: {
    blocksAnalyzed: number;
    tilePhase: { row: number; col: number } | null;
    pixelOffset: { x: number; y: number } | null;
    crcOk: boolean;
    magicOk: boolean;
    version: number | null;
    recoveredFromShift: boolean;
    recoveredFromScale: number;
    recoveredFromRotation: number;
    recoveredFromMirror: boolean;
    reason?: string;
  };
}

export interface IntentPayload {
  operations: Operation[];
  confidence: number;
  source: "rules" | "rules+llm";
  evidence: Array<{ operation: Operation; matched: string }>;
  uncertain: boolean;
  llmError?: string;
}

export interface EvaluateResponse {
  protected: boolean;
  known?: boolean;
  decision: Decision;
  passport: PublicPassport | null;
  decode: DecodeDetail;
  intent: IntentPayload;
  evaluation: Evaluation | null;
  permit?: {
    permit_id: string;
    status: string;
    expires_at: string;
    allowed_operations: Operation[];
    signature_valid: boolean;
  } | null;
  scan_ms: number;
  message?: string;
}

export interface PermissionRequest {
  id: string;
  passport_id: string;
  requester_id: string;
  requester_label: string;
  prompt: string;
  operations: Operation[];
  duration_seconds: number;
  status: "pending" | "approved" | "denied";
  created_at: string;
  decided_at: string | null;
  permit_id: string | null;
  deny_reason: string | null;
}

export interface PermitView {
  permit_id: string;
  passport_id: string;
  requester_id: string;
  allowed_operations: string[];
  context: Record<string, boolean>;
  issued_at: string;
  expires_at: string;
  status: string;
  signature: string;
  signature_valid: boolean;
}

export interface ReceiptView {
  id: string;
  passport_id: string;
  kind: string;
  decision: string | null;
  summary: string;
  actor: string;
  detail: Record<string, unknown> | null;
  created_at: string;
}

export interface OwnedPassport {
  passport_id: string;
  entity_id: string;
  subject_label: string;
  policy: Policy;
  policy_version: number;
  created_at: string;
  signature: string;
  signature_valid: boolean;
  bbox: { x: number; y: number; width: number; height: number } | null;
  asset: {
    id: string;
    width: number;
    height: number;
    psnr: number;
    redundancy: number;
    filename: string;
    preview_url: string;
    download_url: string;
  } | null;
  permits: Array<{
    permit_id: string;
    requester_id: string;
    allowed_operations: Operation[];
    issued_at: string;
    expires_at: string;
    status: string;
    signature_valid: boolean;
  }>;
}
