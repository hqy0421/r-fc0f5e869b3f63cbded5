import { make, table } from "./report-view.js";

const form = document.querySelector("#new-scenario");
const stage = form.elements.stage;
const entrant = form.elements.entrant;
const list = document.querySelector("#scenario-list");
const results = document.querySelector("#scenario-results");
const calculate = document.querySelector("#calculate");
const add = form.querySelector("button");
const message = document.querySelector("#scenario-message");
const batches = new Map();
let meet;
let request;
let revision = 0;

function option(id, label) {
  const node = make("option", label);
  node.value = id;
  return node;
}

function batch() {
  return batches.get(stage.value) ?? [];
}

function display(values) {
  return values.join(", ") || "—";
}

function clearResults() {
  revision++;
  request?.abort();
  request = undefined;
  results.replaceChildren();
  message.textContent = "";
}

function showDraft() {
  const records = batch();
  list.replaceChildren();
  if (!records.length) list.append(make("p", "Add one or more trial penalties to compare."));
  for (const [index, record] of records.entries()) {
    const row = make("p");
    row.append(make("span", `${record.name} · ${record.entrant} · ${record.code} `));
    const remove = make("button", "Remove");
    remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${record.name}`);
    remove.addEventListener("click", () => {
      batches.set(stage.value, batch().filter((_, i) => i !== index));
      clearResults();
      showDraft();
    });
    row.append(remove);
    list.append(row);
  }
  calculate.disabled = !records.length || !meet;
  add.disabled = !entrant.options.length || records.length >= 30;
}

function loadStage() {
  clearResults();
  const information = meet.stages.find((item) => item.rule.id === stage.value);
  entrant.replaceChildren(...information.starters.map((id) => option(id, meet.entrants[id] ?? id)));
  showDraft();
}

function showBench(result) {
  const heading = make("h2", `Meet version ${result.version}`);
  const note = make("p", `Official qualifiers: ${display(result.official)} · Live qualifiers: ${display(result.live)}`);
  results.replaceChildren(heading, note);
  if (result.incomplete > 0) results.append(make("p", `${result.incomplete} incomplete drivers have no rank.`));
  for (const comparison of result.scenarios) {
    const summary = make("p", `Would gain: ${display(comparison.gained)} · Would lose: ${display(comparison.lost)}`);
    results.append(table(`${comparison.name} · ${comparison.penaltyMs / 1000} s trial penalty`,
      ["Driver", "Live rank", "Trial rank", "Time change"],
      comparison.changes.map((item) => [item.entrant, item.before, item.after, `${item.deltaMs} ms`])), summary);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!meet) return;
  const entries = batch();
  const name = form.elements.name.value.trim();
  if (!name || entries.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
    message.textContent = "Choose an unused scenario name.";
    return;
  }
  if (entries.length >= 30) return;
  batches.set(stage.value, [...entries, { name, entrant: entrant.value, code: form.elements.code.value }]);
  form.elements.name.value = "";
  clearResults();
  showDraft();
});

async function compare() {
  clearResults();
  const current = revision;
  request = new AbortController();
  calculate.disabled = true;
  message.textContent = "Comparing scenarios...";
  try {
    const response = await fetch("/api/operations/scenarios", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: stage.value, trials: batch() }), signal: request.signal,
    });
    const data = await response.json();
    if (current !== revision) return;
    if (!response.ok) throw new Error(data.error ?? "Scenario request failed.");
    showBench(data);
    message.textContent = "Scenarios calculated without changing the meet.";
  } catch (error) {
    if (current === revision && error.name !== "AbortError") message.textContent = error.message;
  } finally {
    if (current === revision) { request = undefined; calculate.disabled = !batch().length; }
  }
}

stage.addEventListener("change", loadStage);
calculate.addEventListener("click", () => void compare());
add.disabled = true;
calculate.disabled = true;
fetch("/api/meet").then((response) => {
  if (!response.ok) throw new Error("Cannot load meet.");
  return response.json();
}).then((data) => {
  meet = data;
  stage.replaceChildren(...meet.stages.map((item) => option(item.rule.id, item.rule.name)));
  loadStage();
}).catch((error) => { message.textContent = error.message; });
