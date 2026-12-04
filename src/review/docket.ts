import { stageFor } from "../tournament/model.ts";
import type { Appeal, State } from "../tournament/model.ts";
import { effectiveBasis } from "../scoring/race.ts";

export type DocketStatus = "pending" | "recheck" | "accepted" | "denied";

export type DocketItem = {
  appeal: Appeal;
  status: DocketStatus;
  claimedDifferenceMs: number | null;
  publishedEffect: boolean;
  carriedEditions: number[];
  effectiveBasis: string | null;
};

export function docket(state: State, stageId: string, options: {
  entrant?: string;
  status?: DocketStatus;
  search?: string;
} = {}) {
  const stage = stageFor(state, stageId);
  const basis = effectiveBasis(state, stage);
  const records = new Map(state.observations.map((row) => [row.id, row]));
  const originalPenalties = new Map(state.penalties.map((row) => [row.id, row]));
  const items: DocketItem[] = [];
  const words = (options.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  for (const appeal of state.appeals) {
    if (appeal.stage !== stageId || (options.entrant && options.entrant !== appeal.entrant)) continue;
    const search = [appeal.id, appeal.entrant, appeal.reason, appeal.filedBy, appeal.claim.kind,
      appeal.decision?.by ?? "", appeal.decision?.reason ?? ""].join(" ").toLowerCase();
    if (!words.every((word) => search.includes(word))) continue;
    const claim = appeal.claim;
    let carriedEditions: number[];
    let selected: string | null;
    let difference: number | null;
    let correct: boolean;
    if (claim.kind === "lap") {
      const previous = records.get(claim.original);
      const newer = records.get(claim.replacement);
      selected = previous ? basis.laps.get(`${appeal.entrant}/${previous.lap}`)?.id ?? null : null;
      difference = previous && newer ? newer.ms - previous.ms : null;
      correct = selected === claim.original && Boolean(newer?.verifier);
      carriedEditions = stage.history.filter((version) => version.version >= (appeal.decision?.version ?? Infinity)
        && version.rows.some((entry) => entry.entrant === appeal.entrant && entry.evidence.includes(claim.replacement)))
        .map((version) => version.number);
    } else {
      const previous = originalPenalties.get(claim.penalty);
      const effective = basis.penalties.get(claim.penalty);
      selected = effective?.id ?? null;
      difference = previous ? claim.requestedMs - previous.ms : null;
      correct = effective?.entrant === appeal.entrant && claim.requestedMs < effective.ms;
      carriedEditions = stage.history.filter((version) => version.version >= (appeal.decision?.version ?? Infinity)
        && version.rows.some((entry) => entry.entrant === appeal.entrant
          && entry.penalties.some((item) => item.id === claim.penalty && item.ms === claim.requestedMs)))
        .map((version) => version.number);
    }
    const status = appeal.decision?.outcome ?? (correct ? "pending" : "recheck");
    if (options.status && options.status !== status) continue;
    items.push({
      appeal, status, claimedDifferenceMs: difference, effectiveBasis: selected, carriedEditions,
      publishedEffect: appeal.decision?.outcome === "accepted" && carriedEditions.length > 0,
    });
  }
  return {
    stage: stageId, version: state.version, items,
    counts: {
      open: items.filter((item) => item.status === "pending").length,
      stale: items.filter((item) => item.status === "recheck").length,
      accepted: items.filter((item) => item.status === "accepted").length,
      denied: items.filter((item) => item.status === "denied").length,
    },
  };
}
