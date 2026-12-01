const el = (id) => document.getElementById(id);
const usd = (value) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    value,
  );
const today = new Date().toISOString().slice(0, 10);
const names = {
  supplier_return: "Supplier returns",
  supplier_price: "Supplier-only price",
  last_close: "Previous close",
  historical_drift: "Historical drift",
};
let workspace, model, manifest, job, timer;
let forecastRequest = 0;

async function api(path, body) {
  const response = await fetch(
    path,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401)
      throw new Error(
        "Check the Rust API token configured on the console server.",
      );
    if (response.status === 502)
      throw new Error(
        "The Rust API is unreachable. Check its address and restart the service if needed.",
      );
    if (path === "/v1/workspace" && response.status === 404)
      throw new Error(
        "Start the Rust service with serve --console-api to enable workspace access.",
      );
    throw new Error(
      String(data.error || response.statusText).replaceAll("_", " "),
    );
  }
  return data;
}

function notice(message = "") {
  el("notice").hidden = !message;
  el("notice").textContent = message;
}
function guard(fn) {
  return async (event) => {
    event?.preventDefault();
    notice();
    try {
      await fn();
    } catch (error) {
      notice(error.message);
    }
  };
}
function tableRow(values) {
  const row = document.createElement("tr");
  for (const value of values) {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.append(cell);
  }
  return row;
}
function page() {
  const routes = ["evaluation", "forecasts", "datasets"];
  const active = routes.includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : routes[0];
  for (const id of routes) {
    el(id).hidden = id !== active;
    const link = document.querySelector('nav a[href="#' + id + '"]');
    if (id === active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  draw();
}

function draw() {
  if (!model || el("evaluation").hidden) return;
  const rows = model.sessions;
  const canvas = el("chart");
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!rows.length || !w || !h) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const left = 51,
    right = w - 12,
    top = 14,
    bottom = h - 29;
  const values = rows.flatMap((r) => [r.actual_usd, r.expected_usd]);
  const lo = Math.floor(Math.min(...values) / 10) * 10;
  const hi = Math.max(lo + 10, Math.ceil(Math.max(...values) / 10) * 10);
  const x = (i) => left + (i / Math.max(1, rows.length - 1)) * (right - left);
  const y = (v) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  ctx.font = "11px monospace";
  ctx.fillStyle = "#506663";
  ctx.strokeStyle = "#dce5df";
  for (let i = 0; i <= 4; i++) {
    const value = lo + ((hi - lo) * i) / 4;
    ctx.fillText("$" + value.toFixed(0), 0, y(value) + 4);
    ctx.beginPath();
    ctx.moveTo(left, y(value));
    ctx.lineTo(right, y(value));
    ctx.stroke();
  }
  ctx.fillText(rows[0].session, left, h - 7);
  ctx.textAlign = "right";
  ctx.fillText(rows.at(-1).session, right, h - 7);
  for (const [key, color, dash] of [
    ["actual_usd", "#243b49", []],
    ["expected_usd", "#198962", [4, 3]],
  ]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.65;
    ctx.setLineDash(dash);
    ctx.beginPath();
    rows.forEach((row, i) => {
      if (i) ctx.lineTo(x(i), y(row[key]));
      else ctx.moveTo(x(i), y(row[key]));
    });
    ctx.stroke();
  }
  const index = Number(el("session").value);
  const row = rows[index];
  ctx.setLineDash([2, 4]);
  ctx.strokeStyle = "#657d74";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x(index), top);
  ctx.lineTo(x(index), bottom);
  ctx.stroke();
  el("session-value").value =
    row.session +
    " · Actual " +
    usd(row.actual_usd) +
    " · Expected " +
    usd(row.expected_usd);
}

function showModel() {
  el("evaluation-data").hidden = !model;
  el("no-model").hidden = !!model;
  el("holdout-dates").textContent = "";
  if (!model) return;
  const r = model.report;
  el("holdout-dates").textContent = r.holdout_start + " — " + r.holdout_end;
  el("mae").textContent = usd(r[r.selected].mae_usd);
  el("baseline").textContent = usd(r.last_close.mae_usd);
  el("coverage").textContent =
    (100 * r.observed_interval_coverage).toFixed(1) + "%";
  el("chart-subtitle").textContent =
    names[r.selected] +
    " · " +
    model.sessions.length +
    " held-out trading sessions";
  el("session").max = model.sessions.length - 1;
  el("session").value = el("session").max;
  el("comparison").replaceChildren(
    ...Object.entries(names).map(([key, name]) =>
      tableRow([
        name + (key === r.selected ? " (selected)" : ""),
        usd(r[key].mae_usd),
        usd(r[key].rmse_usd),
        r[key].mape_percent.toFixed(2) + "%",
      ]),
    ),
  );
  draw();
}

