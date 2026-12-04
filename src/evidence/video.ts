import { effectiveStarters, requireRule, RuleError, stageFor } from "../tournament/model.ts";
import { integer, label, observationFor } from "./timing.ts";
import type {
  AttributionTarget,
  CrossingAttribution,
  CrossingMark,
  State,
  Stage,
  VideoCheck,
  VideoClip,
} from "../tournament/model.ts";

const MAX_CLIPS = 20;
const MAX_CROSSINGS_PER_CLIP = 60;
const MAX_CROSSINGS_TOTAL = 120;
const MAX_OFFSET_MS = 86_400_000;

export type BoardStatus = "free" | "used";

export type CrossingView = CrossingMark & {
  clipId: string;
  clipLabel: string;
  source: string;
  submittedBy: string;
  batch: string;
  clipStage: string;
  checks: VideoCheck[];
  status: BoardStatus;
  effective: CrossingAttribution | null;
  declarations: CrossingAttribution[];
  editions: { stage: string; stageName: string; number: number; version: number; lap: number; attribution: string }[];
  slots: { stage: string; stageName: string; lap: number; occupiedBy: string | null }[];
};

export type ClipView = VideoClip & { crossings: CrossingView[] };

export type AvailabilityRow = {
  crossingId: string;
  clipId: string;
  clipLabel: string;
  seq: number;
  atMs: number;
  entrant: string | null;
  slots: { stage: string; stageName: string; lap: number; occupiedBy: string | null }[];
};

export type VideoBoard = {
  version: number;
  filters: { stage?: string; entrant?: string; status?: BoardStatus; clip?: string; search?: string };
  totals: {
    clips: number;
    crossings: number;
    free: number;
    used: number;
    effectiveAttributions: number;
    blockedDeclarations: number;
    checks: number;
  };
  match: { clips: number; crossings: number; free: number; used: number };
  clips: ClipView[];
  crossings: CrossingView[];
  availability: AvailabilityRow[];
};

function allocateId(prefix: string, used: Set<string>): string {
  let n = 1;
  while (used.has(`${prefix}${n}`)) n++;
  const id = `${prefix}${n}`;
  used.add(id);
  return id;
}

export function videoIdPool(state: State) {
  const clips = new Set(state.videoClips.map((clip) => clip.id));
  const crossings = new Set(state.videoClips.flatMap((clip) => clip.crossings.map((mark) => mark.id)));
  const attributions = new Set(state.attributions.map((item) => item.id));
  return {
    clip: () => allocateId("V", clips),
    crossing: () => allocateId("X", crossings),
    attribution: () => allocateId("AT", attributions),
  };
}

export function findCrossing(state: State, id: string): { crossing: CrossingMark; clip: VideoClip } {
  const ref = label(id, "Crossing", 90);
  for (const clip of state.videoClips) {
    const crossing = clip.crossings.find((mark) => mark.id === ref);
    if (crossing) return { crossing, clip };
  }
  requireRule(false, "Unknown video crossing", 404);
  throw new Error("unreachable");
}

function firstString(input: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

function firstNumber(input: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "number") return value;
    if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  }
  return undefined;
}

type NormalizedCrossing = {
  seq: number;
  atMs: number;
  entrant?: string;
  timeMs?: number;
  note?: string;
};

type NormalizedClip = {
  label: string;
  source: string;
  batch: string;
  crossings: NormalizedCrossing[];
};

