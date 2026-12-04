import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createApp } from "../src/http/server.ts";
import { Journal } from "../src/journal/store.ts";
import { sample } from "../src/tournament/sample.ts";
import { overview } from "../src/tournament/stages.ts";

function session(journal = new Journal(sample())) {
  const read = (id: string) => overview(journal.read()).stages.find((item) => item.rule.id === id)!;
  const send = (stage: string, kind: string, actor: string, data = {}) =>
    journal.submit({ kind, stage, actor, baseVersion: journal.read().version, ...data }).result as any;
  function evidence(stage: string, entrant: string, lap: number, ms: number, role = "supplement") {
    const item = send(stage, "observe", "Timing A", { entrant, lap, ms, role, source: "Review camera" });
    send(stage, "verify", "Timing B", { id: item.id });
    return item.id;
  }
  return { journal, read, send, evidence };
}

test("independent verification and no duplicate primary", () => {
  const { read, send } = session();
  const reading = { entrant: "K02", lap: 1, ms: 39900, role: "primary", source: "Loop 1" };
  const item = send("plate", "observe", "Timing C", reading);
  assert.throws(() => send("plate", "verify", "timing c", { id: item.id }), /independent/);
  assert.throws(() => send("plate", "observe", "Timing D", reading), /already has primary/);
  assert.deepEqual(read("plate").live.rows.find((row) => row.entrant === "K02")!.missing, [1, 2]);
  send("plate", "verify", "Timing D", { id: item.id });
  assert.deepEqual(read("plate").live.rows.find((row) => row.entrant === "K02")!.missing, [2]);
  assert.throws(() => send("plate", "publish", "Results", { reason: "Finish" }), /Every starter/);
});

test("equal total uses fastest lap; acceptance alone leaves official stage frozen", () => {
  const { read, send, evidence } = session();
  const heat = read("heat");
  assert.deepEqual(heat.official!.rows.slice(0, 2).map(({ entrant, totalMs, bestMs }) => [entrant, totalMs, bestMs]),
    [["B07", 102000, 50800], ["A12", 102000, 51000]]);
  const original = heat.official!.rows.find((row) => row.entrant === "D05")!.evidence[0];
  const wrong = evidence("heat", "D05", 2, 49000);
  const replacement = evidence("heat", "D05", 1, 49000);
  const fields = { entrant: "D05", claim: "lap", original, reason: "Video confirmed lap" };
  assert.throws(() => send("heat", "appeal", "Entry desk", { ...fields, replacement: wrong }), /same lap/);
  const appeal = send("heat", "appeal", "Entry desk", { ...fields, replacement });
  assert.throws(() => send("heat", "decide", "Entry desk", { id: appeal.id, outcome: "accepted", reason: "Check" }), /independent/);
  send("heat", "decide", "Jury", { id: appeal.id, outcome: "accepted", reason: "Verified camera" });
  assert.deepEqual(read("heat").live.advance, ["D05", "B07", "A12"]);
  assert.deepEqual(read("heat").official!.advance, ["B07", "A12", "C21"]);
  const semi = read("semi");
  send("heat", "publish", "Results", { reason: "Corrected timing" });
  assert.deepEqual(read("heat").history[0], heat.official);
  assert.deepEqual(read("semi").discrepancy, { missing: ["D05"], extra: ["C21"] });
  assert.deepEqual(read("semi").starters, semi.starters);
  assert.deepEqual(read("semi").official, semi.official);
  assert.deepEqual(read("final").expected, ["B07", "A12"]);
});

