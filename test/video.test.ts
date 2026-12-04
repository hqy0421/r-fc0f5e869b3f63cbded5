import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/http/server.ts";
import { Journal } from "../src/journal/store.ts";
import { sample } from "../src/tournament/sample.ts";
import { overview } from "../src/tournament/stages.ts";
import { videoBoard, parseVideoBatch } from "../src/evidence/video.ts";
import { integrityReport } from "../src/journal/integrity.ts";

function lab() {
  const journal = new Journal(sample());
  const read = () => journal.read();
  const send = (stage: string, kind: string, actor: string, data: Record<string, unknown> = {}) =>
    journal.submit({ kind, stage, actor, baseVersion: read().version, ...data }).result as any;
  const heat = () => overview(read()).stages.find((item) => item.rule.id === "heat")!;
  const d05Edition2 = () => heat().history.find((edition) => edition.number === 2);
  return { journal, read, send, heat, d05Edition2 };
}

const d05Batch = () => ({
  stage: "heat",
  actor: "Video Post A",
  batch: "Morning line cameras",
  clips: [{
    label: "Harbor line camera · feed 3",
    source: "Review camera 3",
    batch: "Morning line cameras",
    crossings: [
      { atMs: 48000, entrant: "D05", timeMs: 53000, note: "First pass" },
      { atMs: 101000, entrant: "D05", timeMs: 53000, note: "Second pass" },
    ],
  }],
});

test("one clip can hold two distinguishable D05 crossings and the board lists usable laps", () => {
  const { read, send } = lab();
  const saved = send("heat", "submit-video", "Video Post A", d05Batch());
  assert.equal(saved.clips.length, 1);
  assert.equal(saved.count.crossings, 2);
  const [first, second] = saved.crossings;
  assert.equal(first.id, "X1");
  assert.equal(second.id, "X2");
  assert.equal(first.seq, 1);
  assert.equal(second.seq, 2);
  assert.equal(first.atMs, 48000);
  assert.equal(second.atMs, 101000);
  assert.equal(saved.clips[0].submittedBy, "Video Post A");

  const board = videoBoard(read());
  assert.equal(board.totals.clips, 1);
  assert.equal(board.totals.crossings, 2);
  assert.equal(board.totals.free, 2);
  const d05Slots = board.availability[0].slots.map((slot) => `${slot.stage}#${slot.lap}`);
  assert.deepEqual(d05Slots, ["heat#1", "heat#2"]);
  assert.equal(board.crossings[0].clipLabel, "Harbor line camera · feed 3");

  // The same clip cannot register two crossings at one indistinguishable offset.
  const before = read().version;
  assert.throws(() => send("heat", "submit-video", "Video Post B", {
    clips: [{ label: "Bad clip", source: "Cam", crossings: [{ atMs: 9000, entrant: "D05" }, { atMs: 9000, entrant: "D05" }] }],
  }), /distinct position|told apart/);
  assert.equal(read().version, before);
  assert.throws(() => parseVideoBatch(read(), {
    clips: [{ label: "Bad driver", source: "Cam", crossings: [{ atMs: 1, entrant: "ZZ9" }] }],
  }), /Unknown entrant ZZ9/);
});

test("each crossing is attributed to a lap; a later cross-stage declaration stays blocked with one effective basis", () => {
  const { read, send, heat } = lab();
  send("heat", "submit-video", "Video Post A", d05Batch());
  const d05 = heat().official!.rows.find((row) => row.entrant === "D05")!;
  const lap1Reading = d05.evidence[0];
  const lap2Reading = d05.evidence[1];

  const first = send("heat", "attribute-crossing", "Referee Chen", {
    crossing: "X1", entrant: "D05", lap: 1, observation: lap1Reading,
    reason: "Early pass matches D05 lap 1 split",
  });
  assert.equal(first.attribution.id, "AT1");
  assert.equal(first.effective, true);
  assert.equal(first.conflictsWith, null);
  const second = send("heat", "attribute", "Referee Chen", {
    crossing: "X2", entrant: "D05", lap: 2, observation: lap2Reading,
    reason: "Late pass matches D05 lap 2 split",
  });
  assert.equal(second.attribution.id, "AT2");
  assert.equal(second.effective, true);

  // Same crossing declared again from another stage/post.
  const duplicate = send("plate", "declare-crossing", "Video Post B", {
    crossingId: "X1", entrant: "D05", lap: 1, reason: "Same clip re-submitted by the plate desk",
  });
  assert.equal(duplicate.effective, false);
  assert.equal(duplicate.conflictsWith, "AT1");
  assert.equal(duplicate.attribution.status, "blocked");
  assert.equal(duplicate.attribution.stage, "plate");

  const board = videoBoard(read());
  const x1 = board.crossings.find((view) => view.id === "X1")!;
  assert.equal(x1.status, "used");
  assert.equal(x1.effective!.id, "AT1");
  assert.equal(x1.declarations.length, 2);
  assert.deepEqual(x1.declarations.map((item) => item.status).sort(), ["blocked", "effective"]);
  assert.equal(board.totals.effectiveAttributions, 2);
  assert.equal(board.totals.blockedDeclarations, 1);

  // The stage filter still surfaces the cross-stage declaration for X1.
  const heatBoard = videoBoard(read(), { stage: "heat" });
  assert.ok(heatBoard.crossings.some((view) => view.id === "X1"));
  const plateBoard = videoBoard(read(), { stage: "plate" });
  assert.ok(plateBoard.crossings.some((view) => view.id === "X1"));
  assert.equal(plateBoard.crossings[0].effective?.stage, "heat");

  // The evidence trail for D05 lap 1 now points at X1.
  const trail = videoBoard(read(), { entrant: "D05" });
  assert.equal(trail.match.crossings, 2);
});

