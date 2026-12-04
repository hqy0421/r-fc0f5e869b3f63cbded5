import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Journal } from "../journal/store.ts";
import { sample } from "../tournament/sample.ts";
import { effectiveStarters, requireRule, RuleError, stageFor } from "../tournament/model.ts";
import { overview } from "../tournament/stages.ts";
import { penaltyRules, project } from "../scoring/race.ts";
import { hasMeetReport, meetReport } from "./reports.ts";
import { operationAvailable, serveOperation } from "./operations.ts";
import { evaluateScenarios } from "../review/scenarios.ts";
import { label } from "../evidence/timing.ts";
import { previewTimingSheet } from "../evidence/timing-sheet.ts";
import { previewVideoBatch } from "../evidence/video.ts";

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/reports", ["reports.html", "text/html; charset=utf-8"]],
  ["/reports.js", ["reports.js", "text/javascript; charset=utf-8"]],
  ["/report-view.js", ["report-view.js", "text/javascript; charset=utf-8"]],
  ["/export-table.js", ["export-table.js", "text/javascript; charset=utf-8"]],
  ["/stewards", ["stewards.html", "text/html; charset=utf-8"]],
  ["/desk.js", ["desk.js", "text/javascript; charset=utf-8"]],
  ["/desk-view.js", ["desk-view.js", "text/javascript; charset=utf-8"]],
  ["/scenarios", ["scenarios.html", "text/html; charset=utf-8"]],
  ["/results", ["spectator.html", "text/html; charset=utf-8"]],
  ["/spectator.js", ["spectator.js", "text/javascript; charset=utf-8"]],
  ["/result-gaps.js", ["result-gaps.js", "text/javascript; charset=utf-8"]],
  ["/scenarios.js", ["scenarios.js", "text/javascript; charset=utf-8"]],
  ["/timing-sheet", ["timing-import.html", "text/html; charset=utf-8"]],
  ["/timing-import.js", ["timing-import.js", "text/javascript; charset=utf-8"]],
  ["/video", ["video.html", "text/html; charset=utf-8"]],
  ["/video.js", ["video.js", "text/javascript; charset=utf-8"]],
  ["/style.css", ["style.css", "text/css; charset=utf-8"]],
]);

async function objectBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const payload: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    requireRule(size <= 16_384, "Request is too large", 413);
    payload.push(part);
  }
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(payload).toString()); }
  catch { throw new RuleError("Invalid JSON", 400); }
  requireRule(parsed && typeof parsed === "object" && !Array.isArray(parsed), "Expected a JSON object", 400);
  return parsed;
}

function sendJSON(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

export function createApp(journal = new Journal(sample())) {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && assets.has(url.pathname)) {
        const [file, type] = assets.get(url.pathname)!;
        res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
        res.end(readFileSync(new URL(`../web/${file}`, import.meta.url)));
        return;
      }
      if (req.method === "GET" && operationAvailable(url.pathname)) {
        sendJSON(res, 200, serveOperation(journal.read(), url));
        return;
      }
      if (req.method === "GET" && hasMeetReport(url.pathname)) {
        sendJSON(res, 200, meetReport(journal.read(), url));
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/meet") {
        sendJSON(res, 200, overview(journal.read()));
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/trial") {
        const state = journal.read();
        const stage = stageFor(state, url.searchParams.get("stage") ?? "");
        const entrant = url.searchParams.get("entrant") ?? "";
        const code = url.searchParams.get("code");
        requireRule(effectiveStarters(state, stage).includes(entrant), "Entrant is not eligible for this trial");
        requireRule(code === "track-limit" || code === "unsafe-release", "Unknown penalty code");
        sendJSON(res, 200, { stage: stage.rule.id, version: state.version, ...project(state, stage, { entrant, code }), penaltyMs: penaltyRules[code] });
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/operations/scenarios") {
        const input = await objectBody(req);
        sendJSON(res, 200, evaluateScenarios(journal.read(), input));
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/timing-sheet/preview") {
        const input = await objectBody(req);
        sendJSON(res, 200, previewTimingSheet(journal.read(), label(input.stage, "Stage"), input.actor, input.sheet));
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/timing-sheet/import") {
        const input = await objectBody(req);
        sendJSON(res, 201, journal.recordTimingSheet(input));
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/video/preview") {
        const input = await objectBody(req);
        sendJSON(res, 200, previewVideoBatch(journal.read(), input));
        return;
      }
      const videoWriteRoutes: Record<string, string> = {
        "/api/video/clips": "submit-video",
        "/api/video/submit": "submit-video",
        "/api/video/batch": "submit-video",
        "/api/video/attributions": "attribute-crossing",
        "/api/video/attribute": "attribute-crossing",
        "/api/video/corrections": "correct-attribution",
        "/api/video/correct": "correct-attribution",
        "/api/video/checks": "recheck-video",
        "/api/video/recheck": "recheck-video",
      };
      if (req.method === "POST" && videoWriteRoutes[url.pathname]) {
        const input = await objectBody(req);
        const current = journal.read().version;
        const envelopeStage = input.stage ?? input.stageId ?? input.targetStage ?? input.toStage;
        sendJSON(res, 200, journal.submit({
          baseVersion: current, stage: envelopeStage, ...input, kind: videoWriteRoutes[url.pathname],
        }));
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/commands") {
        const input = await objectBody(req);
        sendJSON(res, 200, journal.submit(input));
        return;
      }
      throw new RuleError("Not found", 404);
    } catch (error) {
      if (error instanceof RuleError) sendJSON(res, error.status, { error: error.message });
      else {
        console.error(error);
        sendJSON(res, 500, { error: "Unable to complete request" });
      }
    }
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const app = createApp(new Journal(sample(), process.env.SCOREAPPEAL_DB || "var/meet.json"));
  app.listen(Number(process.env.PORT || "4100"), "127.0.0.1", () => {
    const address = app.address();
    if (address && typeof address === "object") console.log(`ScoreAppeal listening on http://127.0.0.1:${address.port}`);
  });
}

