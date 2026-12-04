import { requireRule } from "./model.ts";
import type { State, Stage } from "./model.ts";
import { project } from "../scoring/race.ts";
import { qualifyingReport } from "./qualifying.ts";

export type CompetitorStage = {
  stage: string;
  name: string;
  state: Stage["state"];
  started: boolean;
  eligible: boolean;
  hasPublication: boolean;
  official: { edition: number; rank: number | null; totalMs: number; qualified: boolean } | null;
  live: { rank: number | null; totalMs: number; lapsMissing: number[] } | null;
  didNotStart?: string;
  approvals: number;
};

export function competitorRecord(state: State, id: string) {
  requireRule(Object.hasOwn(state.entrants, id), "Unknown driver", 404);
  const entries: CompetitorStage[] = [];
  for (const stage of state.stages) {
    const key = stage.rule.id;
    const started = stage.starters.includes(id);
    const eligible = qualifyingReport(state, key).travellers.some((row) => row.entrant === id && row.qualified);
    const appeal = state.appeals.filter((row) => row.stage === key && row.entrant === id);
    const publicResults = [...stage.history].reverse();
    const named = publicResults.find((item) => item.rows.some((row) => row.entrant === id));
    if (!started && !eligible && !appeal.length && !named) continue;
    const saved = publicResults[0];
    const official = saved?.rows.find((row) => row.entrant === id);
    const live = project(state, stage).rows.find((row) => row.entrant === id);
    entries.push({
      stage: key, name: stage.rule.name, state: stage.state, started, eligible,
      hasPublication: Boolean(saved),
      official: saved && official ? {
        edition: saved.number, rank: official.rank, totalMs: official.totalMs, qualified: saved.advance.includes(id),
      } : null,
      live: live ? { rank: live.rank, totalMs: live.totalMs, lapsMissing: live.missing } : null,
      didNotStart: !started && stage.state !== "scheduled" ? "Not included on the recorded grid" : undefined,
      approvals: appeal.filter((row) => row.decision?.outcome === "accepted").length,
    });
  }
  return {
    version: state.version, entrant: id, name: state.entrants[id], entries,
    participation: {
      started: entries.filter((entry) => entry.started).length,
      eligible: entries.filter((entry) => entry.eligible).length,
      classified: entries.filter((entry) => entry.official?.rank != null).length,
      acceptedAppeals: entries.reduce((total, entry) => total + entry.approvals, 0),
    },
  };
}

export function competitorDirectory(state: State, part?: string) {
  const words = (part ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const rows = Object.entries(state.entrants).map(([id, name]) => ({ id, name }))
    .filter(({ id, name }) => words.every((word) => `${id} ${name}`.toLowerCase().includes(word)))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return { version: state.version, entrants: rows };
}
