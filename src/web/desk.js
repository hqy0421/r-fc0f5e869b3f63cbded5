import { make } from "./report-view.js";
import { showDesk } from "./desk-view.js";

const panel = document.querySelector("#desk-query");
const nav = document.querySelector("#desk-nav");
const stage = panel.elements.stage;
const fields = document.querySelector("#query-fields");
const message = document.querySelector("#desk-status");
const output = document.querySelector("#desk-output");
const editor = document.querySelector("#briefing-editor");
const noticeForm = document.querySelector("#notice-form");
const retireForm = document.querySelector("#retire-notice");
const title = {
  briefings: "Stage briefings", workload: "Meet workload", coverage: "Timing coverage", readiness: "Stage checks",
  audit: "Ledger check", directory: "Driver directory", competitor: "Driver record", publication: "Official results",
};
let meet;
let view = "briefings";
let generation = 0;
let controller;
let writePending = false;

async function fetchJSON(url, init) {
  const response = await fetch(url, init);
  const content = await response.json();
  if (!response.ok) throw new Error(content.error ?? `Request failed (${response.status})`);
  return content;
}

function option(value, text) {
  const item = make("option", text);
  item.value = value;
  return item;
}

function refreshStageChoices() {
  const last = stage.value;
  const linked = new URL(window.location.href).searchParams.get("stage");
  const preferred = last || linked;
  const one = !["workload", "audit", "directory"].includes(view);
  const opts = meet.stages.map((item) => option(item.rule.id, item.rule.name));
  stage.replaceChildren(...one ? opts : [option("", "All stages"), ...opts]);
  if (meet.stages.some((item) => item.rule.id === preferred)) {
    stage.value = preferred;
  }
  stage.disabled = view === "directory";
  stage.closest("label").hidden = stage.disabled;
}

function field(name, label, options) {
  const control = options ? make("select") : make("input");
  if (options) control.append(...options.map(([value, text]) => option(value, text)));
  control.name = name;
  const group = make("label", label);
  group.append(control);
  return group;
}

function refreshFields() {
  if (view === "briefings") {
    fields.replaceChildren(
      field("facility", "Desk", [["", "All desks"], ["grid", "Grid"], ["track", "Track"],
        ["timing", "Timing"], ["results", "Results"]]),
      field("status", "Show", [["", "Active and retired"], ["active", "Active only"], ["retired", "Retired only"]]),
    );
  } else if (view === "publication") {
    const entries = meet.stages.find((item) => item.rule.id === stage.value)?.history ?? [];
    fields.replaceChildren(field("edition", "Edition", [["", "Latest official"],
      ...[...entries].reverse().map((item) => [item.number, `Edition ${item.number}`])]));
  } else if (view === "directory") {
    fields.replaceChildren(field("search", "Search name or driver ID"));
  } else {
    fields.replaceChildren();
  }
}

function setup() {
  generation++;
  controller?.abort();
  for (const button of nav.querySelectorAll("button")) button.setAttribute("aria-pressed", button.dataset.view === view);
  refreshStageChoices();
  refreshFields();
  output.replaceChildren();
  editor.hidden = true;
  void load();
}

function queryFor() {
  const options = new URLSearchParams();
  for (const [name, value] of new FormData(panel)) {
    if (String(value).trim()) options.set(name, value);
  }
  return options;
}

async function load(requested = view, query = queryFor()) {
  const id = ++generation;
  controller?.abort();
  controller = new AbortController();
  const request = controller;
  message.textContent = "Loading steward data...";
  try {
    const result = await fetchJSON(`/api/operations/${requested}?${query}`, { signal: request.signal });
    if (id !== generation) return;
    showDesk(output, title[requested], requested, result, openDriver);
    if (requested === "briefings") {
      const list = await fetchJSON(`/api/operations/briefings?${new URLSearchParams({
        stage: query.get("stage"), status: "active", limit: "100",
      })}`, { signal: request.signal });
      if (generation !== id) return;
      const entries = list.items.map((row) => option(row.id, `${row.title} · ${row.author}`));
      retireForm.elements.id.replaceChildren(...entries);
      retireForm.querySelector("button").disabled = entries.length === 0;
      editor.hidden = false;
      if (result.nextBefore !== undefined) {
        action("Older briefings", () => {
          const next = new URLSearchParams(query);
          next.set("before", result.nextBefore);
          void load("briefings", next);
        });
      }
      if (query.has("before")) action("Most recent", () => void load());
    }
    if (requested === "competitor") action("Back to search", () => void load("directory", queryFor()));
    if (requested === "publication") action("Print this edition", () => window.print());
    message.textContent = "Updated.";
  } catch (error) {
    if (id === generation && error.name !== "AbortError") {
      output.replaceChildren();
      editor.hidden = true;
      message.textContent = error.message;
    }
  }
}

function action(label, click) {
  const button = make("button", label);
  button.type = "button";
  button.classList.add("screen-action");
  button.addEventListener("click", click);
  output.append(button);
}

function openDriver(driver) {
  void load("competitor", new URLSearchParams({ driver }));
}

async function write(form, kind) {
  if (writePending || view !== "briefings") return;
  const currentStage = stage.value;
  const base = await fetchJSON("/api/meet").catch((error) => {
    message.textContent = error.message;
    return null;
  });
  if (!base || stage.value !== currentStage || view !== "briefings" || writePending) return;
  writePending = true;
  const input = Object.fromEntries(new FormData(form));
  const submit = form.querySelector("button");
  submit.disabled = true;
  try {
    await fetchJSON("/api/commands", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, kind, stage: currentStage, baseVersion: base.version }),
    });
    if (view === "briefings" && stage.value === currentStage) {
      form.reset();
      await load();
      message.textContent = kind === "post-briefing" ? "Briefing posted." : "Briefing retired.";
    }
  } catch (error) {
    if (view === "briefings" && stage.value === currentStage) message.textContent = error.message;
  } finally {
    writePending = false;
    if (form !== retireForm || retireForm.elements.id.options.length) submit.disabled = false;
  }
}

nav.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-view]");
  if (button && meet) { view = button.dataset.view; setup(); }
});
stage.addEventListener("change", () => {
  refreshFields();
  editor.hidden = true;
  void load();
});
panel.addEventListener("submit", (event) => { event.preventDefault(); if (meet) void load(); });
noticeForm.addEventListener("submit", (event) => { event.preventDefault(); void write(noticeForm, "post-briefing"); });
retireForm.addEventListener("submit", (event) => { event.preventDefault(); void write(retireForm, "retire-briefing"); });

fetchJSON("/api/meet").then((document) => {
  meet = document;
  setup();
}).catch((error) => { message.textContent = error.message; });
