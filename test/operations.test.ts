import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/http/server.ts";
import { Journal } from "../src/journal/store.ts";
import { sample } from "../src/tournament/sample.ts";

async function session(context, journal = new Journal(sample())) {
  const app = createApp(journal);
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  context.after(() => new Promise<void>((resolve, reject) => app.close((error) => error ? reject(error) : resolve())));
  const address = app.address();
  assert(address && typeof address === "object");
  const root = `http://127.0.0.1:${address.port}`;
  async function load(path, expected = 200, body?: unknown) {
    const response = await fetch(root + path, body === undefined ? undefined : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    assert.equal(response.status, expected, `${path} returned ${response.status}`);
    if (response.headers.get("content-type")?.includes("application/json")) return response.json();
    return response.text();
  }
  return { journal, load };
}

test("official split and printed edition preserve earlier evidence while a live appeal changes rank", async (context) => {
  const { load, journal } = await session(context);
  const original = await load("/api/operations/publication?stage=heat&edition=1");
  const old = original.edition.rows.find((row) => row.entrant === "D05");
  const actor = "Timing Unit 1";
  const command = (kind, extra, who = actor) =>
    journal.submit({ stage: "heat", baseVersion: journal.read().version, kind, actor: who, ...extra }).result;
  const record = command("observe", { entrant: "D05", lap: 1, ms: 49000, role: "supplement", source: "Review" });
  command("verify", { id: record.id }, "Timing Unit 2");
  const appeal = command("appeal", {
    entrant: "D05", claim: "lap", original: old.evidence[0], replacement: record.id, reason: "Reconcile recorded laps",
  });
  command("decide", { id: appeal.id, outcome: "accepted", reason: "Verified recording" }, "Jury");
  const live = await load("/api/reports/laps?stage=heat&mode=live");
  const published = await load("/api/reports/laps?stage=heat&mode=official&edition=1");
  assert.equal(live.laps[0].values.find((row) => row.entrant === "D05").record, record.id);
  assert.equal(published.laps[0].values.find((row) => row.entrant === "D05").record, old.evidence[0]);
  const trail = await load("/api/reports/evidence?stage=heat&entrant=D05&lap=1");
  assert.equal(trail.records.find((item) => item.item.id === old.evidence[0]).publications[0].used, true);
  assert.equal(trail.records.find((item) => item.item.id === record.id).role, "effective");
  const comparison = await load("/api/reports/editions?stage=heat&before=1&after=live");
  assert.deepEqual(comparison.gainedQualification, ["D05"]);
  assert.equal((await load("/api/operations/publication?stage=heat&edition=1")).edition.rows[3].evidence[0], old.evidence[0]);
  assert.match(await load("/results"), /Official race results/);
});

test("timing sheet import is atomic and staged readings remain unverified on reopening", async (context) => {
  const folder = mkdtempSync(join(tmpdir(), "scoreappeal-operations-"));
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const target = join(folder, "meet.json");
  const { load, journal } = await session(context, new Journal(sample(), target));
  const state = journal.read();
  const header = "entrant,lap,ms,source,role";
  const good = ["K02,1,39900,Loop One,primary", 'K02,2,39910,"Loop, second",primary'];
  const draft = { stage: "plate", actor: "Recorder X", sheet: [header, ...good, good[0]].join("\r\n") };
  const invalid = await load("/api/timing-sheet/preview", 200, draft);
  assert.equal(invalid.rows.length, 2);
  assert.equal(invalid.issues[0].line, 4);
  await load("/api/timing-sheet/import", 422, { ...draft, baseVersion: state.version });
  assert.equal(journal.read().version, state.version);
  draft.sheet = [header, ...good].join("\r\n");
  const save = await load("/api/timing-sheet/import", 201, { ...draft, baseVersion: state.version });
  assert.equal(save.after, state.version + 2);
  assert.equal(save.records[1].source, "Loop, second");
  await load("/api/timing-sheet/import", 409, { ...draft, baseVersion: state.version });
  const evidence = new Journal(sample(), target).read().observations.filter((item) => item.stage === "plate");
  assert.equal(evidence.length, 2);
  assert.ok(evidence.every((item) => !item.verifier));
  const coverage = await load("/api/operations/coverage?stage=plate");
  assert.equal(coverage.totals.unverified, 2);
});

test("briefing lifecycle and simultaneous penalty scenarios keep the official race intact", async (context) => {
  const { load, journal } = await session(context);
  const before = journal.read();
  const fields = { stage: "semi", actor: "Steward A" };
  const send = (kind, data = {}) => load("/api/commands", 200, { kind,
    baseVersion: journal.read().version, ...fields, ...data });
  const posted = await send("post-briefing", { facility: "grid", title: "Marshal desk", message: "Check the marked gate." });
  await load("/api/commands", 422, {
    ...fields, actor: "Steward B", kind: "retire-briefing", id: posted.result.id,
    reason: "Wrong author", baseVersion: journal.read().version,
  });
  await send("retire-briefing", { id: posted.result.id, reason: "Desk reopened" });
  const notices = await load("/api/operations/briefings?stage=semi&status=retired");
  assert.equal(notices.active, 0);
  assert.equal(notices.items[0].retired.reason, "Desk reopened");
  const bench = await load("/api/operations/scenarios", 200, {
    stage: "semi", trials: [{ name: "First", entrant: "B07", code: "unsafe-release" },
      { name: "Second", entrant: "A12", code: "track-limit" }],
  });
  assert.equal(bench.scenarios.length, 2);
  assert.deepEqual(journal.read().stages, before.stages);
  assert.deepEqual(journal.read().penalties, before.penalties);
  const work = await load("/api/operations/readiness?stage=final");
  assert.equal(work.mayStart, true);
  assert.equal(work.mayPublish, false);
  const penalties = await load("/api/reports/penalties?stage=semi&code=track-limit");
  assert.equal(penalties.totals.effectiveMs, 4000);
  assert.match(await load("/stewards"), /Stage checks/);
});
