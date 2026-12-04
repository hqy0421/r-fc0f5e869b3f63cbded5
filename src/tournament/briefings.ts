import { requireRule } from "./model.ts";
import type { State, Stage } from "./model.ts";
import { integer, label } from "../evidence/timing.ts";

export const facilities = ["grid", "track", "timing", "results"] as const;
export type Facility = typeof facilities[number];
export type Briefing = {
  id: string;
  stage: string;
  facility: Facility;
  title: string;
  message: string;
  author: string;
  version: number;
  retired?: { actor: string; reason: string; version: number };
};

export const briefingStates = ["active", "retired"] as const;

export function postBriefing(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  const name = label(input.facility, "Desk");
  const facility = facilities.find((desk) => desk === name);
  requireRule(facility, "Choose a briefing desk");
  const title = label(input.title, "Briefing title");
  const message = label(input.message, "Briefing message", 1200);
  const active = (state.briefings ?? []).filter((item) => item.stage === stage.rule.id && !item.retired);
  requireRule(!active.some((item) => item.facility === facility
    && item.title.toLowerCase() === title.toLowerCase()), "An active notice with this title already exists");
  const row: Briefing = {
    id: `N${state.version + 1}`,
    stage: stage.rule.id,
    facility,
    title,
    message,
    author: actor,
    version: state.version + 1,
  };
  (state.briefings ??= []).push(row);
  return row;
}

export function retireBriefing(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  const id = label(input.id, "Briefing");
  const row = state.briefings?.find((item) => item.id === id && item.stage === stage.rule.id);
  requireRule(row, "Briefing does not belong to this stage", 404);
  requireRule(!row.retired, "Briefing was already retired");
  requireRule(row.author.toLowerCase() === actor.toLowerCase(), "Only the briefing author can retire it");
  const reason = label(input.reason, "Retirement reason", 500);
  row.retired = { actor, reason, version: state.version + 1 };
  return row;
}

export type BriefingQuery = {
  facility?: Facility;
  status?: typeof briefingStates[number];
  limit?: number;
  before?: number;
};

export function stageBriefings(state: State, stage: Stage, query: BriefingQuery) {
  const max = query.limit === undefined ? 25 : integer(query.limit, "Limit", 1, 100);
  const items = (state.briefings ?? []).filter((row) => row.stage === stage.rule.id
    && (!query.facility || row.facility === query.facility) && (query.before === undefined || row.version < query.before)
    && (!query.status || (query.status === "retired") === Boolean(row.retired)))
    .sort((a, b) => b.version - a.version);
  const shown = items.slice(0, max);
  return {
    version: state.version,
    stage: stage.rule.id,
    active: (state.briefings ?? []).filter((row) => row.stage === stage.rule.id && !row.retired).length,
    count: items.length,
    items: shown,
    nextBefore: items.length > shown.length ? shown.at(-1)?.version : undefined,
  };
}
