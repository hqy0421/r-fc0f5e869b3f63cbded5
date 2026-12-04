import { stageFor } from "../tournament/model.ts";
import type { Appeal, Observation, Stage, State } from "../tournament/model.ts";
import { effectiveBasis } from "../scoring/race.ts";

export type EvidenceUse = {
  item: Observation;
  role: "effective" | "original" | "alternate" | "unverified";
  appeals: { id: string; use: string; outcome: string }[];
  publications: { number: number; used: boolean; version: number }[];
  crossings: { attribution: string; crossing: string; status: string }[];
};

function references(appeal: Appeal, id: string) {
  const claim = appeal.claim;
  if (claim.kind === "lap") {
    if (claim.replacement === id) return "replacement";
    if (claim.original === id) return "original";
    return null;
  }
  return claim.evidence === id ? "penalty evidence" : null;
}

function history(stage: Stage, entrant: string, id: string) {
  return stage.history.flatMap((edition) => {
    const row = edition.rows.find((item) => item.entrant === entrant);
    if (!row) return [];
    return [{ number: edition.number, version: edition.version, used: row.evidence.includes(id) }];
  });
}

export function evidenceTrail(state: State, stageId: string, entrant?: string, lap?: number): EvidenceUse[] {
  const stage = stageFor(state, stageId);
  const basis = effectiveBasis(state, stage);
  const appeals = state.appeals.filter((item) => item.stage === stageId);
  return state.observations.filter((item) => item.stage === stageId && (!entrant || item.entrant === entrant)
    && (lap === undefined || item.lap === lap)).map((item) => {
    const active = basis.laps.get(`${item.entrant}/${item.lap}`)?.id === item.id;
    const role = active ? "effective" : !item.verifier ? "unverified"
      : item.role === "primary" ? "original" : "alternate";
    const crossings = state.attributions
      .filter((attribution) => attribution.stage === stageId && attribution.entrant === item.entrant
        && attribution.lap === item.lap && attribution.status === "effective")
      .map((attribution) => ({
        attribution: attribution.id, crossing: attribution.crossingId, status: attribution.status,
      }));
    return {
      item,
      role,
      appeals: appeals.flatMap((appeal) => {
        const use = references(appeal, item.id);
        return use ? [{ id: appeal.id, use, outcome: appeal.decision?.outcome ?? "pending" }] : [];
      }),
      publications: history(stage, item.entrant, item.id),
      crossings,
    };
  });
}