function readCrossing(state: State, raw: unknown, index: number, seenSeq: Set<number>, seenOffset: Set<number>) {
  requireRule(raw && typeof raw === "object" && !Array.isArray(raw), `Crossing row ${index + 1} must be an object`);
  const row = raw as Record<string, unknown>;
  const seqValue = firstNumber(row, ["seq", "index", "order", "number"]);
  const seq = seqValue === undefined ? index + 1 : integer(seqValue, "Crossing sequence", 1, 9999);
  requireRule(!seenSeq.has(seq), `Crossing sequence ${seq} is repeated inside the clip`);
  seenSeq.add(seq);
  const atValue = firstNumber(row, ["atMs", "at", "offsetMs", "offset", "markMs", "markAt", "positionMs", "position", "timestamp"]);
  const atMs = integer(atValue, "Crossing offset", 0, MAX_OFFSET_MS);
  requireRule(!seenOffset.has(atMs),
    `Two crossings share offset ${atMs} ms; every crossing in one clip needs a distinct position so the two passes can be told apart`);
  seenOffset.add(atMs);
  const crossing: NormalizedCrossing = { seq, atMs };
  const entrant = firstString(row, ["entrant", "driver", "bib", "rider"]);
  if (entrant !== undefined) {
    const id = entrant.trim();
    requireRule(Object.hasOwn(state.entrants, id), `Unknown entrant ${id}`);
    crossing.entrant = id;
  }
  const timeValue = firstNumber(row, ["timeMs", "time", "lapMs", "readingMs", "ms"]);
  if (timeValue !== undefined) crossing.timeMs = integer(timeValue, "Crossing time", 1, 9_000_000);
  const note = firstString(row, ["note", "mark", "description"]);
  if (note !== undefined) crossing.note = label(note, "Crossing note", 200);
  return crossing;
}

/** Parse and fully validate a batch payload. Throws RuleError on the first problem (atomic write). */
export function parseVideoBatch(state: State, input: unknown): NormalizedClip[] {
  requireRule(input && typeof input === "object" && !Array.isArray(input), "Expected a video batch object", 400);
  const body = input as Record<string, unknown>;
  const rawClips = body.clips ?? body.videos ?? body.clip ?? body.video;
  const list = Array.isArray(rawClips) ? rawClips : rawClips && typeof rawClips === "object" ? [rawClips] : undefined;
  requireRule(Array.isArray(list) && list.length > 0, "Provide at least one video clip with crossings");
  requireRule(list.length <= MAX_CLIPS, `A batch can contain at most ${MAX_CLIPS} clips`);
  const batchLabel = typeof body.batch === "string" && body.batch.trim()
    ? label(body.batch, "Batch", 90)
    : `Video batch ${state.version + 1}`;
  const clips: NormalizedClip[] = [];
  let totalCrossings = 0;
  list.forEach((rawClip, clipIndex) => {
    requireRule(rawClip && typeof rawClip === "object" && !Array.isArray(rawClip), `Clip ${clipIndex + 1} must be an object`);
    const clip = rawClip as Record<string, unknown>;
    const clipLabel = label(firstString(clip, ["label", "title", "name", "clip"]) ?? `Clip ${clipIndex + 1}`, "Clip label", 120);
    const source = label(firstString(clip, ["source", "camera", "channel", "feed"]) ?? "Video", "Video source", 90);
    const batch = typeof clip.batch === "string" && clip.batch.trim() ? label(clip.batch, "Batch", 90) : batchLabel;
    const rawCrossings = clip.crossings ?? clip.marks ?? clip.passes;
    const crossings = Array.isArray(rawCrossings) ? rawCrossings : [];
    requireRule(crossings.length > 0, `Clip ${clipLabel} has no crossing marks`);
    requireRule(crossings.length <= MAX_CROSSINGS_PER_CLIP, `A clip can mark at most ${MAX_CROSSINGS_PER_CLIP} crossings`);
    totalCrossings += crossings.length;
    requireRule(totalCrossings <= MAX_CROSSINGS_TOTAL, `A batch can mark at most ${MAX_CROSSINGS_TOTAL} crossings`);
    const seenSeq = new Set<number>();
    const seenOffset = new Set<number>();
    const marks = crossings.map((raw, index) => readCrossing(state, raw, index, seenSeq, seenOffset));
    clips.push({ label: clipLabel, source, batch, crossings: marks });
  });
  return clips;
}

export function previewVideoBatch(state: State, input: unknown) {
  const startingVersion = state.version;
  try {
    const clips = parseVideoBatch(state, input);
    return { version: startingVersion, clips, issues: [] as { line?: number; message: string }[] };
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    return { version: startingVersion, clips: [] as NormalizedClip[], issues: [{ message: error.message }] };
  }
}

