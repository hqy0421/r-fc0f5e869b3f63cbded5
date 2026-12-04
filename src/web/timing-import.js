import { make, table } from "./report-view.js";

const form = document.querySelector("#timing-sheet");
const stage = form.elements.stage;
const notice = document.querySelector("#import-status");
const result = document.querySelector("#import-results");
const commit = document.querySelector("#record-checked");
const previewButton = form.querySelector("button[type=submit]");
let reviewed;
let request = 0;
let working = false;
let ready = false;

async function api(path, body) {
  const response = await fetch(path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  } : undefined);
  const value = await response.json();
  if (!response.ok) {
    const error = new Error(value.error ?? `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return value;
}

function controls() {
  previewButton.disabled = !ready || working;
  commit.disabled = !reviewed || working;
}

function invalidate() {
  request++;
  reviewed = undefined;
  result.replaceChildren();
  notice.textContent = "";
  controls();
}

function prepare(report) {
  result.replaceChildren(make("h2", `Checked against meet version ${report.version}`));
  if (report.issues.length) {
    result.append(table("Rows needing repair", ["Sheet line", "Issue"],
      report.issues.map((item) => [item.line, item.message])));
  }
  result.append(table("Rows that can be recorded", ["Sheet line", "Driver", "Lap", "Milliseconds", "Source", "Role"],
    report.rows.map((row) => [row.line, row.entrant, row.lap, row.ms, row.source, row.role])));
}

async function reviewSheet() {
  working = true;
  reviewed = undefined;
  controls();
  const reply = ++request;
  const input = Object.fromEntries(new FormData(form));
  notice.textContent = "Checking the selected stage...";
  try {
    const report = await api("/api/timing-sheet/preview", input);
    if (reply !== request) return;
    prepare(report);
    notice.textContent = report.issues.length
      ? "Correct each flagged line and check the sheet again."
      : `${report.rows.length} rows can be recorded.`;
    if (!report.issues.length && report.rows.length) reviewed = { ...input, baseVersion: report.version };
  } catch (error) {
    if (reply === request) {
      result.replaceChildren();
      notice.textContent = error.message;
    }
  } finally {
    working = false;
    controls();
  }
}

async function recordChecked() {
  if (working || !reviewed) return;
  const payload = reviewed;
  working = true;
  controls();
  const reply = request;
  notice.textContent = "Recording checked readings...";
  try {
    const resultSet = await api("/api/timing-sheet/import", payload);
    if (reply === request) {
      result.replaceChildren(make("h2", `Recorded ${resultSet.records.length} readings`),
        table("Saved evidence", ["ID", "Driver", "Lap", "Time", "Recorder"], resultSet.records.map((entry) => [
          entry.id, entry.entrant, entry.lap, entry.ms, entry.recorder,
        ])));
      form.elements.sheet.value = "";
      notice.textContent = `Meet version ${resultSet.after}. Verify the readings independently in race control.`;
    }
  } catch (error) {
    if (reply === request) notice.textContent = error.message;
  } finally {
    reviewed = undefined;
    working = false;
    controls();
  }
}

form.addEventListener("input", invalidate);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (ready && !working) void reviewSheet();
});
commit.addEventListener("click", () => void recordChecked());

controls();
api("/api/meet").then(({ stages }) => {
  stage.replaceChildren(...stages.filter((item) => item.state !== "scheduled").map((item) => {
    const option = make("option", item.rule.name);
    option.value = item.rule.id;
    return option;
  }));
  ready = stage.options.length > 0;
  if (!ready) notice.textContent = "Start a stage before importing evidence.";
  controls();
}).catch((error) => { notice.textContent = error.message; });
