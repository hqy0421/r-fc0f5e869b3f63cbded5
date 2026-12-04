import { effectiveStarters, requireRule } from "../tournament/model.ts";
import { label } from "../evidence/timing.ts";
import type { Observation, Penalty, State, Stage, Row } from "../tournament/model.ts";

export const penaltyRules = { "track-limit": 4_000, "unsafe-release": 9_000 } as const;

export function recordPenalty(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  requireRule(stage.state === "running", "Penalties can only be recorded for a running stage");
  const entrant = label(input.entrant, "Entrant");
  requireRule(stage.starters.includes(entrant), "Entrant did not start this stage");
  const code = input.code;
  requireRule(code === "track-limit" || code === "unsafe-release", "Unknown penalty code");
  const item: Penalty = {
    id: `P${state.version + 1}`, stage: stage.rule.id, entrant, code, ms: penaltyRules[code], official: actor,
  };
  state.penalties.push(item);
  return item;
}

export function effectiveBasis(state: State, stage: Stage) {
  const laps = new Map<string, Observation>();
  const replacements = new Map(state.observations.filter((item) => item.stage === stage.rule.id).map((item) => [item.id, item]));
  const penalties = new Map<string, Penalty>(state.penalties.filter((item) => item.stage === stage.rule.id)
    .map((item) => [item.id, { ...item }]));

  for (const item of replacements.values()) {
    if (item.verifier && item.role === "primary") laps.set(`${item.entrant}/${item.lap}`, item);
  }

  const accepted = state.appeals.filter((item) => item.stage === stage.rule.id && item.decision?.outcome === "accepted");
  accepted.sort((left, right) => left.decision!.version - right.decision!.version);
  for (const item of accepted) {
    const claim = item.claim;
    if (claim.kind === "lap") {
      const replacement = replacements.get(claim.replacement)!;
      laps.set(`${replacement.entrant}/${replacement.lap}`, replacement);
    } else {
      penalties.get(claim.penalty)!.ms = claim.requestedMs;
    }
  }
  return { laps, penalties };
}

export function project(state: State, stage: Stage, trial?: { entrant: string; code: keyof typeof penaltyRules }) {
  const { laps, penalties } = effectiveBasis(state, stage);
  const rows = effectiveStarters(state, stage).map((entrant): Row => {
    const observations = [];
    const missing = [];
    const crossingUses: Row["crossings"] = [];
    for (let lap = 1; lap <= stage.rule.laps; lap++) {
      const item = laps.get(`${entrant}/${lap}`);
      if (item) observations.push(item);
      else missing.push(lap);
      for (const attribution of state.attributions) {
        if (attribution.status === "effective" && attribution.stage === stage.rule.id
          && attribution.entrant === entrant && attribution.lap === lap) {
          crossingUses.push({ lap, crossing: attribution.crossingId, attribution: attribution.id });
        }
      }
    }
    const entries = [...penalties.values()].filter((item) => item.entrant === entrant)
      .map(({ id, ms }) => ({ id, ms }));
    if (trial?.entrant === entrant) entries.push({ id: "trial", ms: penaltyRules[trial.code] });
    const rawMs = observations.reduce((sum, item) => sum + item.ms, 0);
    const penaltyMs = entries.reduce((sum, item) => sum + item.ms, 0);
    return { entrant, rank: null, rawMs, penaltyMs, totalMs: rawMs + penaltyMs,
      bestMs: observations.length ? Math.min(...observations.map((item) => item.ms)) : null,
      evidence: observations.map((item) => item.id), penalties: entries, missing, crossings: crossingUses };
  });
  rows.sort((a, b) => Number(Boolean(a.missing.length)) - Number(Boolean(b.missing.length))
    || a.totalMs - b.totalMs || (a.bestMs ?? Infinity) - (b.bestMs ?? Infinity)
    || a.entrant.localeCompare(b.entrant, "en"));
  rows.forEach((item, index) => { if (!item.missing.length) item.rank = index + 1; });
  return { rows, advance: rows.filter((row) => row.rank !== null).slice(0, stage.rule.advance).map((row) => row.entrant) };
}