export function submitVideoBatch(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  const operator = label(actor, "Operator");
  const drafts = parseVideoBatch(state, input);
  const pool = videoIdPool(state);
  const createdClips: VideoClip[] = [];
  const createdCrossings: CrossingMark[] = [];
  for (const draft of drafts) {
    const clip: VideoClip = {
      id: pool.clip(),
      label: draft.label,
      source: draft.source,
      stage: stage.rule.id,
      submittedBy: operator,
      batch: draft.batch,
      version: state.version + 1,
      crossings: [],
      checks: [],
    };
    for (const draftMark of draft.crossings) {
      const mark: CrossingMark = {
        id: pool.crossing(),
        seq: draftMark.seq,
        atMs: draftMark.atMs,
        ...(draftMark.entrant ? { entrant: draftMark.entrant } : {}),
        ...(draftMark.timeMs !== undefined ? { timeMs: draftMark.timeMs } : {}),
        ...(draftMark.note ? { note: draftMark.note } : {}),
      };
      clip.crossings.push(mark);
      createdCrossings.push(mark);
    }
    state.videoClips.push(clip);
    createdClips.push(clip);
  }
  return {
    clips: createdClips,
    crossings: createdCrossings,
    count: { clips: createdClips.length, crossings: createdCrossings.length },
  };
}

function targetFromInput(state: State, stage: Stage, input: Record<string, unknown>, current?: AttributionTarget) {
  const stageOverride = firstString(input, ["targetStage", "toStage", "stageId"]);
  const targetStage = stageOverride ? stageFor(state, stageOverride) : stage;
  const entrantRaw = firstString(input, ["entrant", "driver"]);
  const entrant = entrantRaw ?? current?.entrant;
  requireRule(entrant, "Entrant is required");
  requireRule(Object.hasOwn(state.entrants, entrant), `Unknown entrant ${entrant}`);
  const lapValue = firstNumber(input, ["lap"]);
  const lap = lapValue === undefined ? current?.lap : integer(lapValue, "Lap", 1, targetStage.rule.laps);
  requireRule(lap !== undefined, "Lap is required");
  const target: AttributionTarget = { stage: targetStage.rule.id, entrant, lap };
  const observationRaw = input.observation ?? input.observationId ?? input.reading ?? input.record;
  if (observationRaw === null || observationRaw === "") {
    if (current?.observationId) target.observationId = undefined;
  } else if (observationRaw !== undefined) {
    const observationId = label(observationRaw, "Observation");
    const observation = observationFor(state, observationId);
    requireRule(observation.stage === target.stage && observation.entrant === entrant && observation.lap === lap,
      "Linked reading must match the attributed stage, entrant and lap");
    target.observationId = observationId;
  } else if (current?.observationId) {
    const inherited = observationFor(state, current.observationId);
    if (inherited.stage === target.stage && inherited.entrant === entrant && inherited.lap === lap) {
      target.observationId = current.observationId;
    }
    // The old reading belongs to the previous lap use; it no longer checks the corrected attribution.
  }
  return target;
}

export function attributeCrossing(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  const operator = label(actor, "Operator");
  const crossingRef = label(firstString(input, ["crossing", "crossingId", "crossingRef", "mark", "crossingMark"]) ?? "",
    "Crossing");
  const { crossing } = findCrossing(state, crossingRef);
  const target = targetFromInput(state, stage, input);
  const reason = label(firstString(input, ["reason", "note", "attributionReason"]) ?? "Crossing attribution",
    "Reason", 500);
  const prior = state.attributions.filter((item) => item.crossingId === crossing.id);
  const effective = prior.find((item) => item.status === "effective") ?? null;
  const pool = videoIdPool(state);
  const attribution: CrossingAttribution = {
    id: pool.attribution(),
    crossingId: crossing.id,
    ...target,
    declaredBy: operator,
    reason,
    status: effective ? "blocked" : "effective",
    version: state.version + 1,
    createdAtVersion: state.version + 1,
    revisions: [],
  };
  state.attributions.push(attribution);
  return {
    attribution,
    crossingId: crossing.id,
    effective: attribution.status === "effective",
    conflictsWith: effective ? effective.id : null,
    effectiveAttribution: effective,
  };
}

