import { stageFor } from "../tournament/model.ts";
import type { State } from "../tournament/model.ts";

type Filters = { stage?: string; actor?: string; kind?: string; before?: number; limit: number };

export function chronology(state: State, filter: Filters) {
  if (filter.stage) stageFor(state, filter.stage);
  const query = filter.actor?.toLowerCase();
  const run = state.journal.filter((item) => (!filter.stage || item.stage === filter.stage)
    && (!query || item.actor.toLowerCase().includes(query))
    && (!filter.kind || item.kind === filter.kind)
    && (filter.before === undefined || item.version < filter.before));
  const events = [...run].reverse().slice(0, filter.limit);
  const stages = new Map(state.stages.map((stage) => [stage.rule.id, stage.rule.name]));
  const publications = new Map(state.stages
    .flatMap((stage) => stage.history.map((item) => [item.version, item.number] as const)));
  const outcomes = new Map(state.appeals
    .filter((appeal) => appeal.decision)
    .map((appeal) => [appeal.decision!.version, { id: appeal.id, outcome: appeal.decision!.outcome }] as const));
  const labelled = events.map((event) => ({
    ...event,
    stageName: stages.get(event.stage) ?? event.stage,
    publication: publications.get(event.version),
    appeal: outcomes.get(event.version),
  }));
  return {
    version: state.version,
    matched: run.length,
    events: labelled,
    nextBefore: run.length > events.length ? events.at(-1)?.version : undefined,
  };
}
