import { make, table } from "./report-view.js";

let meet;
let fullBoard;
let boardRequest = 0;

const $ = (id) => document.getElementById(id);
const esc = (value) => value ?? "—";
const seconds = (ms) => (ms == null ? "—" : `${(ms / 1000).toFixed(3)} s`);

async function api(path, body) {
  const response = await fetch(path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  const value = await response.json();
  if (!response.ok) {
    const error = new Error(value.error ?? `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return value;
}

async function refreshMeet() {
  meet = await api("/api/meet");
  return meet;
}

function stageOptions(selected = "") {
  return meet.stages.map((stage) => [stage.rule.id, `${stage.rule.id} · ${stage.rule.name} (${stage.state})`]);
}

function fillSelect(select, options, keep) {
  const previous = keep ? select.value : "";
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  if (previous && [...select.options].some((option) => option.value === previous)) select.value = previous;
}

function populateStaticControls() {
  fillSelect($("board-filter").elements.stage, [["", "All stages"], ...stageOptions()]);
  fillSelect($("board-filter").elements.entrant, [["", "All entrants"],
    ...Object.entries(meet.entrants).map(([id, name]) => [id, `${id} · ${name}`])]);
  fillSelect($("batch-form").elements.stage, stageOptions());
  fillSelect($("attribute-form").elements.stage, stageOptions());
  fillSelect($("correct-form").elements.stage, stageOptions());
  for (const formId of ["attribute-form", "correct-form"]) {
    fillSelect($(formId).elements.entrant,
      Object.entries(meet.entrants).map(([id, name]) => [id, `${id} · ${name}`]));
  }
  syncLapMax($("attribute-form"));
  syncLapMax($("correct-form"));
}

function syncLapMax(form) {
  const stageId = form.elements.stage.value;
  const stage = meet.stages.find((item) => item.rule.id === stageId);
  if (stage) form.elements.lap.max = stage.rule.laps;
}

function populateBoardControls() {
  const crossings = fullBoard.crossings;
  fillSelect($("attribute-form").elements.crossing,
    crossings.map((view) => [view.id, `${view.id} · ${view.clipId} #${view.seq} @${seconds(view.atMs)}`
      + `${view.entrant ? ` · ${view.entrant}` : ""} [${view.status}]`]));
  const effective = crossings.flatMap((view) => view.effective ? [view.effective] : []);
  fillSelect($("correct-form").elements.id,
    effective.map((item) => [item.id, `${item.id} · ${item.crossingId} → ${item.stage}/${item.entrant} lap ${item.lap}`]));
  fillSelect($("recheck-form").elements.clip,
    fullBoard.clips.map((clip) => [clip.id, `${clip.id} · ${clip.label} (${clip.submittedBy})`]));
}

function crossingRows(views) {
  return views.map((view) => [
    view.id, view.seq, seconds(view.atMs), esc(view.entrant),
    view.timeMs != null ? `${view.timeMs} ms` : "—", view.status,
    view.effective ? `${view.effective.id}: ${view.effective.stage} ${view.effective.entrant} L${view.effective.lap}`
      + (view.effective.observationId ? ` · reading ${view.effective.observationId}` : "") : "—",
    view.declarations.map((item) => `${item.id} ${item.status} → ${item.stage}/${item.entrant} L${item.lap} (${item.declaredBy})`).join("; ") || "—",
    view.editions.map((edition) => `${edition.stage} #${edition.number} L${edition.lap} v${edition.version}`).join("; ") || "—",
  ]);
}

