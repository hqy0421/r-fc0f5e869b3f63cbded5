import { requireRule } from "../tournament/model.ts";
import type { State } from "../tournament/model.ts";
import { label } from "../evidence/timing.ts";
import { previewTimingSheet } from "../evidence/timing-sheet.ts";

type Apply = (state: State, input: Record<string, unknown>) => unknown;

export function importTimingSheet(draft: State, input: Record<string, unknown>, apply: Apply) {
  requireRule(input.baseVersion === draft.version, "State changed. Preview the timing sheet again.", 409);
  const stage = label(input.stage, "Stage");
  const actor = label(input.actor, "Recorder");
  const screen = previewTimingSheet(draft, stage, actor, input.sheet);
  requireRule(screen.issues.length === 0, "Resolve all sheet issues before recording it");
  const records = [];
  const before = draft.version;
  for (const row of screen.rows) {
    records.push(apply(draft, {
      ...row, kind: "observe", stage, actor, baseVersion: draft.version,
    }));
  }
  return { stage, before, after: draft.version, records };
}
