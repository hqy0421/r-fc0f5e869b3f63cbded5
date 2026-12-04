import { make, table } from "./report-view.js";
import { addTableExports } from "./export-table.js";

const names = (items) => items.join(", ") || "—";
const ticks = (ms) => ms == null ? "—" : (ms / 1000).toFixed(3) + " s";
const yes = (value) => value ? "Yes" : "No";

function notices(result) {
  const rows = [make("p", `${result.active} active at this stage`)];
  for (const item of result.items) {
    const record = make("article");
    record.className = "briefing";
    record.append(make("h3", item.title), make("p", item.message));
    record.append(make("small", `${item.facility} · ${item.author} · Recorded at ${item.version} · ${item.id}`));
    if (item.retired) {
      record.append(make("p", `Retired by ${item.retired.actor} · ${item.retired.reason}`));
    }
    rows.push(record);
  }
  if (!result.items.length) rows.push(make("p", "No briefings match the selection."));
  return rows;
}

function workload(result) {
  const counts = result.totals;
  return [make("p", `${counts.timing} timing actions · ${counts.appeals} open appeals · ${counts.unpublished} changed results`),
    table("Current stage workload", ["Stage", "State", "Official", "Timing to verify", "Missing times",
      "Appeals", "Recheck", "Live changes", "New qualifiers", "Historical starters"],
    result.stages.map((row) => [
      row.stageName, row.status, row.publication, row.timingToVerify, row.timingStillMissing,
      row.pending, row.recheck, row.unpublishedChanges, names(row.newQualifiers), names(row.formerQualifiers),
    ]))];
}

function coverage(result) {
  const counts = result.totals;
  const views = [make("p", `${counts.ready}/${counts.desired} timing slots ready · ${counts.unverified} to verify · ${counts.missing} missing`),
    table("Timing sources", ["Source", "Readings", "Verified", "Supplemental", "Effective", "First", "Last"],
      result.sources.map((row) => [row.source, row.recordCount, row.verified, row.supplemental, row.effective,
        row.firstRecord, row.lastRecord]))];
  for (const item of result.entrants) {
    views.push(table(item.entrant, ["Lap", "Primary", "Verification", "Effective", "Alternates"], item.laps.map((lap) => [
      lap.lap, lap.primary?.id, lap.primary && (lap.primary.verifier ?? "Waiting"),
      lap.effective?.id, names(lap.supplemental),
    ])));
  }
  if (!result.entrants.length) views.push(make("p", "No actual starters at this stage."));
  return views;
}

function audit(result) {
  return [make("p", `${result.totals.errors} errors in ${result.totals.stages} stages · ${result.totals.publications} editions · ${result.totals.evidence} readings`),
    table("Findings", ["Severity", "Stage", "Issue", "References"], result.issues.map((row) => [
      row.severity, row.stage, row.message, names(row.references),
    ]))];
}

function directory(result, open) {
  const list = make("ul");
  for (const entry of result.entrants) {
    const row = make("li");
    const button = make("button", `${entry.id} · ${entry.name}`);
    button.type = "button";
    button.addEventListener("click", () => open(entry.id));
    row.append(button);
    list.append(row);
  }
  return result.entrants.length ? [list] : [make("p", "No drivers match the search.")];
}

function competitor(result) {
  const part = result.participation;
  return [make("p", `${result.name} · ${part.started} starts · ${part.classified} classified results · ${part.acceptedAppeals} accepted appeals`),
    table("Participation record", ["Stage", "State", "Eligible now", "Started", "Official", "Official time", "Live time", "Missing laps"],
      result.entries.map((row) => [
        row.name, row.state, yes(row.eligible), yes(row.started), row.official?.rank ?? row.didNotStart,
        ticks(row.official?.totalMs), ticks(row.live?.totalMs), names(row.live?.lapsMissing ?? []),
      ]))];
}

function published(result) {
  const document = result.edition;
  const view = [make("h3", `${result.name} · Edition ${document.number}`),
    make("p", `Published by ${document.by} · ${document.reason}`),
    make("p", `Publication recorded at meet version ${document.version} · Qualifiers: ${names(document.advance)}`),
    table("Official classification", ["Rank", "Driver", "Raw", "Penalty", "Total", "Fastest", "Timing evidence"],
      document.rows.map((row) => [row.rank, row.entrant, ticks(row.rawMs), ticks(row.penaltyMs), ticks(row.totalMs),
        ticks(row.bestMs), names(row.evidence)]))];
  if (result.sources.length) {
    view.push(table("Source editions used at the start",
      ["Source stage", "Edition"], result.sources.map((item) => [item.name, item.whenStarted])));
  }
  return view;
}

function readiness(result) {
  return [
    make("p", `${result.stageName} · Can confirm start: ${yes(result.mayStart)} · Can publish a changed result: ${yes(result.mayPublish)}`),
    table("Starting grid", ["Check", "Status", "Explanation", "Affected entries"],
      result.start.map((row) => [row.kind, row.state, row.message, names(row.ids)])),
    table("Results", ["Check", "Status", "Explanation", "Affected entries"],
      result.results.map((row) => [row.kind, row.state, row.message, names(row.ids)])),
  ];
}

const pages = { briefings: notices, workload, coverage, audit, directory, competitor, publication: published, readiness };

export function showDesk(box, title, view, result, open) {
  box.replaceChildren(make("h2", title), make("p", `Read at meet version ${result.version}`),
    ...pages[view](result, open));
  addTableExports(box);
}
