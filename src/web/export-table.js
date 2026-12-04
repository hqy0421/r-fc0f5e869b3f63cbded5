function protect(text) {
  const value = String(text ?? "");
  const number = /^-?\d+(?:\.\d+)?$/.test(value);
  const safe = !number && /^\s*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function exportName(section) {
  const title = section.querySelector("h3")?.textContent ?? "report";
  const name = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return (name || "report") + ".csv";
}

function saveCSV(section) {
  const grid = section.querySelector("table");
  if (!grid) return;
  const rows = [...grid.rows];
  const csv = rows.map((row) => [...row.cells].map((cell) => protect(cell.textContent)).join(",")).join("\r\n");
  const download = document.createElement("a");
  const blob = new Blob(["\ufeff", csv, "\r\n"], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  download.href = url;
  download.download = exportName(section);
  document.body.append(download);
  try {
    download.click();
  } finally {
    download.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function addTableExports(container) {
  for (const section of container.querySelectorAll(".data-report")) {
    if (!section.querySelector("table")) continue;
    const action = document.createElement("button");
    const topic = section.querySelector("h3")?.textContent ?? "report";
    action.type = "button";
    action.className = "screen-action table-export";
    action.textContent = "Save table CSV";
    action.setAttribute("aria-label", `Save ${topic} as CSV`);
    action.addEventListener("click", () => saveCSV(section));
    section.append(action);
  }
}
