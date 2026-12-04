import { requireRule } from "../tournament/model.ts";
import type { Observation, State, Stage } from "../tournament/model.ts";

export function label(value: unknown, name: string, limit = 90): string {
  requireRule(typeof value === "string" && value.trim().length > 0 && value.trim().length <= limit, `${name} is required (max ${limit})`);
  return value.trim();
}

export function integer(value: unknown, name: string, min: number, max: number): number {
  requireRule(typeof value === "number" && Number.isInteger(value) && value >= min && value <= max, `${name} must be an integer between ${min} and ${max}`);
  return value;
}

export function observationFor(state: State, id: string) {
  const item = state.observations.find((row) => row.id === id);
  requireRule(item, "Unknown observation", 404);
  return item;
}

export function recordObservation(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  requireRule(stage.state !== "scheduled", "Stage has not started");
  const entrant = label(input.entrant, "Entrant");
  requireRule(stage.starters.includes(entrant), "Entrant did not start this stage");
  const lap = integer(input.lap, "Lap", 1, stage.rule.laps);
  const role = input.role;
  requireRule(role === "primary" || role === "supplement", "Choose an observation role");
  requireRule(stage.state !== "completed" || role === "supplement", "Completed stages only accept supplemental evidence");
  const samePrimary = state.observations.some((item) =>
    item.stage === stage.rule.id && item.entrant === entrant && item.lap === lap && item.role === "primary");
  requireRule(role !== "primary" || !samePrimary, "This lap already has primary evidence");
  const item: Observation = {
    id: `E${state.version + 1}`,
    stage: stage.rule.id,
    entrant,
    lap,
    ms: integer(input.ms, "Milliseconds", 1, 9_000_000),
    source: label(input.source, "Source"),
    recorder: actor,
    role,
  };
  state.observations.push(item);
  return item;
}

export function verifyObservation(state: State, stage: Stage, id: string, actor: string) {
  const item = observationFor(state, id);
  requireRule(item.stage === stage.rule.id, "Observation belongs to another stage");
  requireRule(actor.toLowerCase() !== item.recorder.toLowerCase(), "An independent verifier is required");
  requireRule(!item.verifier, "Observation has already been verified");
  item.verifier = actor;
  return item;
}

