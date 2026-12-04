import { make, renderReport } from "./report-view.js";

const form = document.querySelector("#report-filter");
const selector = form.elements.stage;
const kind = form.elements.report;
const options = document.querySelector("#options");
const rendering = document.querySelector("#report");
const notice = document.querySelector("#notice");
const submit = form.querySelector("button[type=submit]");
let meet;
let latestReport;
let activeRequest;
let requestNumber = 0;

const definition = {
  laps: [
    { name: "mode", label: "Score view", options: [["live", "Live"], ["official", "Official"]], current: true },
    { name: "edition", label: "Publication number", type: "number", min: 1, optional: true },
  ],
  evidence: [
    { name: "entrant", label: "Driver", current: true, optional: true },
    { name: "lap", label: "Lap number", type: "number", min: 1, optional: true },
  ],
  docket: [
    { name: "entrant", label: "Driver", current: true, optional: true },
    { name: "status", label: "Docket status", options: [["", "All"], ["pending", "Pending"], ["recheck", "Requires review"],
      ["accepted", "Accepted"], ["denied", "Denied"]] },
    { name: "search", label: "Search reason or operator", optional: true },
  ],
  penalties: [
    { name: "entrant", label: "Driver", optional: true },
    { name: "code", label: "Penalty", options: [["", "Any code"], ["track-limit", "Track limit"],
      ["unsafe-release", "Unsafe release"]] },
    { name: "status", label: "Status", options: [["", "All"], ["original", "Original"],
      ["reduced", "Reduced"], ["removed", "Removed"]] },
  ],
  qualifying: [],
  path: [],
  editions: [
    { name: "before", label: "Earlier edition", publications: true, current: true },
    { name: "after", label: "Compare with", publications: true, live: true, current: true },
  ],
  chronology: [
    { name: "actor", label: "Operator", optional: true },
    { name: "kind", label: "Command", options: [["", "Any command"], ["observe", "Time recorded"], ["verify", "Verified"],
      ["penalize", "Penalty"], ["appeal", "Appeal filed"], ["decide", "Decided"], ["publish", "Published"],
      ["start", "Confirmed starters"]] },
    { name: "limit", label: "Page size", type: "number", min: 1, max: 100, value: 25 },
  ],
};

async function read(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.error ?? `Report request failed (${response.status})`);
  }
  return response.json();
}

function choice(input, items) {
  for (const [id, label] of items) {
    const option = make("option", label);
    option.value = id;
    input.append(option);
  }
}

function stageInfo() {
  return meet.stages.find((stage) => stage.rule.id === selector.value);
}

function inputFor(config) {
  const stage = stageInfo();
  const label = make("label", config.label);
  let items = config.options;
  if (config.name === "entrant") {
    items = [["", "All drivers"], ...stage.starters.map((id) => [id, meet.entrants[id] ?? id])];
  }
  if (config.publications) {
    items = [...(config.live ? [["live", "Live view"]] : []),
      ...[...stage.history].reverse().map((edition) => [edition.number, `Edition ${edition.number}`])];
  }
  const input = make(items ? "select" : "input");
  input.name = config.name;
  input.required = !config.optional && !items?.some(([key]) => key === "");
  if (items) choice(input, items);
  else {
    input.type = config.type ?? "text";
    if (config.min !== undefined) input.min = config.min;
    if (config.max !== undefined) input.max = config.max;
    if (config.value !== undefined) input.value = config.value;
    if (input.type === "text") input.maxLength = 200;
  }
  label.append(input);
  return label;
}

function showOptions() {
  options.replaceChildren(...definition[kind.value].map(inputFor));
  const adjustEdition = () => {
    const edition = form.elements.edition;
    if (!edition) return;
    const official = form.elements.mode.value === "official";
    edition.disabled = !official;
    edition.closest("label").hidden = !official;
  };
  form.elements.mode?.addEventListener("change", adjustEdition);
  adjustEdition();
  if (kind.value === "editions" && !stageInfo().history.length) {
    notice.textContent = "This stage has no edition to compare.";
    submit.disabled = true;
  } else {
    notice.textContent = "";
    submit.disabled = false;
  }
}

function cancelOutstanding() {
  requestNumber++;
  activeRequest?.abort();
  activeRequest = null;
  latestReport = undefined;
  rendering.replaceChildren();
}

function doRefresh() {
  cancelOutstanding();
  showOptions();
}

function queryFromForm() {
  const query = new URLSearchParams();
  for (const [key, value] of new FormData(form)) {
    if (key !== "report" && String(value).trim()) query.set(key, value);
  }
  return query;
}

async function loadReport(query = queryFromForm()) {
  const reportKind = kind.value;
  const sequence = ++requestNumber;
  activeRequest?.abort();
  activeRequest = new AbortController();
  submit.disabled = true;
  notice.textContent = "Reading current race data...";
  try {
    const report = await read(`/api/reports/${reportKind}?${query}`, activeRequest.signal);
    if (sequence !== requestNumber) return;
    latestReport = { report, reportKind, query: new URLSearchParams(query) };
    renderReport(reportKind, report, rendering);
    addActions();
    notice.textContent = "Report loaded.";
  } catch (error) {
    if (sequence === requestNumber && error.name !== "AbortError") notice.textContent = error.message;
  } finally {
    if (sequence === requestNumber) {
      activeRequest = null;
      submit.disabled = false;
    }
  }
}

function addActions() {
  const { report, reportKind, query } = latestReport;
  if (reportKind === "chronology" && report.nextBefore != null) {
    const next = make("button", "Older entries");
    next.type = "button";
    next.addEventListener("click", () => {
      const page = new URLSearchParams(query);
      page.set("before", report.nextBefore);
      void loadReport(page);
    });
    rendering.append(next);
  }
  if (query.has("before") && reportKind === "chronology") {
    const reset = make("button", "Newest entries");
    reset.type = "button";
    reset.addEventListener("click", () => void loadReport());
    rendering.append(reset);
  }
}

async function initialize() {
  submit.disabled = true;
  try {
    meet = await read("/api/meet");
    choice(selector, meet.stages.map((stage) => [stage.rule.id, stage.rule.name]));
    const selected = new URL(location.href).searchParams.get("stage");
    if (meet.stages.some((stage) => stage.rule.id === selected)) selector.value = selected;
    showOptions();
    void loadReport();
  } catch (error) {
    notice.textContent = error.message;
  }
}

selector.addEventListener("change", doRefresh);
kind.addEventListener("change", doRefresh);
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!submit.disabled) void loadReport();
});
void initialize();
