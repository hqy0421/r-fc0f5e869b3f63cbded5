import type { Publication, Stage, State } from "../tournament/model.ts";

type Finding = {
  stage?: string;
  key: string;
  severity: "error" | "note";
  message: string;
  references: string[];
};

export function integrityReport(state: State, stage?: Stage) {
  const issues: Finding[] = [];
  const stages = stage ? [stage] : state.stages;
  const observed = new Map(state.observations.map((row) => [row.id, row]));
  const allStages = new Map(state.stages.map((item) => [item.rule.id, item]));
  const add = (key: string, message: string, references: string[], id?: string, severity: Finding["severity"] = "error") => {
    issues.push({ stage: id, key, message, references, severity });
  };
  for (const event of state.journal) {
    if (event.version < 1 || event.version > state.version || !allStages.has(event.stage)) {
      if (!stage || event.stage === stage.rule.id) {
        add("command", "Command refers to an unavailable stage or version", [String(event.version)], event.stage);
      }
    }
  }
  const totals = { stages: stages.length, publications: 0, evidence: 0, errors: 0,
    videos: state.videoClips.length, crossings: 0, attributions: state.attributions.length };
  const crossingIndex = new Map<string, { crossing: { id: string }; clipId: string }>();
  const seenCrossingIds = new Set<string>();
  for (const clip of state.videoClips) {
    for (const mark of clip.crossings) {
      crossingIndex.set(mark.id, { crossing: mark, clipId: clip.id });
      if (seenCrossingIds.has(mark.id)) {
        add("crossing-id", "Crossing id is duplicated", [mark.id], clip.stage);
      }
      seenCrossingIds.add(mark.id);
    }
    totals.crossings += clip.crossings.length;
    const seqs = new Set<number>();
    const offsets = new Set<number>();
    for (const mark of clip.crossings) {
      if (seqs.has(mark.seq)) add("crossing-sequence", "Clip repeats a crossing sequence", [clip.id, String(mark.seq)], clip.stage);
      seqs.add(mark.seq);
      if (offsets.has(mark.atMs)) add("crossing-offset", "Clip has two crossings at the same offset", [clip.id, String(mark.atMs)], clip.stage);
      offsets.add(mark.atMs);
    }
  }
  const effectiveByCrossing = new Map<string, string[]>();
  for (const attribution of state.attributions) {
    const crossing = crossingIndex.get(attribution.crossingId);
    if (!crossing) add("attribution-crossing", "Attribution refers to a missing crossing",
      [attribution.id, attribution.crossingId], attribution.stage);
    const targetStage = allStages.get(attribution.stage);
    if (!targetStage) {
      add("attribution-stage", "Attribution refers to an unavailable stage", [attribution.id, attribution.stage], attribution.stage);
    } else if (attribution.lap < 1 || attribution.lap > targetStage.rule.laps) {
      add("attribution-lap", "Attribution lap is outside the stage rules", [attribution.id, String(attribution.lap)], attribution.stage);
    }
    if (!Object.hasOwn(state.entrants, attribution.entrant)) {
      add("attribution-entrant", "Attribution refers to an unknown entrant", [attribution.id, attribution.entrant], attribution.stage);
    }
    if (attribution.observationId) {
      const reading = observed.get(attribution.observationId);
      if (!reading) add("attribution-reading", "Attribution links a missing reading",
        [attribution.id, attribution.observationId], attribution.stage);
      else if (reading.stage !== attribution.stage || reading.entrant !== attribution.entrant || reading.lap !== attribution.lap) {
        add("attribution-reading-mismatch", "Linked reading does not match the attributed lap",
          [attribution.id, attribution.observationId], attribution.stage);
      }
    }
    if (attribution.status === "effective") {
      const list = effectiveByCrossing.get(attribution.crossingId) ?? [];
      list.push(attribution.id);
      effectiveByCrossing.set(attribution.crossingId, list);
    }
  }
  for (const [crossingId, ids] of effectiveByCrossing) {
    if (ids.length > 1) add("crossing-conflict", "One crossing has more than one effective attribution",
      [crossingId, ...ids], undefined);
  }
  for (const item of stages) {
    const id = item.rule.id;
    const complete = state.observations.filter((row) => row.stage === id);
    totals.evidence += complete.length;
    totals.publications += item.history.length;
    const actual = new Set(item.starters);
    if (actual.size !== item.starters.length) add("duplicate-starter", "Recorded starters repeat", item.starters, id);
    for (const person of actual) {
      if (!Object.hasOwn(state.entrants, person)) add("entrant-missing", "Recorded starter is not on the roster", [person], id);
    }
    for (const initial of item.startBasis) {
      const previous = allStages.get(initial.stage)?.history.find((entry) => entry.number === initial.publication);
      if (!previous || !item.rule.sources.includes(initial.stage)) {
        add("grid-source", "A recorded starter source is unavailable",
          [initial.stage, String(initial.publication)], id);
      }
    }
    item.history.forEach((edition, index) => {
      if (edition.number !== index + 1) add("edition-sequence", "Official editions are out of order", [String(edition.number)], id);
      for (const row of edition.rows) {
        if (!edition.starters.includes(row.entrant)) {
          add("unlisted-result", "Official result has no matching starter", [String(edition.number), row.entrant], id);
        }
        editionEvidence(edition, row.entrant, row.evidence, id);
        for (const use of row.crossings ?? []) {
          const crossing = crossingIndex.get(use.crossing);
          if (!crossing) {
            add("edition-crossing-missing", "Official edition refers to a missing video crossing",
              [String(edition.number), row.entrant, use.crossing], id);
          }
          const attribution = state.attributions.find((item) => item.id === use.attribution);
          if (!attribution || attribution.crossingId !== use.crossing) {
            add("edition-attribution-missing", "Official edition refers to a missing crossing attribution",
              [String(edition.number), row.entrant, use.attribution], id);
          }
        }
      }
    });
    for (const row of complete) {
      if (row.verifier && row.verifier.toLowerCase() === row.recorder.toLowerCase()) {
        add("verification", "Recorder and verifier coincide", [row.id], id);
      }
      if (!actual.has(row.entrant)) add("observation-grid", "Recorded reading has no starter", [row.id], id);
    }
    if (!item.history.length && item.state === "running") {
      add("unpublished", "Running stage has no official result yet", [], id, "note");
    }
  }
  issues.sort((a, b) => Number(b.severity === "error") - Number(a.severity === "error")
    || (a.stage ?? "").localeCompare(b.stage ?? "") || a.key.localeCompare(b.key));
  totals.errors = issues.filter((issue) => issue.severity === "error").length;
  return { version: state.version, stage: stage?.rule.id, totals, issues };

  function editionEvidence(edition: Publication, driver: string, references: string[], id: string) {
    for (const key of references) {
      const record = observed.get(key);
      const identifiers = [String(edition.number), driver, key];
      if (!record) {
        add("reading-missing", "Official edition refers to a missing observation", identifiers, id);
      } else if (record.stage !== id || record.entrant !== driver || !record.verifier) {
        add("invalid-reading", "Official edition uses a reading from the wrong stage or driver, or an unverified reading",
          identifiers, id);
      }
    }
  }
}
