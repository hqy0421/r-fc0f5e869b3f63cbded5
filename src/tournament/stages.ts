import { effectiveStarters, requireRule, stageFor } from "./model.ts";
import { label } from "../evidence/timing.ts";
import { project } from "../scoring/race.ts";
import type { Publication, State, Stage } from "./model.ts";

function current(stage: Stage) {
  return stage.history.at(-1) ?? null;
}

export function startStage(state: State, stage: Stage) {
  requireRule(stage.state === "scheduled", "Stage has already started");
  requireRule(stage.rule.sources.every((id) => current(stageFor(state, id))), "Publish every source stage before starting");
  const entrants = effectiveStarters(state, stage);
  requireRule(entrants.length, "No eligible starters");
  stage.starters = entrants.slice();
  stage.startBasis = stage.rule.sources.map((id) => ({ stage: id, publication: current(stageFor(state, id))!.number }));
  stage.state = "running";
  return stage.starters;
}

export function publishStage(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  requireRule(stage.state !== "scheduled", "Stage has not started");
  const reason = label(input.reason, "Publication reason", 500);
  const { rows, advance } = project(state, stage);
  requireRule(rows.length && rows.every((row) => !row.missing.length), "Every starter needs verified readings for all laps");
  requireRule(JSON.stringify(rows) !== JSON.stringify(current(stage)?.rows), "No score change to publish");
  const publication: Publication = {
    number: stage.history.length + 1, version: state.version + 1, rows, advance,
    starters: stage.starters.slice(), by: actor, reason,
  };
  stage.history.push(publication);
  stage.state = "completed";
  return publication;
}

export function stageView(state: State, stage: Stage) {
  const expected = stage.rule.sources.length
    ? [...new Set(stage.rule.sources.flatMap((id) => current(stageFor(state, id))?.advance ?? []))]
    : stage.rule.entrants;
  const starters = effectiveStarters(state, stage);
  const missing = expected.filter((id) => !starters.includes(id));
  const extra = starters.filter((id) => !expected.includes(id));
  return {
    ...stage, expected, starters, official: current(stage), live: project(state, stage),
    discrepancy: missing.length || extra.length ? { missing, extra } : null,
    ready: stage.state === "scheduled" && expected.length > 0
      && stage.rule.sources.every((id) => current(stageFor(state, id))),
    observations: state.observations.filter((item) => item.stage === stage.rule.id),
    penalties: state.penalties.filter((item) => item.stage === stage.rule.id),
    appeals: state.appeals.filter((item) => item.stage === stage.rule.id),
  };
}

export function overview(state: State) {
  return { version: state.version, entrants: state.entrants, stages: state.stages.map((stage) => stageView(state, stage)) };
}

