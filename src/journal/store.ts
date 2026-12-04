import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { requireRule, stageFor } from "../tournament/model.ts";
import { label, recordObservation, verifyObservation } from "../evidence/timing.ts";
import { recordPenalty } from "../scoring/race.ts";
import { fileAppeal, decideAppeal } from "../review/appeals.ts";
import { startStage, publishStage } from "../tournament/stages.ts";
import type { State } from "../tournament/model.ts";
import { importTimingSheet } from "./timing-import.ts";
import { postBriefing, retireBriefing } from "../tournament/briefings.ts";
import { attributeCrossing, correctAttribution, recordClipCheck, submitVideoBatch } from "../evidence/video.ts";

export function applyCommand(state: State, input: Record<string, unknown>) {
  requireRule(input.baseVersion === state.version, "State changed. Reload before submitting again.", 409);
  const actor = label(input.actor, "Actor");
  const kind = label(input.kind, "Command");
  const stage = stageFor(state, label(input.stage, "Stage"));
  let result;
  switch (kind) {
    case "start": result = startStage(state, stage); break;
    case "observe": result = recordObservation(state, stage, input, actor); break;
    case "verify": result = verifyObservation(state, stage, label(input.id, "Observation"), actor); break;
    case "penalize": result = recordPenalty(state, stage, input, actor); break;
    case "appeal": result = fileAppeal(state, stage, input, actor); break;
    case "decide": result = decideAppeal(state, stage, input, actor); break;
    case "publish": result = publishStage(state, stage, input, actor); break;
    case "post-briefing": result = postBriefing(state, stage, input, actor); break;
    case "retire-briefing": result = retireBriefing(state, stage, input, actor); break;
    case "submit-video":
    case "video-submit":
    case "submit-videos":
    case "submit-clips":
    case "register-video":
    case "video-batch":
      result = submitVideoBatch(state, stage, input, actor); break;
    case "attribute-crossing":
    case "attribute":
    case "assign-crossing":
    case "assign":
    case "declare-crossing":
    case "file-crossing":
    case "crossing-attribute":
    case "attribute-video":
      result = attributeCrossing(state, stage, input, actor); break;
    case "correct-attribution":
    case "correct-attribute":
    case "correct-crossing":
    case "correct-video-attribution":
    case "reattribute":
    case "reassign-crossing":
    case "amend-attribution":
      result = correctAttribution(state, stage, input, actor); break;
    case "recheck-video":
    case "video-recheck":
    case "recheck-clip":
    case "check-video":
    case "review-clip":
      result = recordClipCheck(state, stage, input, actor); break;
    default: requireRule(false, "Unknown command", 400);
  }
  state.version++;
  state.journal.push({ version: state.version, stage: stage.rule.id, kind, actor });
  return result;
}

export class Journal {
  private state: State;
  private path?: string;

  constructor(seed: State, path?: string) {
    this.path = path;
    this.state = structuredClone(seed);
    if (path) {
      try {
        const saved = JSON.parse(readFileSync(path, "utf8"));
        if (saved.schema !== 1 || !Number.isSafeInteger(saved.version)
          || !saved.entrants || !Array.isArray(saved.stages) || !Array.isArray(saved.observations)
          || (saved.briefings !== undefined && !Array.isArray(saved.briefings)) || !Array.isArray(saved.penalties) || !Array.isArray(saved.appeals) || !Array.isArray(saved.journal)) {
          throw new Error("Unsupported or damaged score journal");
        }
        saved.videoClips = Array.isArray(saved.videoClips) ? saved.videoClips : [];
        saved.attributions = Array.isArray(saved.attributions) ? saved.attributions : [];
        this.state = saved;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
  }

  read() {
    return structuredClone(this.state);
  }

  submit(input: Record<string, unknown>) {
    const next = this.read();
    const result = applyCommand(next, input);
    return this.persist(next, result);
  }

  recordTimingSheet(input: Record<string, unknown>) {
    const next = this.read();
    const result = importTimingSheet(next, input, applyCommand);
    return this.persist(next, result).result;
  }

  private persist<T>(next: State, result: T) {
    if (this.path) {
      mkdirSync(dirname(this.path), { recursive: true });
      const temp = this.path + ".next";
      writeFileSync(temp, JSON.stringify(next));
      renameSync(temp, this.path);
    }
    this.state = next;
    return { version: next.version, result };
  }
}

