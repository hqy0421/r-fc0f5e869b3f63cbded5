import { integer, label } from "../evidence/timing.ts";
import { requireRule, stageFor, effectiveStarters } from "../tournament/model.ts";
import type { State } from "../tournament/model.ts";
import { penaltyRules, project } from "../scoring/race.ts";

type Trial = { name: string; entrant: string; code: keyof typeof penaltyRules };
export type ScenarioRequest = { stage: string; trials: unknown[] };

function parseTrial(value: unknown, index: number, eligible: readonly string[]): Trial {
  requireRule(value && typeof value === "object" && !Array.isArray(value), `Trial ${index + 1} must be an object`);
  const input = value as Record<string, unknown>;
  requireRule(Object.keys(input).every((key) => ["name", "entrant", "code"].includes(key)), "Unknown trial field");
  const name = label(input.name, "Scenario name");
  const entrant = label(input.entrant, "Entrant");
  requireRule(eligible.includes(entrant), `Driver ${entrant} is not on this stage grid`);
  const code = input.code;
  requireRule(code === "track-limit" || code === "unsafe-release", "Unknown penalty code");
  return { name, entrant, code };
}

export function evaluateScenarios(state: State, input: Record<string, unknown>) {
  requireRule(Object.keys(input).every((key) => key === "stage" || key === "trials"), "Unknown scenario field");
  const stageId = label(input.stage, "Stage");
  const stage = stageFor(state, stageId);
  const starters = effectiveStarters(state, stage);
  requireRule(Array.isArray(input.trials), "Provide a list of trial penalties");
  integer(input.trials.length, "Trial count", 1, 30);
  const trials = input.trials.map((item, i) => parseTrial(item, i, starters));
  requireRule(new Set(trials.map((item) => item.name.toLowerCase())).size === trials.length,
    "Each scenario needs a distinct name");
  const baseline = project(state, stage);
  const official = stage.history.at(-1);
  const before = new Map(baseline.rows.map((row) => [row.entrant, row]));
  const scenarios = trials.map((trial) => {
    const after = project(state, stage, trial);
    const changes = after.rows.flatMap((row) => {
      const original = before.get(row.entrant)!;
      if (original.rank === row.rank && original.totalMs === row.totalMs) return [];
      return [{
        entrant: row.entrant, before: original.rank, after: row.rank, deltaMs: row.totalMs - original.totalMs,
      }];
    });
    const lost = baseline.advance.filter((entrant) => !after.advance.includes(entrant));
    const gained = after.advance.filter((entrant) => !baseline.advance.includes(entrant));
    return { ...trial, penaltyMs: penaltyRules[trial.code], changes, gained, lost, qualifiers: after.advance };
  });
  return {
    version: state.version, stage: stageId, sourceEdition: official?.number, official: official?.advance ?? [],
    live: baseline.advance, incomplete: baseline.rows.filter((row) => row.missing.length).length, scenarios,
  };
}
