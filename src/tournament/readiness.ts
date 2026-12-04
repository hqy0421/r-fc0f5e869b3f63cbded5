import type { Stage, State } from "./model.ts";
import { stageFor } from "./model.ts";
import { stageCoverage } from "../evidence/coverage.ts";
import { docket } from "../review/docket.ts";
import { qualifyingReport } from "./qualifying.ts";
import { project } from "../scoring/race.ts";

type Condition = {
  kind: string;
  state: "ready" | "waiting" | "review";
  message: string;
  ids: string[];
};

function startReadiness(state: State, stage: Stage): Condition[] {
  const route = qualifyingReport(state, stage.rule.id);
  const unpublished = route.sources.filter((item) => item.currentEdition === undefined);
  const expected = route.travellers.filter((item) => item.qualified).map((item) => item.entrant);
  const grid: Condition = {
    kind: "grid",
    state: stage.state !== "scheduled" || expected.length ? "ready" : "waiting",
    message: stage.state === "scheduled" ? "Expected drivers" : "Drivers on the recorded grid",
    ids: stage.state === "scheduled" ? expected : stage.starters,
  };
  const sources: Condition = {
    kind: "sources",
    state: unpublished.length ? "waiting" : "ready",
    message: unpublished.length ? "Wait for source-stage results" : "Source-stage results are available",
    ids: unpublished.map((item) => item.stage),
  };
  const discrepancy: Condition = {
    kind: "eligibility",
    state: route.newlyEligible.length || route.historicalStarters.length ? "review" : "ready",
    message: "Compare current eligible drivers with the actual recorded grid",
    ids: [...route.newlyEligible, ...route.historicalStarters],
  };
  return [sources, grid, discrepancy];
}

function resultsReadiness(state: State, stage: Stage): Condition[] {
  const timing = stageCoverage(state, stage.rule.id);
  const queue = docket(state, stage.rule.id);
  const actual = project(state, stage);
  const missing = timing.entrants.flatMap((entry) => entry.laps.filter((lap) => !lap.effective)
    .map((lap) => `${entry.entrant} lap ${lap.lap}`));
  const data: Condition = {
    kind: "timing",
    state: missing.length || !stage.starters.length ? "waiting" : "ready",
    message: missing.length ? "Some timing slots lack effective evidence" : "Effective readings for recorded starts",
    ids: missing,
  };
  const appeals = queue.items.filter((item) => item.status === "pending" || item.status === "recheck");
  const opinions: Condition = {
    kind: "appeals", state: appeals.length ? "review" : "ready",
    message: appeals.length ? "Open appeals to review" : "No open appeals", ids: appeals.map((item) => item.appeal.id),
  };
  const latest = stage.history.at(-1);
  const same = latest && JSON.stringify(latest.rows) === JSON.stringify(actual.rows);
  const update: Condition = {
    kind: "publication", state: same ? "ready" : "review",
    message: same ? "Official result matches the live projection" : "Review the first or revised classification",
    ids: actual.advance,
  };
  return [data, opinions, update];
}

export function stageReadiness(state: State, id: string) {
  const stage = stageFor(state, id);
  const start = startReadiness(state, stage);
  const results = resultsReadiness(state, stage);
  return {
    stage: id, stageName: stage.rule.name, version: state.version, state: stage.state,
    start, results,
    mayStart: stage.state === "scheduled" && start.every((check) => check.state !== "waiting"),
    mayPublish: stage.state !== "scheduled" && results[0].state !== "waiting" && results[2].state === "review",
  };
}