function renderBoard(board) {
  const summary = board.totals;
  $("board-summary").textContent =
    `Ledger at version ${board.version}: ${summary.clips} clips · ${summary.crossings} crossings · `
    + `${summary.free} free · ${summary.used} with an effective use · ${summary.effectiveAttributions} effective attributions · `
    + `${summary.blockedDeclarations} blocked duplicate declarations · ${summary.checks} rechecks. `
    + `Showing ${board.match.crossings} crossings in this view.`;
  const box = $("board");
  box.replaceChildren();
  for (const clip of board.clips) {
    box.append(table(
      `${clip.id} · ${clip.label} — ${clip.source} · batch “${clip.batch}” · submitted by ${clip.submittedBy}`,
      ["Crossing", "Order", "Clip offset", "Identified", "Read time", "Status", "Effective use", "Declarations", "Published editions"],
      crossingRows(clip.crossings),
    ));
  }
  box.append(table(
    "Crossings still available for a lap",
    ["Crossing", "Clip", "Offset", "Identified", "Possible lap uses (current occupant)"],
    board.availability.map((row) => [
      row.crossingId, row.clipId, seconds(row.atMs), esc(row.entrant),
      row.slots.map((slot) => `${slot.stage} L${slot.lap}${slot.occupiedBy ? ` → ${slot.occupiedBy}` : " (open)"}`).join("; ")
        || "No roster slot for the identified entrant",
    ]),
  ));
  const blocked = fullBoard.crossings.flatMap((view) =>
    view.declarations.filter((item) => item.status === "blocked").map((item) => [
      item.id, item.crossingId, `${item.stage}/${item.entrant} L${item.lap}`, item.declaredBy,
      item.reason, view.effective?.id ?? "—",
    ]));
  box.append(table("Blocked duplicate declarations — one crossing, at most one effective basis",
    ["Attribution", "Crossing", "Declared use", "Declared by", "Reason", "Winning attribution"], blocked));
  const checks = fullBoard.clips.flatMap((clip) => clip.checks.map((check) => [
    clip.id, check.by, `v${check.version}`, esc(check.result), esc(check.note),
  ]));
  box.append(table("Clip recheck history", ["Clip", "Reviewer", "Version", "Result", "Note"], checks));
}

async function loadFilteredBoard() {
  const form = $("board-filter");
  const params = new URLSearchParams();
  for (const [key, value] of new FormData(form)) {
    if (value) params.set(key, value);
  }
  const request = ++boardRequest;
  const board = await api(`/api/operations/video${params.size ? `?${params}` : ""}`);
  if (request === boardRequest) renderBoard(board);
}

async function refreshAll() {
  await refreshMeet();
  populateStaticControls();
  fullBoard = await api("/api/operations/video");
  populateBoardControls();
  await loadFilteredBoard();
}

function status(el, message, isError = false) {
  el.textContent = message;
  el.style.color = isError ? "#8a2208" : "";
}

async function submitCommand(form, kind, build, statusEl) {
  if (!meet) await refreshMeet();
  const payload = build();
  try {
    const reply = await api("/api/commands", {
      method: "POST", body: JSON.stringify({ kind, baseVersion: meet.version, ...payload }),
    });
    await refreshAll();
    status(statusEl, `Recorded (meet version ${reply.version}).`);
    return reply;
  } catch (error) {
    if (error.status === 409) {
      await refreshAll().catch(() => {});
      status(statusEl, "State changed by another post; board reloaded — please retry.", true);
    } else {
      status(statusEl, error.message, true);
    }
    throw error;
  }
}

$("board-filter").addEventListener("submit", (event) => {
  event.preventDefault();
  loadFilteredBoard().catch((error) => status($("board-summary"), error.message, true));
});
$("board-filter").elements.stage.addEventListener("change", () => {});

$("batch-form").addEventListener("input", () => { $("batch-result").replaceChildren(); });
$("preview-batch").addEventListener("click", async () => {
  const form = $("batch-form");
  let crossings;
  try {
    crossings = JSON.parse(form.elements.crossings.value);
    if (!Array.isArray(crossings)) throw new Error("Crossings JSON must be an array");
  } catch (error) {
    status($("batch-status"), `Crossings JSON is invalid: ${error.message}`, true);
    return;
  }
  const data = Object.fromEntries(new FormData(form));
  const payload = {
    stage: data.stage, actor: data.actor, batch: data.batch || undefined,
    clips: [{ label: data.label, source: data.source, batch: data.batch || undefined, crossings }],
  };
  try {
    const report = await api("/api/video/preview", payload);
    if (report.issues.length) {
      status($("batch-status"), report.issues.map((issue) => issue.message).join(" "), true);
      $("batch-result").replaceChildren();
    } else {
      status($("batch-status"), `${report.clips.length} clip(s), ${report.clips.reduce((n, c) => n + c.crossings.length, 0)} crossing(s) passed validation against version ${report.version}.`);
      $("batch-result").replaceChildren(table("Checked batch",
        ["Clip", "Source", "Order", "Offset", "Entrant", "Read time"],
        report.clips.flatMap((clip) => clip.crossings.map((mark) => [
          clip.label, clip.source, mark.seq, seconds(mark.atMs), esc(mark.entrant),
          mark.timeMs != null ? `${mark.timeMs} ms` : "—",
        ]))));
    }
  } catch (error) {
    status($("batch-status"), error.message, true);
  }
});

