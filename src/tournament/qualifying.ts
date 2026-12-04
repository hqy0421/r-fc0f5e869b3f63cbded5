import { requireRule, stageFor } from "./model.ts";
import type { Publication, State, Stage } from "./model.ts";

type Travel = {
  entrant: string;
  name: string;
  inbound: { stage: string; edition: number; rank: number | null; ms: number }[];
  qualified: boolean;
  actuallyStarted: boolean;
  placement: number | null;
};

export function qualifyingReport(state: State, stageId: string) {
  const stage = stageFor(state, stageId);
  const incoming = incomingSources(state, stage);
  const predicted = new Set(incoming.flatMap(({ latest }) => latest?.advance ?? []));
  if (!stage.rule.sources.length) stage.rule.entrants.forEach((entrant) => predicted.add(entrant));
  const union = new Set([...predicted, ...stage.starters, ...incoming.flatMap(({ start }) => start?.advance ?? [])]);
  const official = stage.history.at(-1);
  const travellers = [...union].map((entrant): Travel => {
    const inbound = incoming.flatMap(({ latest, from }) => {
      if (!latest?.advance.includes(entrant)) return [];
      const row = latest.rows.find((candidate) => candidate.entrant === entrant);
      return row ? [{ stage: from.rule.id, edition: latest.number, rank: row.rank, ms: row.totalMs }] : [];
    });
    const placement = official?.rows.find((row) => row.entrant === entrant)?.rank ?? null;
    return {
      entrant, name: state.entrants[entrant] ?? entrant, inbound,
      qualified: predicted.has(entrant), actuallyStarted: stage.starters.includes(entrant), placement,
    };
  });
  const order = new Map(stage.starters.map((entrant, index) => [entrant, index]));
  travellers.sort((a, b) => (order.get(a.entrant) ?? Infinity) - (order.get(b.entrant) ?? Infinity)
    || Number(b.qualified) - Number(a.qualified) || a.entrant.localeCompare(b.entrant));
  return {
    stage: stageId, version: state.version, state: stage.state, travellers,
    sources: incoming.map(({ from, latest, start }) => ({
      stage: from.rule.id, name: from.rule.name, currentEdition: latest?.number,
      editionAtStart: start?.number, currentQualifiers: latest?.advance ?? [], historicalQualifiers: start?.advance ?? [],
    })),
    newlyEligible: travellers.filter((row) => stage.state !== "scheduled" && row.qualified && !row.actuallyStarted)
      .map((row) => row.entrant),
    historicalStarters: travellers.filter((row) => row.actuallyStarted && !row.qualified).map((row) => row.entrant),
  };
}

function incomingSources(state: State, stage: Stage) {
  return stage.rule.sources.map((stageId) => {
    const from = stageFor(state, stageId);
    const savedEdition = stage.startBasis.find((item) => item.stage === stageId)?.publication;
    return { from, latest: from.history.at(-1), start: from.history.find((edition) => edition.number === savedEdition) };
  });
}

export type EditionRef = { stage: string; edition: number };
export function publicationFor(state: State, ref: EditionRef): Publication {
  const stage = stageFor(state, ref.stage);
  const plan = stage.history.find((item) => item.number === ref.edition);
  requireRule(plan, "Publication not found", 404);
  return plan;
}

export function qualificationTree(state: State, root: string) {
  stageFor(state, root);
  const route = new Set<string>();
  const seen = new Map<string, { id: string; name: string; state: Stage["state"]; edition?: number }>();
  const links: { from: string; to: string; edition?: number; startersEdition?: number }[] = [];
  const walk = (stage: Stage) => {
    requireRule(!route.has(stage.rule.id), "Stage sources contain a cycle");
    if (seen.has(stage.rule.id)) return;
    route.add(stage.rule.id);
    seen.set(stage.rule.id, { id: stage.rule.id, name: stage.rule.name, state: stage.state,
      edition: stage.history.at(-1)?.number });
    for (const { from, latest, start } of incomingSources(state, stage)) {
      links.push({ from: from.rule.id, to: stage.rule.id, edition: latest?.number, startersEdition: start?.number });
      walk(from);
    }
    route.delete(stage.rule.id);
  };
  walk(stageFor(state, root));
  return { root, version: state.version, stages: [...seen.values()], links };
}
