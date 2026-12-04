import { stageFor } from "../tournament/model.ts";
import type { State } from "../tournament/model.ts";
import { docket } from "./docket.ts";
import { stageCoverage } from "../evidence/coverage.ts";
import { compareEditions } from "../scoring/editions.ts";
import { qualifyingReport } from "../tournament/qualifying.ts";

export type WorkloadLine = {
  stage: string;
  stageName: string;
  status: string;
  publication: number | null;
  pending: number;
  recheck: number;
  timingToVerify: number;
  timingStillMissing: number;
  unpublishedChanges: number;
  newQualifiers: string[];
  formerQualifiers: string[];
};

export function reviewWorkload(state: State, stageId?: string) {
  if (stageId) stageFor(state, stageId);
  const rows = state.stages.filter((stage) => !stageId || stage.rule.id === stageId).map((stage): WorkloadLine => {
    const id = stage.rule.id;
    const timing = stageCoverage(state, id);
    const approvals = docket(state, id);
    const qualifying = qualifyingReport(state, id);
    const publication = stage.history.at(-1)?.number ?? null;
    const unfiled = publication === null ? [] : compareEditions(state, { stage: id, before: publication, after: "live" }).changed;
    return {
      stage: id, stageName: stage.rule.name, status: stage.state, publication,
      pending: approvals.counts.open, recheck: approvals.counts.stale,
      timingToVerify: timing.totals.unverified, timingStillMissing: timing.totals.missing,
      unpublishedChanges: unfiled.length,
      newQualifiers: qualifying.newlyEligible, formerQualifiers: qualifying.historicalStarters,
    };
  });
  const totals = rows.reduce((sum, row) => ({
    timing: sum.timing + row.timingToVerify + row.timingStillMissing,
    appeals: sum.appeals + row.pending + row.recheck,
    unpublished: sum.unpublished + row.unpublishedChanges,
    eligibilityChanges: sum.eligibilityChanges + row.newQualifiers.length + row.formerQualifiers.length,
  }), { timing: 0, appeals: 0, unpublished: 0, eligibilityChanges: 0 });
  return { version: state.version, stage: stageId, stages: rows, totals };
}
