import { requireRule, stageFor } from "../tournament/model.ts";
import type { State } from "../tournament/model.ts";
import { lapBoard } from "../scoring/analytics.ts";
import { compareEditions } from "../scoring/editions.ts";
import { evidenceTrail } from "../evidence/trail.ts";
import { docket } from "../review/docket.ts";
import { penaltyTrail } from "../review/penalty-trail.ts";
import { qualifyingReport, qualificationTree, publicationFor } from "../tournament/qualifying.ts";
import { chronology } from "../journal/chronology.ts";
import { videoBoard } from "../evidence/video.ts";

export function hasMeetReport(route: string) {
  return routes.has(route);
}

export function meetReport(state: State, url: URL) {
  const handler = routes.get(url.pathname);
  requireRule(handler, "Report was not found", 404);
  return handler(state, url.searchParams);
}

function readFields(input: URLSearchParams, ...allowed: string[]) {
  const fields = new Set(allowed);
  const values: Record<string, string> = Object.create(null);
  for (const [key, value] of input.entries()) {
    requireRule(fields.has(key) && !(key in values) && value.trim().length > 0,
      `Invalid or repeated query field ${key}`, 400);
    requireRule(value.length <= 200, `Query field ${key} is too long`, 400);
    values[key] = value.trim();
  }
  return values;
}

function required(value: string | undefined, name: string) {
  requireRule(value, `Missing ${name}`, 400);
  return value;
}

function number(value: string | undefined, key: string, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (value === undefined) return undefined;
  requireRule(/^\d+$/.test(value) && Number.isSafeInteger(+value) && +value >= min && +value <= max,
    `Invalid ${key}`, 400);
  return +value;
}

const routes = new Map<string, (state: State, input: URLSearchParams) => unknown>([
  ["/api/reports/laps", (state, input) => {
    const values = readFields(input, "stage", "mode", "edition");
    const stage = required(values.stage, "stage");
    const mode = values.mode ?? "live";
    requireRule(mode === "live" || mode === "official", "Mode must be live or official", 400);
    const edition = number(values.edition, "edition");
    requireRule(edition === undefined || mode === "official", "Edition requires official mode", 400);
    if (edition !== undefined) publicationFor(state, { stage, edition });
    return lapBoard(state, stage, mode, edition);
  }],
  ["/api/reports/evidence", (state, input) => {
    const values = readFields(input, "stage", "entrant", "lap");
    const stage = stageFor(state, required(values.stage, "stage"));
    const lap = number(values.lap, "lap", 1, stage.rule.laps);
    return { stage: stage.rule.id, version: state.version, records: evidenceTrail(state, stage.rule.id, values.entrant, lap) };
  }],
  ["/api/reports/docket", (state, input) => {
    const values = readFields(input, "stage", "entrant", "status", "search");
    const status = values.status;
    requireRule(!status || status === "pending" || status === "recheck" || status === "accepted" || status === "denied",
      "Unknown docket status", 400);
    return docket(state, required(values.stage, "stage"), { entrant: values.entrant, status, search: values.search });
  }],
  ["/api/reports/penalties", (state, input) => {
    const values = readFields(input, "stage", "entrant", "code", "status");
    const code = values.code;
    const status = values.status;
    requireRule(!code || code === "track-limit" || code === "unsafe-release", "Unknown penalty code", 400);
    requireRule(!status || status === "original" || status === "reduced" || status === "removed",
      "Unknown penalty status", 400);
    return penaltyTrail(state, required(values.stage, "stage"), { entrant: values.entrant, code, state: status });
  }],
  ["/api/reports/qualifying", (state, input) => {
    const values = readFields(input, "stage");
    return qualifyingReport(state, required(values.stage, "stage"));
  }],
  ["/api/reports/path", (state, input) => {
    const values = readFields(input, "stage");
    return qualificationTree(state, required(values.stage, "stage"));
  }],
  ["/api/reports/editions", (state, input) => {
    const values = readFields(input, "stage", "before", "after");
    const stage = required(values.stage, "stage");
    const before = number(required(values.before, "before"), "before")!;
    const after = values.after === "live" ? "live" : number(required(values.after, "after"), "after")!;
    return compareEditions(state, { stage, before, after });
  }],
  ["/api/reports/chronology", (state, input) => {
    const values = readFields(input, "stage", "actor", "kind", "before", "limit");
    return chronology(state, {
      stage: values.stage, actor: values.actor, kind: values.kind, before: number(values.before, "before"),
      limit: number(values.limit, "limit", 1, 100) ?? 25,
    });
  }],
  ["/api/reports/video", (state, input) => {
    const values = readFields(input, "stage", "entrant", "status", "clip", "search");
    return videoBoard(state, {
      stage: values.stage, entrant: values.entrant, status: values.status,
      clip: values.clip, search: values.search,
    });
  }],
  ["/api/reports/video-crossings", (state, input) => {
    const values = readFields(input, "stage", "entrant", "status", "clip", "search");
    return videoBoard(state, {
      stage: values.stage, entrant: values.entrant, status: values.status,
      clip: values.clip, search: values.search,
    });
  }],
  ["/api/reports/crossings", (state, input) => {
    const values = readFields(input, "stage", "entrant", "status", "clip", "search");
    return videoBoard(state, {
      stage: values.stage, entrant: values.entrant, status: values.status,
      clip: values.clip, search: values.search,
    });
  }],
]);
