import { stageFor } from "../tournament/model.ts";
import type { Penalty, State } from "../tournament/model.ts";
import { effectiveBasis } from "../scoring/race.ts";

type PenaltyStatus = "original" | "reduced" | "removed";

type TrailRow = {
  id: string;
  entrant: string;
  code: Penalty["code"];
  official: string;
  statedMs: number;
  effectiveMs: number;
  status: PenaltyStatus;
  appeals: { id: string; outcome: string; intended: number; evidence: string; docketVersion?: number }[];
  usedIn: { edition: number; ms: number; rank: number | null }[];
};

export function penaltyTrail(state: State, stageId: string, input: {
  entrant?: string;
  code?: Penalty["code"];
  state?: PenaltyStatus;
}) {
  const stage = stageFor(state, stageId);
  const basis = effectiveBasis(state, stage);
  const byPenalty = new Map<string, TrailRow["appeals"]>();
  for (const appeal of state.appeals) {
    if (appeal.stage !== stageId || appeal.claim.kind !== "penalty") continue;
    const entries = byPenalty.get(appeal.claim.penalty) ?? [];
    entries.push({
      id: appeal.id,
      outcome: appeal.decision?.outcome ?? "pending",
      intended: appeal.claim.requestedMs,
      evidence: appeal.claim.evidence,
      docketVersion: appeal.decision?.version,
    });
    byPenalty.set(appeal.claim.penalty, entries);
  }
  const rows: TrailRow[] = [];
  for (const entry of state.penalties) {
    if (entry.stage !== stageId || input.entrant && entry.entrant !== input.entrant || input.code && entry.code !== input.code) {
      continue;
    }
    const current = basis.penalties.get(entry.id);
    if (!current) continue;
    const status = current.ms === entry.ms ? "original" : current.ms === 0 ? "removed" : "reduced";
    if (input.state && status !== input.state) continue;
    const usedIn = stage.history.flatMap((publication) => {
      const row = publication.rows.find((score) => score.entrant === entry.entrant);
      const saved = row?.penalties.find((penalty) => penalty.id === entry.id);
      return row && saved ? [{ edition: publication.number, ms: saved.ms, rank: row.rank }] : [];
    });
    rows.push({
      id: entry.id, entrant: entry.entrant, code: entry.code, official: entry.official,
      statedMs: entry.ms, effectiveMs: current.ms, status, appeals: byPenalty.get(entry.id) ?? [], usedIn,
    });
  }
  const totals = rows.reduce((result, row) => ({
    count: result.count + 1,
    statedMs: result.statedMs + row.statedMs,
    effectiveMs: result.effectiveMs + row.effectiveMs,
    adjustments: result.adjustments + (row.status === "original" ? 0 : 1),
  }), { count: 0, statedMs: 0, effectiveMs: 0, adjustments: 0 });
  return { stage: stageId, version: state.version, totals, rows };
}