export function correctAttribution(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  const operator = label(actor, "Operator");
  const reason = label(firstString(input, ["reason", "correctionReason", "note"]) ?? "Attribution corrected",
    "Correction reason", 500);
  const idRaw = firstString(input, ["id", "attribution", "attributionId"]);
  const crossingRaw = firstString(input, ["crossing", "crossingId", "crossingRef"]);
  let attribution: CrossingAttribution | undefined;
  if (idRaw) {
    attribution = state.attributions.find((item) => item.id === idRaw);
    requireRule(attribution, "Unknown attribution", 404);
  } else if (crossingRaw) {
    const { crossing } = findCrossing(state, crossingRaw);
    attribution = state.attributions.find((item) => item.crossingId === crossing.id && item.status === "effective");
    requireRule(attribution, "Crossing has no effective attribution to correct", 404);
  } else {
    requireRule(false, "Provide an attribution id or crossing id");
  }
  requireRule(attribution!.status === "effective",
    "Only the effective attribution is a live usage position; blocked declarations cannot be corrected");
  const from: AttributionTarget = {
    stage: attribution!.stage, entrant: attribution!.entrant, lap: attribution!.lap,
    ...(attribution!.observationId ? { observationId: attribution!.observationId } : {}),
  };
  const to = targetFromInput(state, stage, input, from);
  requireRule(to.stage !== from.stage || to.entrant !== from.entrant || to.lap !== from.lap
    || (to.observationId ?? null) !== (from.observationId ?? null), "Correction must change the attribution");
  // Every check above runs before mutation, so a failed correction leaves the original usage intact.
  const revision = { version: state.version + 1, by: operator, reason, from, to };
  attribution!.revisions.push(revision);
  attribution!.stage = to.stage;
  attribution!.entrant = to.entrant;
  attribution!.lap = to.lap;
  if (to.observationId) attribution!.observationId = to.observationId;
  else delete attribution!.observationId;
  attribution!.version = state.version + 1;
  return { attribution: attribution!, revision };
}

export function recordClipCheck(state: State, stage: Stage, input: Record<string, unknown>, actor: string) {
  const operator = label(actor, "Operator");
  const clipId = label(firstString(input, ["clip", "clipId", "id"]) ?? "", "Clip");
  const clip = state.videoClips.find((item) => item.id === clipId);
  requireRule(clip, "Unknown video clip", 404);
  const check: VideoCheck = { by: operator, version: state.version + 1 };
  const note = firstString(input, ["note", "comment", "finding"]);
  if (note !== undefined) check.note = label(note, "Check note", 500);
  const result = firstString(input, ["result", "status", "outcome"]);
  if (result !== undefined) check.result = label(result, "Check result", 40);
  clip.checks.push(check);
  return { clip, check, stage: stage.rule.id };
}

function candidateSlots(state: State, entrant: string | undefined, occupancy: Map<string, CrossingAttribution>) {
  if (!entrant) return [];
  const stages = state.stages.filter((item) => item.rule.entrants.includes(entrant)
    || item.starters.includes(entrant)
    || (item.state === "scheduled" && effectiveStarters(state, item).includes(entrant)));
  const slots: CrossingView["slots"] = [];
  for (const item of stages) {
    for (let lap = 1; lap <= item.rule.laps; lap++) {
      slots.push({
        stage: item.rule.id, stageName: item.rule.name, lap,
        occupiedBy: occupancy.get(`${item.rule.id}|${entrant}|${lap}`)?.crossingId ?? null,
      });
    }
  }
  return slots;
}