function companies() {
  const query = el("filter").value.trim().toLowerCase();
  const matches = (manifest?.coverage || []).filter((c) =>
    (c.name + " " + (c.symbol || "")).toLowerCase().includes(query),
  );
  el("companies").replaceChildren(
    ...matches.map((c) =>
      tableRow([
        c.name,
        c.symbol || "Private",
        c.tier,
        c.observations.toLocaleString(),
        c.last || "—",
      ]),
    ),
  );
  if (!matches.length)
    el("companies").append(tableRow(["No matching companies"]));
}
function jobState() {
  const busy = job?.status === "running";
  for (const button of document.querySelectorAll(".job-action"))
    button.disabled = busy;
  el("activate").disabled =
    busy || !manifest || manifest.snapshot === workspace?.active_dataset;
  el("train").disabled = busy || !manifest;
  el("job").textContent = job
    ? [
        job.request.action + " · " + job.status,
        job.started_at,
        job.error,
        job.output_snapshot,
      ]
        .filter(Boolean)
        .join(" · ")
    : "No job in this server session.";
}
async function selectDataset() {
  const id = el("snapshot").value;
  manifest = null;
  el("manifest-details").hidden = true;
  jobState();
  if (!id) return;
  const data = await api("/v1/workspace/datasets/" + id);
  if (el("snapshot").value !== id) return;
  manifest = data;
  el("manifest-details").hidden = false;
  el("dataset-meta").textContent = [
    id === workspace.active_dataset ? "Active input" : "Stored snapshot",
    data.start + " — " + data.through,
    data.coverage.length + " companies",
    data.edge_count + " dependencies",
  ].join(" · ");
  companies();
  jobState();
}
async function forecast() {
  const sequence = ++forecastRequest;
  const date = el("forecast-date").value;
  const output = el("forecast-result");
  output.textContent = "Requesting forecast…";
  let data;
  try {
    data = await api(
      "/v1/companies/nvidia/forecast?" +
        new URLSearchParams({ target: "next_session_close_usd", as_of: date }),
    );
  } catch (error) {
    if (sequence === forecastRequest) output.textContent = error.message;
    return;
  }
  if (sequence !== forecastRequest) return;
  const result = data.result;
  if (result.status !== "available") {
    output.textContent =
      date + " · Unavailable · " + result.reason.replaceAll("_", " ");
    return;
  }
  const price = document.createElement("strong"),
    range = document.createElement("p"),
    issued = document.createElement("p");
  price.textContent = usd(result.expected_close_usd);
  range.textContent =
    "80% empirical interval " +
    result.empirical_interval_80_usd.map(usd).join(" – ") +
    " · Supplier-only estimate " +
    usd(result.supplier_only_estimate_usd) +
    " · Previous close " +
    usd(result.previous_close_usd);
  issued.textContent =
    "Session " +
    date +
    " · Issued " +
    data.issued_at +
    " · " +
    data.issue_timing.replaceAll("_", " ");
  output.replaceChildren(price, range, issued);
  if (workspace && !workspace.archived_sessions.includes(date)) {
    workspace.archived_sessions.unshift(date);
    showArchive();
  }
}
function showArchive() {
  const buttons = workspace.archived_sessions.map((date) => {
    const button = document.createElement("button");
    button.textContent = date;
    button.onclick = guard(async () => {
      el("forecast-date").value = date;
      await forecast();
    });
    return button;
  });
  el("archives").replaceChildren(...buttons);
  if (!buttons.length)
    el("archives").textContent = "No forecasts have been issued.";
}

async function refresh() {
  const selected = el("snapshot").value;
  workspace = await api("/v1/workspace");
  el("connection").textContent = "Rust API connected";
  el("dataset-count").textContent = workspace.datasets.length + " stored";
  el("snapshot").replaceChildren(
    ...workspace.datasets.map(
      (id) =>
        new Option(
          id.slice(0, 16) +
            (id === workspace.active_dataset ? " · active" : ""),
          id,
        ),
    ),
  );
  el("snapshot").value = workspace.datasets.includes(selected)
    ? selected
    : workspace.active_dataset || workspace.datasets[0] || "";
  showArchive();
  await Promise.all([
    selectDataset(),
    (async () => {
      model = workspace.active_model
        ? await api("/v1/workspace/models/" + workspace.active_model)
        : null;
      showModel();
    })(),
  ]);
}
async function poll() {
  clearTimeout(timer);
  try {
    const previous = job;
    job = await api("/v1/workspace/job");
    if (
      !workspace ||
      (previous?.finished_at !== job?.finished_at && job?.status !== "running")
    )
      await refresh();
    jobState();
    if (el("connection").textContent !== "Rust API connected") {
      await refresh();
      notice();
    }
  } catch (error) {
    el("connection").textContent = "Workspace offline";
    notice(error.message);
  } finally {
    timer = setTimeout(poll, job?.status === "running" ? 1200 : 8000);
  }
}
async function start(body) {
  job = await api("/v1/workspace/job", body);
  jobState();
  el("job").scrollIntoView({ block: "nearest" });
  clearTimeout(timer);
  timer = setTimeout(poll, 750);
}

el("forecast-date").value = el("through").value = today;
el("forecast-date").max = el("start").max = el("through").max = today;
el("forecast-form").onsubmit = guard(forecast);
el("snapshot").onchange = guard(selectDataset);
el("filter").oninput = companies;
el("train").onclick = guard(() =>
  start({ action: "train", snapshot: el("snapshot").value }),
);
el("activate").onclick = guard(() =>
  start({ action: "activate", snapshot: el("snapshot").value }),
);
el("import-form").onsubmit = guard(async () => {
  if (el("start").value >= el("through").value)
    throw new Error("Choose an end date after the start date.");
  await start({
    action: "import",
    start: el("start").value,
    through: el("through").value,
  });
});
el("session").oninput = draw;
window.addEventListener("hashchange", page);
new ResizeObserver(draw).observe(el("chart"));
page();
try {
  await refresh();
} catch (error) {
  notice(error.message);
}
await poll();