test("failed correction leaves the original use; successful correction moves it and editions preserve the old crossing", async (context) => {
  const folder = mkdtempSync(join(tmpdir(), "scoreappeal-video-"));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, "meet.json");
  const journal = new Journal(sample(), file);
  const read = () => journal.read();
  const send = (stage: string, kind: string, actor: string, data: Record<string, unknown> = {}) =>
    journal.submit({ kind, stage, actor, baseVersion: read().version, ...data }).result as any;

  send("heat", "submit-video", "Video Post A", d05Batch());
  const heatView = () => overview(read()).stages.find((item) => item.rule.id === "heat")!;
  const d05Row = () => heatView().official!.rows.find((row) => row.entrant === "D05")!;
  const lap1Reading = d05Row().evidence[0];
  const lap2Reading = d05Row().evidence[1];
  send("heat", "attribute-crossing", "Referee Chen", { crossing: "X1", entrant: "D05", lap: 1, observation: lap1Reading, reason: "Lap 1" });
  send("heat", "attribute-crossing", "Referee Chen", { crossing: "X2", entrant: "D05", lap: 2, observation: lap2Reading, reason: "Lap 2" });
  send("heat", "publish", "Results Desk", { reason: "Video crossing attributions recorded" });
  const edition2 = heatView().history.at(-1)!;
  assert.equal(edition2.number, 2);
  assert.deepEqual(edition2.rows.find((row) => row.entrant === "D05")!.crossings,
    [
      { lap: 1, crossing: "X1", attribution: "AT1" },
      { lap: 2, crossing: "X2", attribution: "AT2" },
    ]);

  // Correction with an out-of-range lap fails atomically.
  const versionBeforeFail = read().version;
  assert.throws(() => send("heat", "correct-attribution", "Jury Video", {
    id: "AT1", entrant: "D05", lap: 3, reason: "Try impossible lap",
  }), /between 1 and 2/);
  assert.equal(read().version, versionBeforeFail);
  let at1 = read().attributions.find((item) => item.id === "AT1")!;
  assert.equal(at1.lap, 1);
  assert.equal(at1.stage, "heat");
  assert.deepEqual(at1.revisions, []);

  // Correction with a reading that does not match the target lap also fails.
  assert.throws(() => send("heat", "correct-attribute", "Jury Video", {
    id: "AT1", entrant: "D05", lap: 1, observation: lap2Reading, reason: "Wrong link",
  }), /Linked reading must match/);
  assert.equal(read().version, versionBeforeFail);

  // Successful correction reverses the two assignments.
  const corrected = send("heat", "correct-attribution", "Jury Video", {
    id: "AT1", entrant: "D05", lap: 2, reason: "The two passes were reviewed in reverse order",
  });
  assert.equal(corrected.attribution.lap, 2);
  assert.equal(corrected.revision.from.lap, 1);
  assert.equal(corrected.revision.to.lap, 2);
  at1 = read().attributions.find((item) => item.id === "AT1")!;
  assert.equal(at1.revisions.length, 1);
  assert.equal(at1.revisions[0].by, "Jury Video");
  // The link to the old lap-1 reading is not carried onto the corrected lap-2 use.
  assert.equal(at1.observationId, undefined);
  const audit = integrityReport(read());
  assert.equal(audit.totals.errors, 0, JSON.stringify(audit.issues.map((issue) => issue.message)));

  // Live projection now places X1 on lap 2, while published edition 2 still says lap 1 / X1.
  const liveD05 = heatView().live.rows.find((row) => row.entrant === "D05")!;
  assert.deepEqual(liveD05.crossings.map((use) => [use.lap, use.crossing]), [[2, "X1"], [2, "X2"]]);
  const published2 = heatView().history.find((edition) => edition.number === 2)!;
  assert.deepEqual(published2.rows.find((row) => row.entrant === "D05")!.crossings,
    [
      { lap: 1, crossing: "X1", attribution: "AT1" },
      { lap: 2, crossing: "X2", attribution: "AT2" },
    ]);

  // Reloading the durable snapshot keeps the ledger and the correction history.
  const reloaded = new Journal(sample(), file).read();
  assert.equal(reloaded.videoClips.length, 1);
  assert.equal(reloaded.attributions.length, 2);
  assert.equal(reloaded.attributions.find((item) => item.id === "AT1")!.lap, 2);
  const board = videoBoard(reloaded);
  assert.equal(board.crossings.find((view) => view.id === "X1")!.effective!.lap, 2);

  // A snapshot written before the video ledger loads with an empty board.
  const oldShape = JSON.parse(JSON.stringify(read()));
  delete oldShape.videoClips;
  delete oldShape.attributions;
  const oldFile = join(folder, "old-meet.json");
  writeFileSync(oldFile, JSON.stringify(oldShape));
  const oldJournal = new Journal(sample(), oldFile);
  assert.equal(videoBoard(oldJournal.read()).totals.crossings, 0);
});

