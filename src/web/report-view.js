import { addTableExports } from "./export-table.js";

export function make(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function table(title, columns, rows) {
  const section = make("div");
  section.className = "data-report";
  section.append(make("h3", title));
  if (!rows.length) {
    section.append(make("p", "No matching records."));
    return section;
  }
  const holder = make("div");
  holder.className = "table-scroll";
  const grid = make("table");
  const head = make("thead");
  const row = make("tr");
  for (const heading of columns) {
    const cell = make("th", heading);
    cell.scope = "col";
    row.append(cell);
  }
  head.append(row);
  const body = make("tbody");
  for (const values of rows) {
    const line = make("tr");
    for (const value of values) line.append(make("td", value ?? "—"));
    body.append(line);
  }
  grid.append(head, body);
  holder.append(grid);
  section.append(holder);
  return section;
}

const list = (items) => items.join(", ") || "—";
const time = (ms) => ms == null ? "—" : (ms / 1000).toFixed(3) + " s";
const yes = (value) => value ? "Yes" : "No";

function splits(report) {
  const view = [];
  if (!report.available) return [make("p", "This stage does not have a published edition yet.")];
  for (const item of report.laps) {
    view.push(table(
      `Lap ${item.lap}`,
      ["Entrant", "Lap time", "Lap rank", "Accumulated", "Split rank", "Gap", "Reading"],
      item.values.map((row) => [row.entrant, time(row.timeMs), row.lapRank, time(row.cumulativeMs),
        row.splitRank, time(row.deltaMs), row.record]),
    ));
    view.push(make("p", `Waiting for verification: ${list(item.pending)} · Missing: ${list(item.missing)}`));
  }
  return view;
}

function evidence(report) {
  return [table(
    "Timing record trail",
    ["Reading", "Driver", "Lap", "Time", "Status", "Recorder", "Verifier", "Appeals", "Published uses"],
    report.records.map(({ item, role, appeals, publications }) => [
      item.id, item.entrant, item.lap, time(item.ms), role, item.recorder, item.verifier,
      list(appeals.map((appeal) => `${appeal.id} ${appeal.use} (${appeal.outcome})`)),
      list(publications.filter((edition) => edition.used).map((edition) => edition.number)),
    ]),
  )];
}

function appealDocket(report) {
  return [
    make("p", `${report.counts.open} pending · ${report.counts.stale} require review · ${report.counts.accepted} accepted · ${report.counts.denied} denied`),
    table("Appeals", ["Appeal", "Driver", "Type", "Status", "Requested change", "Live basis", "Published editions"],
      report.items.map(({ appeal, status, claimedDifferenceMs, effectiveBasis, carriedEditions }) => [
        appeal.id, appeal.entrant, appeal.claim.kind, status, time(claimedDifferenceMs), effectiveBasis,
        list(carriedEditions),
      ])),
  ];
}

function penalties(report) {
  const totals = report.totals;
  return [
    make("p", `${totals.count} notices · ${totals.adjustments} adjusted · ${time(totals.effectiveMs)} effective time`),
    table("Penalty evidence", ["ID", "Driver", "Code", "Steward", "Original", "Effective", "Status", "Appeals", "Official use"],
      report.rows.map((row) => [
        row.id, row.entrant, row.code, row.official, time(row.statedMs), time(row.effectiveMs), row.status,
        list(row.appeals.map((appeal) => `${appeal.id} ${appeal.outcome} (${appeal.evidence})`)),
        list(row.usedIn.map((edition) => `Edition ${edition.edition} · ${time(edition.ms)}`)),
      ])),
  ];
}

function qualification(report) {
  return [
    make("p", `Newly eligible: ${list(report.newlyEligible)} · Historical starters: ${list(report.historicalStarters)}`),
    table("Source results", ["Stage", "Official edition", "At green flag", "Current qualifiers", "Original qualifiers"],
      report.sources.map((row) => [row.name, row.currentEdition, row.editionAtStart,
        list(row.currentQualifiers), list(row.historicalQualifiers)])),
    table("Entrants", ["ID", "Name", "Qualified", "Actually started", "Rank", "Qualifying sources"],
      report.travellers.map((row) => [row.entrant, row.name, yes(row.qualified), yes(row.actuallyStarted), row.placement,
        list(row.inbound.map((item) => `${item.stage} #${item.edition}`))])),
  ];
}

function sourcePath(report) {
  return [table("Stage progression", ["Source", "Recipient", "Official edition", "Edition used at green flag"],
    report.links.map((edge) => [edge.from, edge.to, edge.edition, edge.startersEdition]))];
}

function editions(report) {
  return [
    make("p", `Gained qualification: ${list(report.gainedQualification)} · Lost qualification: ${list(report.lostQualification)}`),
    table(`Edition ${report.before} compared with ${report.after}`,
      ["Driver", "Old rank", "New rank", "Time change", "Differences", "New evidence", "Dropped evidence"],
      report.changed.map((row) => [row.entrant, row.before?.rank, row.after?.rank, time(row.timeChange),
        list(row.changes), list(row.gainedEvidence), list(row.droppedEvidence)])),
  ];
}

function history(report) {
  return [table("Chronology", ["Version", "Stage", "Action", "Operator", "Edition", "Appeal"],
    report.events.map((row) => [row.version, row.stageName, row.kind, row.actor, row.publication,
      row.appeal && `${row.appeal.id} ${row.appeal.outcome}`]))];
}

const renderers = { laps: splits, evidence, docket: appealDocket, penalties, qualifying: qualification, path: sourcePath,
  editions, chronology: history };

export function renderReport(kind, report, box) {
  const heading = make("h2", `Report for ${report.stage ?? report.root ?? "meet"}`);
  const details = make("p", `Read at meet version ${report.version}` + (report.publication
    ? ` · Official edition ${report.publication}` : ""));
  heading.id = "loaded-report-heading";
  box.setAttribute("aria-labelledby", heading.id);
  box.replaceChildren(heading, details, ...renderers[kind](report));
  addTableExports(box);
}
