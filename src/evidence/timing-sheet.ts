import { integer, label, recordObservation } from "./timing.ts";
import { requireRule, RuleError, stageFor } from "../tournament/model.ts";
import type { State } from "../tournament/model.ts";

const expected = ["entrant", "lap", "ms", "source", "role"];
const maxRows = 60;
const maxPayload = 14_000;

type CsvRecord = { line: number; values: string[] };
type PreviewIssue = { line: number; message: string };

function readCSV(text: string): CsvRecord[] {
  const input = text.replace(/^\uFEFF/, "");
  const result: CsvRecord[] = [];
  let fields: string[] = [];
  let value = "";
  let line = 1;
  let openingLine = 1;
  let quote = false;
  let closed = false;
  function finishField() {
    fields.push(value);
    value = "";
    closed = false;
  }
  function finishRow() {
    finishField();
    if (fields.some((part) => part.trim())) result.push({ line: openingLine, values: fields });
    requireRule(result.length <= maxRows + 1, `A timing sheet can have at most ${maxRows} data rows`);
    fields = [];
  }
  for (let i = 0; i < input.length; i++) {
    const character = input[i];
    if (quote) {
      if (character === '"') {
        if (input[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quote = false;
          closed = true;
        }
      } else {
        if (character === "\n") line++;
        value += character;
      }
    } else if (character === ",") {
      finishField();
    } else if (character === "\r" || character === "\n") {
      finishRow();
      if (character === "\r" && input[i + 1] === "\n") i++;
      openingLine = ++line;
    } else if (character === '"') {
      requireRule(value === "" && !closed, `Unexpected quote on sheet line ${line}`);
      quote = true;
    } else {
      requireRule(!closed, `Unexpected text after closing quote on sheet line ${line}`);
      value += character;
    }
  }
  requireRule(!quote, `Unclosed field starting on sheet line ${openingLine}`);
  if (value || fields.length || closed) finishRow();
  return result;
}

function numeric(input: string, name: string, max: number) {
  requireRule(/^\d+$/.test(input.trim()), `${name} must contain only digits`);
  return integer(Number(input.trim()), name, 1, max);
}

export type TimingSheetRow = {
  line: number;
  entrant: string;
  lap: number;
  ms: number;
  source: string;
  role: "primary" | "supplement";
};

export function parseTimingSheet(input: unknown, laps: number) {
  const text = label(input, "Timing sheet", maxPayload);
  const [header, ...records] = readCSV(text);
  requireRule(header, "Provide a header and one or more timing rows");
  const columns = header.values.map((value) => value.trim().toLowerCase());
  requireRule(columns.length === expected.length && new Set(columns).size === expected.length
    && expected.every((name) => columns.includes(name)), "Required columns: entrant, lap, ms, source, role");
  requireRule(records.length > 0, "No timing records were found");
  const rows: TimingSheetRow[] = [];
  const errors: PreviewIssue[] = [];
  const from = Object.fromEntries(columns.map((column, i) => [column, i]));
  for (const record of records) {
    try {
      requireRule(record.values.length === columns.length, "Wrong number of fields");
      const value = (key: string) => record.values[from[key]];
      const role = value("role").trim();
      requireRule(role === "primary" || role === "supplement", "Role must be primary or supplement");
      rows.push({
        line: record.line,
        entrant: label(value("entrant"), "Entrant"),
        lap: numeric(value("lap"), "Lap", laps),
        ms: numeric(value("ms"), "Milliseconds", 9_000_000),
        source: label(value("source"), "Source"),
        role,
      });
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      errors.push({ line: record.line, message: error.message });
    }
  }
  return { rows, errors };
}

export function previewTimingSheet(state: State, stageId: string, actor: unknown, input: unknown) {
  const startingPoint = state.version;
  const prepared = structuredClone(state);
  const stage = stageFor(prepared, stageId);
  const author = label(actor, "Recorder");
  const parsed = parseTimingSheet(input, stage.rule.laps);
  const accepted: TimingSheetRow[] = [];
  for (const row of parsed.rows) {
    try {
      recordObservation(prepared, stage, row, author);
      prepared.version++;
      accepted.push(row);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      parsed.errors.push({ line: row.line, message: error.message });
    }
  }
  parsed.errors.sort((a, b) => a.line - b.line);
  return { stage: stageId, version: startingPoint, rows: accepted, issues: parsed.errors };
}