$("batch-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = $("batch-form");
  let crossings;
  try {
    crossings = JSON.parse(form.elements.crossings.value);
    if (!Array.isArray(crossings)) throw new Error("Crossings JSON must be an array");
  } catch (error) {
    status($("batch-status"), `Crossings JSON is invalid: ${error.message}`, true);
    return;
  }
  const data = Object.fromEntries(new FormData(form));
  const payload = {
    stage: data.stage, actor: data.actor,
    clips: [{ label: data.label, source: data.source, batch: data.batch || undefined, crossings }],
  };
  try {
    const reply = await submitCommand(form, "submit-video", () => payload, $("batch-status"));
    const created = reply.result;
    $("batch-result").replaceChildren(table("Saved batch",
      ["Clip", "Clip ID", "Crossing IDs"],
      created.clips.map((clip) => [
        clip.label, clip.id, clip.crossings.map((mark) => mark.id).join(", "),
      ])));
    status($("batch-status"), `Saved ${created.count.clips} clip(s) with ${created.count.crossings} crossings at version ${reply.version}.`);
  } catch { /* error already surfaced */ }
});

for (const formId of ["attribute-form", "correct-form"]) {
  const form = $(formId);
  form.elements.stage.addEventListener("change", () => syncLapMax(form));
  form.elements.entrant.addEventListener("change", () => {});
}

$("attribute-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = $("attribute-form");
  const data = Object.fromEntries(new FormData(form));
  const payload = {
    crossing: data.crossing, stage: data.stage, entrant: data.entrant,
    lap: Number(data.lap), reason: data.reason, actor: data.actor,
    ...(data.observation ? { observation: data.observation.trim() } : {}),
  };
  try {
    const reply = await submitCommand(form, "attribute-crossing", () => payload, $("attribute-status"));
    status($("attribute-status"), reply.result.effective
      ? `${reply.result.attribution.id} is the effective basis for ${reply.result.crossingId}.`
      : `${reply.result.attribution.id} recorded as blocked; ${reply.result.conflictsWith} remains the effective basis for ${reply.result.crossingId}.`);
  } catch { /* surfaced */ }
});

$("correct-form").elements.id.addEventListener("change", () => {
  const selected = fullBoard.crossings.flatMap((view) => view.effective ? [view.effective] : [])
    .find((item) => item.id === $("correct-form").elements.id.value);
  if (!selected) return;
  const form = $("correct-form");
  form.elements.stage.value = selected.stage;
  syncLapMax(form);
  form.elements.entrant.value = selected.entrant;
  form.elements.lap.value = selected.lap;
});

$("correct-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = $("correct-form");
  const data = Object.fromEntries(new FormData(form));
  const payload = {
    id: data.id, stage: data.stage, entrant: data.entrant, lap: Number(data.lap),
    reason: data.reason, actor: data.actor,
  };
  try {
    const reply = await submitCommand(form, "correct-attribution", () => payload, $("correct-status"));
    const revision = reply.result.revision;
    status($("correct-status"),
      `Corrected ${reply.result.attribution.id}: ${revision.from.stage}/${revision.from.entrant} L${revision.from.lap} → `
      + `${revision.to.stage}/${revision.to.entrant} L${revision.to.lap}. Earlier editions keep their original crossing references.`);
  } catch { /* surfaced */ }
});

$("recheck-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = $("recheck-form");
  const data = Object.fromEntries(new FormData(form));
  const clip = fullBoard.clips.find((item) => item.id === data.clip);
  const payload = { clip: data.clip, actor: data.actor, result: data.result, ...(data.note ? { note: data.note } : {}) };
  try {
    await submitCommand(form, "recheck-video", () => ({ ...payload, stage: clip?.stage ?? meet.stages[0].rule.id }),
      $("recheck-status"));
    status($("recheck-status"), `Recheck recorded for ${data.clip}.`);
  } catch { /* surfaced */ }
});

refreshAll().catch((error) => status($("board-summary"), error.message, true));