test("republishing intermediate penalty decision changes the scheduled final", () => {
  const { read, send, evidence } = session();
  const penalty = read("semi").penalties[0];
  const replacement = evidence("semi", "C21", 2, 50200);
  const fields = { entrant: "C21", claim: "penalty", original: penalty.id, replacement, requestedMs: 0, reason: "Track marker misplaced" };
  const denied = send("semi", "appeal", "Entrant desk", fields);
  send("semi", "decide", "Jury", { id: denied.id, outcome: "denied", reason: "Camera insufficient" });
  assert.equal(read("semi").live.rows.find((row) => row.entrant === "C21")!.penaltyMs, 4000);
  const accepted = send("semi", "appeal", "Entrant desk", fields);
  send("semi", "decide", "Jury", { id: accepted.id, outcome: "accepted", reason: "Marker surveyed" });
  assert.deepEqual(read("final").expected, ["B07", "A12"]);
  send("semi", "publish", "Results", { reason: "Penalty withdrawn" });
  assert.deepEqual(read("final").expected, ["C21", "B07"]);
  send("final", "start", "Grid");
  assert.deepEqual(read("final").startBasis, [{ stage: "semi", publication: 2 }]);
  assert.throws(() => send("final", "observe", "Timing", { entrant: "A12", lap: 1, ms: 50200, role: "primary", source: "Loop" }), /did not start/);
});

test("a conflicting appeal must still cite the effective basis when accepted", () => {
  const { read, send, evidence } = session();
  const original = read("heat").official!.rows.at(-1)!.evidence[0];
  const fields = { entrant: "E18", claim: "lap", original, reason: "Review time" };
  const first = send("heat", "appeal", "Entry", { ...fields, replacement: evidence("heat", "E18", 1, 53500) });
  const second = send("heat", "appeal", "Entry", { ...fields, replacement: evidence("heat", "E18", 1, 53600) });
  send("heat", "decide", "Jury", { id: first.id, outcome: "accepted", reason: "Panel decision" });
  const before = read("heat");
  assert.throws(() => send("heat", "decide", "Jury", { id: second.id, outcome: "accepted", reason: "Panel decision" }), /not the effective/);
  assert.deepEqual(read("heat"), before);
});

test("durable snapshot reload and version conflict preserve previous accepted state", () => {
  const path = mkdtempSync(join(tmpdir(), "scoreappeal-"));
  try {
    const file = join(path, "meet.json");
    const { journal, evidence } = session(new Journal(sample(), file));
    const baseVersion = journal.read().version;
    evidence("plate", "K02", 1, 40200, "primary");
    assert.throws(() => journal.submit({ kind: "start", stage: "final", actor: "Grid", baseVersion }), /State changed/);
    assert.deepEqual(new Journal(sample(), file).read(), journal.read());
  } finally { rmSync(path, { recursive: true, force: true }); }
});

test("HTTP serves the workbench, read-only trial, and rejects stale writes", async (context) => {
  const app = createApp();
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  context.after(() => new Promise<void>((resolve, reject) => app.close((error) => error ? reject(error) : resolve())));
  const address = app.address();
  assert(address && typeof address === "object");
  const root = `http://127.0.0.1:${address.port}`;
  const html = await (await fetch(root)).text();
  assert.match(html, /Official publication/);
  assert.match(html, /Record decision/);
  assert.match(await (await fetch(root + "/app.js")).text(), /api\/commands/);
  const getMeet = async () => (await fetch(root + "/api/meet")).json();
  const before = await getMeet();
  const trial = await (await fetch(root + "/api/trial?stage=semi&entrant=B07&code=unsafe-release")).json();
  assert.equal(trial.stage, "semi");
  assert.equal(trial.version, before.version);
  assert.deepEqual(trial.advance, ["A12", "C21"]);
  assert.deepEqual(await getMeet(), before);
  const post = (input: object) => fetch(root + "/api/commands", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
  const start = { kind: "start", stage: "final", actor: "Grid", baseVersion: before.version };
  assert.equal((await post(start)).status, 200);
  assert.equal((await post(start)).status, 409);
  const after = await getMeet();
  assert.equal(after.version, before.version + 1);
  assert.deepEqual(after.stages.find((item: any) => item.rule.id === "final").starters, ["B07", "A12"]);
});
