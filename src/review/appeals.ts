import { requireRule } from "../tournament/model.ts";
import { integer, label, observationFor } from "../evidence/timing.ts";
import { effectiveBasis } from "../scoring/race.ts";
import type { Appeal, Claim, State, Stage } from "../tournament/model.ts";

function checkBasis(state: State, stage: Stage, entrant: string, claim: Claim) {
  const basis = effectiveBasis(state, stage);
  if (claim.kind === "lap") {
    const original = observationFor(state, claim.original);
    const replacement = observationFor(state, claim.replacement);
    requireRule(original.stage === stage.rule.id && original.entrant === entrant
      && basis.laps.get(`${entrant}/${original.lap}`)?.id === original.id, "Original evidence is not the effective lap reading");
    requireRule(replacement.id !== original.id && replacement.stage === original.stage && replacement.entrant === entrant
      && replacement.lap === original.lap && replacement.verifier && replacement.role === "supplement", "Replacement must be verified supplemental evidence for the same lap");
  } else {
    const penalty = basis.penalties.get(claim.penalty);
    const evidence = observationFor(state, claim.evidence);
    requireRule(penalty?.entrant === entrant && claim.requestedMs < penalty.ms, "Requested penalty must reduce the current penalty for this entrant");
    requireRule(evidence.stage === stage.rule.id && evidence.entrant === entrant && evidence.verifier
      && evidence.role === "supplement", "Penalty review needs verified supplemental evidence for the same entrant");
  }
}

export function fileAppeal(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  const entrant = label(input.entrant, "Entrant");
  const reason = label(input.reason, "Reason", 500);
  requireRule(stage.state !== "scheduled" && stage.starters.includes(entrant), "Appeals require a recorded starter");
  let claim: Claim;
  if (input.claim === "lap") {
    claim = { kind: "lap", original: label(input.original, "Original evidence"), replacement: label(input.replacement, "Replacement evidence") };
  } else {
    requireRule(input.claim === "penalty", "Unknown appeal type");
    claim = { kind: "penalty", penalty: label(input.original, "Penalty"),
      evidence: label(input.replacement, "Supplemental evidence"),
      requestedMs: integer(input.requestedMs, "Requested penalty", 0, 9_000) };
  }
  checkBasis(state, stage, entrant, claim);
  const appeal: Appeal = { id: `A${state.version + 1}`, stage: stage.rule.id, entrant, filedBy: actor, reason, claim };
  state.appeals.push(appeal);
  return appeal;
}

export function decideAppeal(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  const id = label(input.id, "Appeal");
  const appeal = state.appeals.find((item) => item.id === id && item.stage === stage.rule.id);
  requireRule(appeal, "Unknown appeal", 404);
  requireRule(!appeal.decision, "Appeal already decided");
  requireRule(appeal.filedBy.toLowerCase() !== actor.toLowerCase(), "An independent adjudicator is required");
  const outcome = input.outcome;
  requireRule(outcome === "accepted" || outcome === "denied", "Unknown decision outcome");
  const reason = label(input.reason, "Decision reason", 500);
  if (outcome === "accepted") checkBasis(state, stage, appeal.entrant, appeal.claim);
  appeal.decision = { outcome, by: actor, reason, version: state.version + 1 };
  return appeal;
}

