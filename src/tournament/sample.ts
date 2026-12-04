import type { State, StageRule } from "./model.ts";
import { applyCommand } from "../journal/store.ts";

const rules: StageRule[] = [
  { id: "heat", name: "Harbor Heat", laps: 2, advance: 3, sources: [], entrants: ["A12", "B07", "C21", "D05", "E18"] },
  { id: "semi", name: "Breakwater Semi-final", laps: 2, advance: 2, sources: ["heat"], entrants: [] },
  { id: "final", name: "Beacon Final", laps: 2, advance: 0, sources: ["semi"], entrants: [] },
  { id: "plate", name: "East Pier Heat", laps: 2, advance: 2, sources: [], entrants: ["K02", "L14", "M09"] },
];

export function sample(): State {
  const state: State = {
    schema: 1, version: 0,
    entrants: { A12: "Aster", B07: "Bramble", C21: "Cypress", D05: "Dahlia", E18: "Elm",
      K02: "Kestrel", L14: "Linden", M09: "Mica" },
    stages: structuredClone(rules).map((rule) => ({ rule, state: "scheduled", starters: [], startBasis: [], history: [] })),
    observations: [], penalties: [], appeals: [], videoClips: [], attributions: [], journal: [],
  };
  const send = (stage: string, kind: string, actor: string, fields = {}) =>
    applyCommand(state, { stage, kind, actor, baseVersion: state.version, ...fields });
  function stageTimes(stage: string, laps: Record<string, number[]>) {
    send(stage, "start", "Grid desk");
    for (const [entrant, values] of Object.entries(laps)) {
      values.forEach((ms, index) => {
        const id = `E${state.version + 1}`;
        send(stage, "observe", "Timing A", { entrant, lap: index + 1, ms, source: "Timing loop", role: "primary" });
        send(stage, "verify", "Timing B", { id });
      });
    }
  }
  stageTimes("heat", { A12: [51000, 51000], B07: [50800, 51200], C21: [51500, 52200], D05: [53000, 53000], E18: [54600, 54700] });
  send("heat", "publish", "Results desk", { reason: "Heat timing confirmed" });
  stageTimes("semi", { B07: [50100, 51600], A12: [51300, 51500], C21: [50100, 50200] });
  send("semi", "penalize", "Track steward", { entrant: "C21", code: "track-limit" });
  send("semi", "publish", "Results desk", { reason: "Semi-final timing confirmed" });
  send("plate", "start", "Grid desk");
  return state;
}

