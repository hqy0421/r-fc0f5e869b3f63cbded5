import type { Briefing } from "./briefings.ts";

export type StageId = string;
export type EntrantId = string;

export interface StageRule {
  id: StageId;
  name: string;
  laps: number;
  advance: number;
  sources: StageId[];
  entrants: EntrantId[];
}

export interface Observation {
  id: string;
  stage: StageId;
  entrant: EntrantId;
  lap: number;
  ms: number;
  source: string;
  recorder: string;
  verifier?: string;
  role: "primary" | "supplement";
}

export interface Penalty {
  id: string;
  stage: StageId;
  entrant: EntrantId;
  code: "track-limit" | "unsafe-release";
  ms: number;
  official: string;
}

export type Claim =
  | { kind: "lap"; original: string; replacement: string }
  | { kind: "penalty"; penalty: string; evidence: string; requestedMs: number };

export interface Appeal {
  id: string;
  stage: StageId;
  entrant: EntrantId;
  filedBy: string;
  reason: string;
  claim: Claim;
  decision?: { outcome: "accepted" | "denied"; by: string; reason: string; version: number };
}

export interface RowCrossingUse {
  lap: number;
  crossing: string;
  attribution: string;
}

export interface Row {
  entrant: EntrantId;
  rank: number | null;
  rawMs: number;
  penaltyMs: number;
  totalMs: number;
  bestMs: number | null;
  evidence: string[];
  penalties: { id: string; ms: number }[];
  missing: number[];
  crossings: RowCrossingUse[];
}

/** One distinguishable line crossing inside a submitted video clip. */
export interface CrossingMark {
  id: string;
  /** 1-based occurrence order within the clip. */
  seq: number;
  /** Offset inside the clip (ms) that separates this crossing from the others. */
  atMs: number;
  /** Entrant identified on screen when the clip was submitted, if any. */
  entrant?: EntrantId;
  /** Timing value read at the crossing (ms), used to cross-check the sheet. */
  timeMs?: number;
  note?: string;
}

/** A repeated review of the same clip by another post/operator. */
export interface VideoCheck {
  by: string;
  version: number;
  note?: string;
  result?: string;
}

/** A video recording segment submitted as part of a batch. */
export interface VideoClip {
  id: string;
  label: string;
  source: string;
  /** Stage desk context the batch was submitted under. */
  stage: StageId;
  submittedBy: string;
  batch: string;
  version: number;
  crossings: CrossingMark[];
  checks: VideoCheck[];
}

export interface AttributionTarget {
  stage: StageId;
  entrant: EntrantId;
  lap: number;
  /** Optional timing reading the crossing is used to check. */
  observationId?: string;
}

/**
 * A declaration that a particular crossing belongs to one lap use.
 * A crossing may have several declarations, but at most one is effective:
 * the first one becomes effective and later conflicting declarations are blocked.
 */
export type AttributionStatus = "effective" | "blocked";

export interface AttributionRevision {
  version: number;
  by: string;
  reason: string;
  from: AttributionTarget;
  to: AttributionTarget;
}

export interface CrossingAttribution extends AttributionTarget {
  id: string;
  crossingId: string;
  declaredBy: string;
  reason: string;
  status: AttributionStatus;
  /** Version of the latest correction (or creation). */
  version: number;
  createdAtVersion: number;
  revisions: AttributionRevision[];
}

export interface Publication {
  number: number;
  version: number;
  rows: Row[];
  advance: EntrantId[];
  starters: EntrantId[];
  by: string;
  reason: string;
}

export interface Stage {
  rule: StageRule;
  state: "scheduled" | "running" | "completed";
  starters: EntrantId[];
  startBasis: { stage: StageId; publication: number }[];
  history: Publication[];
}

export interface State {
  schema: 1;
  briefings?: Briefing[];
  version: number;
  entrants: Record<EntrantId, string>;
  stages: Stage[];
  observations: Observation[];
  penalties: Penalty[];
  appeals: Appeal[];
  videoClips: VideoClip[];
  attributions: CrossingAttribution[];
  journal: { version: number; stage: StageId; kind: string; actor: string }[];
}

export class RuleError extends Error {
  status: number;

  constructor(message: string, status = 422) {
    super(message);
    this.status = status;
  }
}

export function requireRule(condition: unknown, message: string, status = 422): asserts condition {
  if (!condition) throw new RuleError(message, status);
}

export function stageFor(state: State, id: string): Stage {
  const stage = state.stages.find((item) => item.rule.id === id);
  requireRule(stage, "Unknown stage", 404);
  return stage;
}

export function effectiveStarters(state: State, stage: Stage): string[] {
  if (stage.state !== "scheduled") return stage.starters;
  if (!stage.rule.sources.length) return stage.rule.entrants;
  return [...new Set(stage.rule.sources.flatMap((id) => stageFor(state, id).history.at(-1)?.advance ?? []))];
}

