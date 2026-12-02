/** The Admin assistant and "Confirm it's you": the API contract shared by server and client. */
export const ASSISTANT_MAX_COMMAND = 1000;
export const ASSISTANT_MAX_STEPS = 20;
/** Earlier commands (and the assistant's replies) sent back with a follow-up. */
export const ASSISTANT_MAX_HISTORY = 6;
export const ASSISTANT_PLAN_MINUTES = 10;
export const STEP_UP_MINUTES = 15;

export interface StepUpStatus {
  /** Milliseconds this session stays confirmed, or null when it is not. */
  elevatedForMs: number | null;
  /** Milliseconds until another try is allowed, after too many wrong passwords. */
  lockedForMs: number | null;
}

export interface AssistantStatus extends StepUpStatus {
  /** The server has an AI service set up. Without it the page and its links are not shown. */
  available: boolean;
  maxCommandChars: number;
  perHour: number;
  remainingThisHour: number;
}

export type AssistantAction =
  | 'create_org' | 'rename_org' | 'archive_org' | 'create_account' | 'change_views' | 'assign_coach'
  | 'reset_password' | 'create_invite_link' | 'pause_invite_link';

export interface PlanStep {
  n: number;
  action: AssistantAction;
  /** One plain sentence describing the change. */
  summary: string;
  /** Needs its own tick before Run: removing a view, resetting a password, archiving an org, anything about Director or Admin. */
  sensitive: boolean;
  sensitiveReason?: string;
}

export interface AssistantPlan {
  id: string;
  steps: PlanStep[];
  /** The message to send, with placeholders ({{password:1}}, {{login_url}}, {{invite_link:1}}) filled in only after Run. */
  messageTemplate: string | null;
  expiresInMs: number;
}

export interface AssistantHistoryTurn { command: string; modelText: string }
export interface AssistantCommandInput { command: string; history?: AssistantHistoryTurn[] }

export interface AssistantReply {
  reply: string;
  /** What to send back as history with the next command (the model's own words; never a secret). */
  modelText: string;
  plan: AssistantPlan | null;
  lookups: string[];
  remainingThisHour: number;
}

export interface RunStepResult { n: number; summary: string; status: 'done' | 'failed' | 'undone' | 'not_run'; detail: string }
export interface RunSecret { label: string; value: string }
export interface AssistantRunResult {
  outcome: 'done' | 'failed';
  steps: RunStepResult[];
  /** The message with the real password(s) and link: returned this once, never stored. */
  message: string | null;
  /** Each generated password or link. Returned this once, never stored. */
  secrets: RunSecret[];
  error: string | null;
}

export interface AuditStep { n: number; action: AssistantAction; args: Record<string, unknown>; result: string }
export interface AuditEntry { id: number; at: string; who: string; command: string; outcome: 'done' | 'failed'; steps: AuditStep[] }
