let meet;
let selected;
let pending = false;
let trialRequest = 0;

const byId = (id) => document.getElementById(id);
const status = (message) => { byId("status").textContent = message; };
const displayEntrant = (id) => meet.entrants[id] ? `${id} · ${meet.entrants[id]}` : id;
const listEntrants = (ids) => ids.map(displayEntrant).join(", ") || "—";
const activeStage = () => meet.stages.find((stage) => stage.rule.id === selected);
const forms = [...document.querySelectorAll("form[data-command]")];

function node(tag, value) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = String(value);
  return element;
}

function table(headers, rows) {
  if (!rows.length) return node("p", "No entries.");
  const result = node("table");
  const header = result.createTHead().insertRow();
  for (const name of headers) {
    const cell = node("th", name);
    cell.scope = "col";
    header.append(cell);
  }
  const body = result.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.append(node("td", value));
  }
  return result;
}

function scores(rows) {
  return table(["Rank", "Entrant", "Raw ms", "Penalty ms", "Total ms", "Best lap ms", "Timing evidence"],
    rows.map((row) => [row.rank ?? "—", displayEntrant(row.entrant), row.rawMs, row.penaltyMs,
      row.totalMs, row.bestMs ?? "—", row.missing.length ? `Missing laps ${row.missing.join(", ")}` : row.evidence.join(", ")]));
}

function publication(record) {
  const container = node("div");
  if (!record) {
    container.append(node("p", "This stage has no official results yet."));
    return container;
  }
  container.append(node("p", `Edition ${record.number} · ${record.by} · ${record.reason}`), scores(record.rows),
    node("p", `Published qualifiers · ${listEntrants(record.advance)}`));
  return container;
}

function setOptions(select, options) {
  const previous = select.value;
  select.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
  if (options.some(([id]) => id === previous)) select.value = previous;
}

function render() {
  const stage = activeStage();
  byId("navigation").replaceChildren(...meet.stages.map((item) => {
    const button = node("button", item.rule.name);
    button.setAttribute("aria-pressed", String(item.rule.id === selected));
    button.disabled = pending;
    button.addEventListener("click", () => {
      selected = item.rule.id;
      trialRequest++;
      status("");
      render();
    });
    return button;
  }));
  byId("stage-name").textContent = stage.rule.name;
  byId("qualification").replaceChildren(
    node("p", `Stage status · ${stage.state}`),
    node("p", `Current eligibility · ${listEntrants(stage.expected)}`),
    node("p", `Recorded starters · ${stage.state === "scheduled" ? "Awaiting confirmation" : listEntrants(stage.starters)}`)
  );
  if (stage.startBasis.length) byId("qualification").append(node("p", `Start basis · ${stage.startBasis.map((item) =>
    `${meet.stages.find((s) => s.rule.id === item.stage).rule.name}, edition ${item.publication}`).join(" · ")}`));
  if (stage.discrepancy) {
    const warning = node("p", `Qualification changed after start. Newly eligible: ${listEntrants(stage.discrepancy.missing)}. Recorded without current eligibility: ${listEntrants(stage.discrepancy.extra)}.`);
    warning.className = "warning";
    byId("qualification").append(warning);
  }
  byId("official").replaceChildren(publication(stage.official));
  byId("history").replaceChildren(...stage.history.slice().reverse().map(publication));
  byId("live").replaceChildren(scores(stage.live.rows));
  byId("trial").replaceChildren();
  byId("observations").replaceChildren(table(["Evidence", "Entrant", "Lap", "ms", "Source", "Role", "Recorder", "Verifier"],
    stage.observations.map((item) => [item.id, item.entrant, item.lap, item.ms, item.source, item.role, item.recorder, item.verifier ?? "Pending"])));
  byId("penalties").replaceChildren(table(["Penalty", "Entrant", "Rule", "Original ms", "Steward"],
    stage.penalties.map((item) => [item.id, item.entrant, item.code, item.ms, item.official])));
  byId("appeals").replaceChildren(table(["Appeal", "Entrant", "Basis", "Filed by", "Reason", "Decision"],
    stage.appeals.map((item) => [item.id, item.entrant, item.claim.kind === "lap"
      ? `${item.claim.original} → ${item.claim.replacement}`
      : `${item.claim.penalty} → ${item.claim.requestedMs} ms · ${item.claim.evidence}`,
    item.filedBy, item.reason, item.decision ? `${item.decision.outcome} · ${item.decision.by} · ${item.decision.reason}` : "Pending"])));
  for (const form of forms) {
    const kind = form.dataset.command;
    const fields = form.elements;
    if (fields.entrant) setOptions(fields.entrant, stage.starters.map((id) => [id, displayEntrant(id)]));
    if (kind === "verify") setOptions(fields.id, stage.observations.filter((item) => !item.verifier).map((item) => [item.id, `${item.id} · ${item.entrant} lap ${item.lap}`]));
    if (kind === "decide") setOptions(fields.id, stage.appeals.filter((item) => !item.decision).map((item) => [item.id, `${item.id} · ${item.entrant}`]));
    if (kind === "observe") {
      fields.lap.max = stage.rule.laps;
      fields.role.querySelector('[value="primary"]').disabled = stage.state === "completed";
      if (stage.state === "completed") fields.role.value = "supplement";
    }
    const available = {
      start: stage.ready, publish: stage.state !== "scheduled", observe: stage.state !== "scheduled",
      verify: Boolean(fields.id?.options.length), penalize: stage.state === "running",
      appeal: stage.state !== "scheduled", decide: Boolean(fields.id?.options.length), trial: stage.starters.length > 0,
    };
    form.hidden = !available[kind];
    form.querySelector("button").disabled = pending;
  }
}

async function request(path, options) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body.error);
    error.status = response.status;
    throw error;
  }
  return body;
}

async function refresh() {
  meet = await request("/api/meet");
  selected ??= meet.stages[0].rule.id;
  render();
}

for (const form of forms) form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!meet || pending) return;
  const kind = form.dataset.command;
  const fields = Object.fromEntries(new FormData(form));
  const stage = selected;
  if (kind === "trial") {
    const sequence = ++trialRequest;
    try {
      const data = await request("/api/trial?" + new URLSearchParams({ stage, ...fields }));
      if (sequence === trialRequest && selected === data.stage && meet.version === data.version) {
        byId("trial").replaceChildren(node("h4", `Trial · +${data.penaltyMs} ms`), scores(data.rows),
          node("p", `Trial qualifiers · ${listEntrants(data.advance)}`));
      }
    } catch (error) { if (sequence === trialRequest) status(error.message); }
    return;
  }
  for (const name of ["lap", "ms", "requestedMs"]) if (name in fields && fields[name] !== "") fields[name] = Number(fields[name]);
  pending = true;
  trialRequest++;
  render();
  try {
    await request("/api/commands", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, stage, baseVersion: meet.version, ...fields }) });
    await refresh();
    status("Recorded.");
  } catch (error) {
    if (error.status === 409) {
      try { await refresh(); } catch (refreshError) { status(refreshError.message); return; }
    }
    status(error.message);
  } finally {
    pending = false;
    render();
  }
});
refresh().catch((error) => status(error.message));
