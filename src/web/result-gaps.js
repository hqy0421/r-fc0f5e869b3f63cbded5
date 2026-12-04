import { make } from "./report-view.js";

function spread(rows) {
  const ranked = rows.filter((item) => item.rank !== null && Number.isFinite(item.totalMs));
  if (!ranked.length) return null;
  const leader = ranked.reduce((first, row) => row.rank < first.rank ? row : first);
  const differences = ranked.map((item) => ({ id: item.entrant, gap: item.totalMs - leader.totalMs, rank: item.rank }));
  const maximum = differences.reduce((value, item) => Math.max(value, item.gap), 0);
  return { leader, maximum, differences };
}

export function gapView(edition, names) {
  const wrapper = make("details");
  wrapper.className = "result-gaps";
  wrapper.append(make("summary", "Gaps to the published leader"));
  const data = spread(edition.rows);
  if (!data) {
    wrapper.append(make("p", "No published rank in this edition."));
    return wrapper;
  }
  wrapper.append(make("p", `Compared with ${names[data.leader.entrant] ?? data.leader.entrant}'s official total.`));
  const items = make("ul");
  for (const row of data.differences) {
    const item = make("li");
    const name = names[row.id] ?? row.id;
    const gap = row.gap / 1000;
    const label = row.rank === data.leader.rank
      ? `${name} · Leader`
      : `${name} · ${gap >= 0 ? "+" : ""}${gap.toFixed(3)} s`;
    item.append(make("span", label));
    if (data.maximum > 0 && row.gap >= 0) {
      const measure = make("meter");
      measure.min = 0;
      measure.max = data.maximum;
      measure.value = row.gap;
      measure.setAttribute("aria-label", `Gap for ${name} in milliseconds`);
      item.append(measure);
    }
    items.append(item);
  }
  wrapper.append(items);
  return wrapper;
}