export function videoBoard(state: State, options: {
  stage?: string; entrant?: string; status?: string; clip?: string; search?: string;
} = {}): VideoBoard {
  if (options.stage) stageFor(state, options.stage);
  const status = options.status;
  requireRule(!status || status === "free" || status === "used", "Video status must be free or used", 400);
  const words = (options.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const occupancy = new Map<string, CrossingAttribution>();
  for (const attribution of state.attributions) {
    if (attribution.status === "effective") {
      occupancy.set(`${attribution.stage}|${attribution.entrant}|${attribution.lap}`, attribution);
    }
  }
  const views: CrossingView[] = [];
  for (const clip of state.videoClips) {
    for (const mark of clip.crossings) {
      const declarations = state.attributions
        .filter((item) => item.crossingId === mark.id)
        .sort((left, right) => left.createdAtVersion - right.createdAtVersion || left.id.localeCompare(right.id));
      const effective = declarations.find((item) => item.status === "effective") ?? null;
      const editions: CrossingView["editions"] = [];
      for (const stage of state.stages) {
        for (const edition of stage.history) {
          for (const row of edition.rows) {
            for (const use of row.crossings ?? []) {
              if (use.crossing !== mark.id) continue;
              editions.push({
                stage: stage.rule.id, stageName: stage.rule.name, number: edition.number,
                version: edition.version, lap: use.lap, attribution: use.attribution,
              });
            }
          }
        }
      }
      const view: CrossingView = {
        ...mark,
        clipId: clip.id, clipLabel: clip.label, source: clip.source,
        submittedBy: clip.submittedBy, batch: clip.batch, clipStage: clip.stage,
        checks: clip.checks,
        status: effective ? "used" : "free",
        effective, declarations, editions,
        slots: candidateSlots(state, mark.entrant ?? effective?.entrant, occupancy),
      };
      views.push(view);
    }
  }
  const matches = (view: CrossingView) => {
    if (options.clip && view.clipId !== options.clip) return false;
    if (status && view.status !== status) return false;
    if (options.entrant) {
      const entrant = options.entrant;
      if (view.entrant !== entrant && view.effective?.entrant !== entrant
        && !view.declarations.some((item) => item.entrant === entrant)) return false;
    }
    if (options.stage) {
      const stageId = options.stage;
      const inStage = view.clipStage === stageId
        || view.declarations.some((item) => item.stage === stageId)
        || view.editions.some((edition) => edition.stage === stageId);
      if (!inStage) return false;
      view.slots = view.slots.filter((slot) => slot.stage === stageId);
    }
    if (words.length) {
      const haystack = [view.id, view.clipId, view.clipLabel, view.source, view.batch, view.submittedBy,
        view.entrant ?? "", view.note ?? "", view.status,
        ...view.declarations.flatMap((item) => [item.id, item.entrant, item.stage, item.reason, item.declaredBy, item.status]),
        ...view.editions.map((edition) => `${edition.stage} ${edition.number}`)]
        .join(" ").toLowerCase();
      if (!words.every((word) => haystack.includes(word))) return false;
    }
    return true;
  };
  const matched = views.filter(matches);
  const clips: ClipView[] = [];
  for (const clip of state.videoClips) {
    const crossings = matched.filter((view) => view.clipId === clip.id);
    if (crossings.length) clips.push({ ...clip, crossings });
  }
  const availability: AvailabilityRow[] = matched.filter((view) => view.status === "free").map((view) => ({
    crossingId: view.id, clipId: view.clipId, clipLabel: view.clipLabel, seq: view.seq,
    atMs: view.atMs, entrant: view.entrant ?? null, slots: view.slots,
  }));
  const totals = {
    clips: state.videoClips.length,
    crossings: views.length,
    free: views.filter((view) => view.status === "free").length,
    used: views.filter((view) => view.status === "used").length,
    effectiveAttributions: state.attributions.filter((item) => item.status === "effective").length,
    blockedDeclarations: state.attributions.filter((item) => item.status === "blocked").length,
    checks: state.videoClips.reduce((sum, clip) => sum + clip.checks.length, 0),
  };
  return {
    version: state.version,
    filters: {
      ...(options.stage ? { stage: options.stage } : {}),
      ...(options.entrant ? { entrant: options.entrant } : {}),
      ...(status ? { status: status as BoardStatus } : {}),
      ...(options.clip ? { clip: options.clip } : {}),
      ...(options.search ? { search: options.search } : {}),
    },
    totals,
    match: {
      clips: clips.length, crossings: matched.length,
      free: matched.filter((view) => view.status === "free").length,
      used: matched.filter((view) => view.status === "used").length,
    },
    clips,
    crossings: matched,
    availability,
  };
}
