import { stageFor } from "../tournament/model.ts";
import type { Observation, Publication, State, Stage } from "../tournament/model.ts";
import { effectiveBasis, project } from "./race.ts";

export type TimingMode = "live" | "official";
export type LapBoard = {
  lap: number;
  complete: number;
  pending: string[];
  missing: string[];
  values: LapRow[];
};

type LapRow = {
  entrant: string;
  timeMs: number;
  cumulativeMs: number | null;
  lapRank: number;
  splitRank: number | null;
  deltaMs: number;
  record: string;
  verifiedBy?: string;
  source: string;
};

export function timingByEntrant(state: State, stage: Stage, publication?: Publication) {
  const result = new Map<string, Map<number, Observation>>();
  if (publication) {
    const records = new Map(state.observations.filter((row) => row.stage === stage.rule.id)
      .map((row) => [row.id, row]));
    for (const row of publication.rows) {
      const laps = new Map<number, Observation>();
      for (const id of row.evidence) {
        const item = records.get(id);
        if (item && item.entrant === row.entrant) laps.set(item.lap, item);
      }
      result.set(row.entrant, laps);
    }
    return result;
  }
  for (const observation of effectiveBasis(state, stage).laps.values()) {
    let laps = result.get(observation.entrant);
    if (!laps) {
      laps = new Map();
      result.set(observation.entrant, laps);
    }
    laps.set(observation.lap, observation);
  }
  return result;
}

function rankSplits(rows: LapRow[]) {
  const complete = rows.filter((row) => row.cumulativeMs !== null);
  complete.sort((a, b) => a.cumulativeMs! - b.cumulativeMs! || a.entrant.localeCompare(b.entrant));
  complete.forEach((row, index) => {
    row.splitRank = index > 0 && complete[index - 1].cumulativeMs === row.cumulativeMs
      ? complete[index - 1].splitRank
      : index + 1;
  });
}

export function lapBoard(state: State, stageId: string, mode: TimingMode, edition?: number) {
  const stage = stageFor(state, stageId);
  const publication = mode === "official"
    ? (edition === undefined ? stage.history.at(-1) : stage.history.find((item) => item.number === edition))
    : undefined;
  const available = mode === "live" || Boolean(publication);
  const entrants = available ? publication?.starters ?? project(state, stage).rows.map((row) => row.entrant) : [];
  const byEntrant = timingByEntrant(state, stage, publication);
  const pendingByLap = new Map<number, Set<string>>();
  if (mode === "live") {
    for (const item of state.observations) {
      if (item.stage !== stageId || item.role !== "primary" || item.verifier) continue;
      const names = pendingByLap.get(item.lap) ?? new Set<string>();
      names.add(item.entrant);
      pendingByLap.set(item.lap, names);
    }
  }
  const laps: LapBoard[] = [];
  for (let lap = 1; lap <= stage.rule.laps; lap++) {
    const values: LapRow[] = [];
    const pending: string[] = [];
    const missing: string[] = [];
    for (const entrant of entrants) {
      const readings = byEntrant.get(entrant);
      const item = readings?.get(lap);
      if (!item) {
        (pendingByLap.get(lap)?.has(entrant) ? pending : missing).push(entrant);
        continue;
      }
      let runningTime: number | null = 0;
      for (let n = 1; n <= lap; n++) {
        const earlier = readings?.get(n);
        if (!earlier) {
          runningTime = null;
          break;
        }
        runningTime += earlier.ms;
      }
      values.push({
        entrant, timeMs: item.ms, cumulativeMs: runningTime, lapRank: 0, splitRank: null,
        deltaMs: 0, record: item.id, source: item.source, verifiedBy: item.verifier,
      });
    }
    values.sort((a, b) => a.timeMs - b.timeMs || a.entrant.localeCompare(b.entrant));
    values.forEach((row, i) => {
      row.deltaMs = row.timeMs - values[0].timeMs;
      row.lapRank = i > 0 && values[i - 1].timeMs === row.timeMs ? values[i - 1].lapRank : i + 1;
    });
    rankSplits(values);
    laps.push({ lap, complete: values.length, pending, missing, values });
  }
  return { stage: stageId, version: state.version, publication: publication?.number, mode, available, laps };
}