test("clip rechecks are recorded per batch post and the HTTP surface serves the board and aliases", async (context) => {
  const app = createApp();
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  context.after(() => new Promise<void>((resolve, reject) => app.close((error) => error ? reject(error) : resolve())));
  const address = app.address();
  assert(address && typeof address === "object");
  const root = `http://127.0.0.1:${address.port}`;
  const post = async (path: string, body: unknown, expected = 200) => {
    const response = await fetch(root + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, expected, `${path} returned ${response.status}: ${text}`);
    return JSON.parse(text);
  };
  const get = async (path: string) => (await fetch(root + path)).json();

  const meetBefore = await get("/api/meet");
  const batch = await post("/api/commands", {
    kind: "submit-videos", stage: "heat", actor: "Video Post A", baseVersion: meetBefore.version,
    ...d05Batch(),
  });
  assert.equal(batch.version, meetBefore.version + 1);
  const clipId = batch.result.clips[0].id;
  assert.equal(clipId, "V1");

  // Preview reports a validation issue without writing.
  const preview = await post("/api/video/preview", {
    stage: "heat", actor: "Video Post A",
    clips: [{ label: "Bad", source: "Cam", crossings: [{ atMs: 1 }, { atMs: 1 }] }],
  });
  assert.equal(preview.issues.length, 1);

  // Dedicated REST alias for attribution.
  const attr = await post("/api/video/attributions", {
    crossing: "X1", stage: "heat", entrant: "D05", lap: 1, reason: "HTTP attribution", actor: "Referee Web",
  });
  assert.equal(attr.result.attribution.id, "AT1");
  assert.equal(attr.result.effective, true);

  // Recheck through the alias command path.
  const recheck = await post("/api/commands", {
    kind: "recheck-video", stage: "heat", actor: "Video Supervisor", baseVersion: attr.version,
    clip: clipId, result: "confirmed", note: "Reviewed against loop",
  });
  assert.equal(recheck.result.check.by, "Video Supervisor");

  const board = await get("/api/operations/video?stage=heat&entrant=D05");
  assert.equal(board.totals.clips, 1);
  assert.equal(board.totals.checks, 1);
  const x1 = board.crossings.find((view: any) => view.id === "X1");
  assert.equal(x1.effective.id, "AT1");
  assert.equal(x1.checks.length, 1);
  const reportsBoard = await get("/api/reports/video?status=used");
  assert.equal(reportsBoard.match.crossings, 1);
  assert.equal(reportsBoard.crossings[0].id, "X1");

  // Alternate board route names serve the same availability view.
  for (const path of ["/api/video", "/api/video/board", "/api/operations/video-crossings", "/api/operations/crossings"]) {
    const aliasBoard = await get(path);
    assert.equal(aliasBoard.totals.crossings, 2, `${path} should list both crossings`);
  }
  const aliasReports = await get("/api/reports/video-crossings?stage=heat");
  assert.equal(aliasReports.totals.crossings, 2);
  assert.equal((await get("/api/reports/crossings?status=used")).match.crossings, 1);

  // The batch write alias accepts the same payload without a caller baseVersion.
  const aliasBatch = await post("/api/video/batch", {
    stage: "heat", actor: "Video Post B", batch: "Alias desk",
    clips: [{ label: "Alias cam", source: "Cam", crossings: [{ atMs: 5000, entrant: "D05" }] }],
  });
  assert.equal(aliasBatch.result.clips[0].id, "V2");
  assert.equal(aliasBatch.result.crossings[0].id, "X3");

  // Stale base version is rejected with 409 on a video command too.
  const stale = await fetch(root + "/api/commands", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "attribute-crossing", stage: "heat", actor: "X", baseVersion: meetBefore.version,
      crossing: "X2", entrant: "D05", lap: 2, reason: "stale" }),
  });
  assert.equal(stale.status, 409);

  // The workbench page and its script are served.
  const html = await (await fetch(root + "/video")).text();
  assert.match(html, /Video crossings and attribution/);
  const js = await (await fetch(root + "/video.js")).text();
  assert.match(js, /api\/operations\/video/);
  assert.match(await (await fetch(root + "/")).text(), /\/video/);

  // Ledger audit now covers the video ledger without errors for this consistent state.
  const audit = await get("/api/operations/audit?stage=heat");
  assert.equal(audit.totals.errors, 0, JSON.stringify(audit.issues));
  assert.equal(audit.totals.crossings, 3);
  assert.equal(audit.totals.videos, 2);
});
