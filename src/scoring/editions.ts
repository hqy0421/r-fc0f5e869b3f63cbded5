import { stageFor } from "../tournament/model.ts";
import type { Row, State } from "../tournament/model.ts";
import { publicationFor } from "../tournament/qualifying.ts";
import { project } from "./race.ts";

export type CompareInput = {
  stage: string;
  before: number;
  after: number | "live";
};

type RowDifference = {
  entrant: string;
  before: Row | null;
  after: Row | null;
  changes: string[];
  rankChange: number | null;
  timeChange: number | null;
  gainedEvidence: string[];
  droppedEvidence: string[];
};

function setDiff(after: readonly string[], before: readonly string[]) {
  const earlier = new Set(before);
  return after.filter((item) => !earlier.has(item));
}

function difference(entrant: string, before: Row | null, after: Row | null): RowDifference {
  const changes = [];
  if (before === null) changes.push("new starter");
  if (after === null) changes.push("no longer listed");
  const gainedEvidence = setDiff(after?.evidence ?? [], before?.evidence ?? []);
  const droppedEvidence = setDiff(before?.evidence ?? [], after?.evidence ?? []);
  if (gainedEvidence.length || droppedEvidence.length) changes.push("timing evidence");
  const rankChange = before?.rank != null && after?.rank != null ? after.rank - before.rank : null;
  const timeChange = before && after ? after.totalMs - before.totalMs : null;
  if (rankChange) changes.push("rank");
  if (before?.rawMs !== after?.rawMs) changes.push("raw time");
  if (before?.penaltyMs !== after?.penaltyMs) changes.push("penalty time");
  const leftPenalties = before?.penalties.map((item) => `${item.id}:${item.ms}`).join("|");
  const rightPenalties = after?.penalties.map((item) => `${item.id}:${item.ms}`).join("|");
  if (leftPenalties !== rightPenalties) changes.push("penalty evidence");
  if ((before?.missing ?? []).join(",") !== (after?.missing ?? []).join(",")) changes.push("missing laps");
  return { entrant, before, after, changes, rankChange, timeChange, gainedEvidence, droppedEvidence };
}

export function compareEditions(state: State, input: CompareInput) {
  const stage = stageFor(state, input.stage);
  const original = publicationFor(state, { stage: input.stage, edition: input.before });
  const revised = input.after === "live"
    ? project(state, stage) : publicationFor(state, { stage: input.stage, edition: input.after });
  const left = new Map(original.rows.map((row) => [row.entrant, row]));
  const right = new Map(revised.rows.map((row) => [row.entrant, row]));
  const ids = new Set([...right.keys(), ...left.keys()]);
  const rows = [...ids].map((entrant) => difference(entrant, left.get(entrant) ?? null, right.get(entrant) ?? null));
  const changed = rows.filter((row) => row.changes.length > 0);
  return {
    stage: input.stage, version: state.version, before: input.before, after: input.after,
    size: rows.length, changed, gainedQualification: setDiff(revised.advance, original.advance),
    lostQualification: setDiff(original.advance, revised.advance),
  };
}
