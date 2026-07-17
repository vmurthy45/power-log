"use strict";
/* Power Log — offline-first electricity tracker. Data lives in localStorage on this device. */

/* App config — the only block that differs between Power Log and Water Log. */
const CFG = {
  ls: "powerlog.v1",
  lsTheme: "powerlog.theme",
  noun: "bill",
  unit: "kWh",
  usageWord: "electricity",
  csvUsageHead: "kWh used",
  csvUsageMatch: "kwh",
  peakSeason: "winter", // when usage is expected to peak (southern hemisphere)
};

/* ---------------- state & storage ---------------- */
let entries = [];          // {id,date,provider,usage,cost,days|null}
let editingId = null;
let rangeSel = { kind: "all" };   // {kind:"all"} | {kind:"months",n} | {kind:"year",y}
let currentTab = "add";

function load() {
  try {
    const raw = localStorage.getItem(CFG.ls);
    if (raw) { entries = JSON.parse(raw).entries || []; return; }
  } catch (e) { /* corrupted store — start fresh */ }
  entries = [];
}
function save() {
  localStorage.setItem(CFG.ls, JSON.stringify({ v: 1, entries }));
}
function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(36).slice(2));
}

/* ---------------- rates (app-specific: electricity tariff) ---------------- */
const RATES_LS = "powerlog.rates";
let rates = null; // {unitRate ¢/kWh, dailyFixed ¢/day, gst:boolean}

function loadRates() {
  try { rates = JSON.parse(localStorage.getItem(RATES_LS)); } catch (e) { rates = null; }
  if (rates && !(rates.unitRate > 0)) rates = null;
}

// Cost from tariff, matching how the bill itself rounds: each line to the cent,
// GST on the subtotal. Returns {lines:[[label,amount]], total} or null if not computable.
function computeCost(usage, days) {
  if (!rates || !(usage > 0)) return null;
  if (rates.dailyFixed > 0 && !(days > 0)) return null; // can't prorate the fixed charge
  const lines = [];
  let total = +(usage * rates.unitRate / 100).toFixed(2);
  lines.push([`${fmtUsage(usage)} kWh × ${rates.unitRate}¢`, total]);
  if (rates.dailyFixed > 0) {
    const f = +(days * rates.dailyFixed / 100).toFixed(2);
    lines.push([`${days} days × ${rates.dailyFixed}¢`, f]);
    total = +(total + f).toFixed(2);
  }
  if (rates.gst) {
    const g = +(total * 0.15).toFixed(2);
    lines.push(["GST 15%", g]);
    total = +(total + g).toFixed(2);
  }
  return { lines, total };
}

function renderRatesForm() {
  $("#rUnit").value = rates ? rates.unitRate : "";
  $("#rFixed").value = rates && rates.dailyFixed ? rates.dailyFixed : "";
  $("#rGst").checked = rates ? !!rates.gst : true;
}

function onSaveRates() {
  const unitRate = parseFloat($("#rUnit").value);
  const dailyFixed = parseFloat($("#rFixed").value);
  if (unitRate > 0) {
    rates = { unitRate, dailyFixed: dailyFixed > 0 ? dailyFixed : 0, gst: $("#rGst").checked };
    localStorage.setItem(RATES_LS, JSON.stringify(rates));
    toast("Rates saved — cost now auto-calculates");
  } else {
    rates = null;
    localStorage.removeItem(RATES_LS);
    toast("Rates cleared — enter cost manually");
  }
  renderRatesForm();
}

/* ---------------- derived data ---------------- */
function sorted() {
  return [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

// Adds .rate ($/unit), .effDays (given, else gap since previous bill), .perDay, .costPerDay
function derived() {
  const list = sorted().map((e) => ({ ...e }));
  let prevDate = null;
  for (const e of list) {
    e.rate = e.usage > 0 ? e.cost / e.usage : null;
    let days = e.days > 0 ? e.days : null;
    if (days == null && prevDate) {
      const gap = Math.round((Date.parse(e.date) - Date.parse(prevDate)) / 86400000);
      if (gap > 0) days = gap;
    }
    e.effDays = days;
    e.perDay = days ? e.usage / days : null;
    e.costPerDay = days ? e.cost / days : null;
    prevDate = e.date;
  }
  return list;
}

function inRange(e) {
  if (rangeSel.kind === "months") {
    const d = new Date();
    d.setMonth(d.getMonth() - rangeSel.n);
    return e.date >= d.toISOString().slice(0, 10);
  }
  if (rangeSel.kind === "year") return e.date.slice(0, 4) === rangeSel.y;
  return true;
}

/* ---------------- formatting ---------------- */
const fmtMoney = (n, dp = 2) => "$" + n.toLocaleString("en-NZ", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const fmtInt = (n) => Math.round(n).toLocaleString("en-NZ");
const fmtUsage = (n) => n.toLocaleString("en-NZ", { maximumFractionDigits: n < 10 ? 2 : n < 100 ? 1 : 0 });
const fmtRate = (v) => (v < 1 ? (v * 100).toFixed(1) + "¢" : fmtMoney(v));
const fmtNZDate = (iso) => { const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtMonth = (key) => { const [y, m] = key.split("-"); return MONTHS[+m - 1] + " " + y.slice(2); };
const fmtTick = (ms) => { const d = new Date(ms); return MONTHS[d.getMonth()] + " " + String(d.getFullYear()).slice(2); };

/* ---------------- tiny DOM helpers ---------------- */
const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
const SVGNS = "http://www.w3.org/2000/svg";
function sv(tag, attrs) {
  const n = document.createElementNS(SVGNS, tag);
  for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
  return n;
}
let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

/* ---------------- tabs ---------------- */
function switchTab(name) {
  currentTab = name;
  document.querySelectorAll(".tab").forEach((s) => { s.hidden = s.id !== "tab-" + name; });
  document.querySelectorAll(".tabbar button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  if (name === "history") renderHistory();
  if (name === "dash") renderDash();
  if (name === "data") renderData();
  if (name === "add" && !editingId) prepAddForm();
  window.scrollTo(0, 0);
}

/* ---------------- add / edit form ---------------- */
function lastEntry() {
  const list = sorted();
  return list.length ? list[list.length - 1] : null;
}
function providers() {
  const count = {};
  for (const e of entries) if (e.provider) count[e.provider] = (count[e.provider] || 0) + 1;
  return Object.keys(count).sort((a, b) => count[b] - count[a]);
}

function prepAddForm() {
  editingId = null;
  costTouched = false;
  $("#addTitle").textContent = "Add " + CFG.noun;
  $("#saveBtn").textContent = "Save " + CFG.noun;
  $("#cancelEditBtn").hidden = true;
  $("#deleteBtn").hidden = true;
  $("#billForm").reset();
  const now = new Date();
  $("#fDate").value = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const last = lastEntry();
  if (last) $("#fProvider").value = last.provider || "";
  $("#daysHint").textContent = last
    ? `Leave blank to count the days since the previous ${CFG.noun} (${fmtNZDate(last.date)}).`
    : `Leave blank to count the days since the previous ${CFG.noun}.`;
  renderProviderChips();
  updateLiveCalc();
}

function renderProviderChips() {
  const box = $("#providerChips");
  box.textContent = "";
  for (const s of providers().slice(0, 4)) {
    const b = el("button", null, s);
    b.type = "button";
    b.addEventListener("click", () => { $("#fProvider").value = s; updateLiveCalc(); });
    box.appendChild(b);
  }
  const dl = $("#providerList");
  dl.textContent = "";
  for (const s of providers()) {
    const o = document.createElement("option");
    o.value = s;
    dl.appendChild(o);
  }
}

function formDays() {
  const explicit = parseInt($("#fDays").value, 10);
  if (explicit > 0) return explicit;
  const date = $("#fDate").value;
  if (!editingId && date) {
    const last = lastEntry();
    if (last && last.date < date) {
      const gap = Math.round((Date.parse(date) - Date.parse(last.date)) / 86400000);
      if (gap > 0) return gap;
    }
  }
  return null;
}

let costTouched = false; // user typed in the cost field — stop auto-filling it

function updateLiveCalc() {
  const usage = parseFloat($("#fUsage").value);
  const days = formDays();
  const box = $("#liveCalc");
  box.textContent = "";
  const calc = computeCost(usage, days);
  if (calc && !costTouched) $("#fCost").value = calc.total.toFixed(2);
  const cost = parseFloat($("#fCost").value);
  if (calc) {
    for (const [label, amt] of calc.lines) {
      const s = el("div");
      s.append(label + "  ");
      s.appendChild(el("strong", null, fmtMoney(amt)));
      box.appendChild(s);
    }
    const t = el("div");
    t.append("Calculated total ");
    t.appendChild(el("strong", null, fmtMoney(calc.total)));
    if (costTouched && cost > 0 && Math.abs(cost - calc.total) > 0.005) t.append(" — using your entered cost");
    box.appendChild(t);
  } else if (usage > 0 && cost > 0) {
    const s = el("div");
    s.append("Effective rate ");
    s.appendChild(el("strong", null, fmtRate(cost / usage) + "/" + CFG.unit));
    box.appendChild(s);
  }
  if (usage > 0 && days) {
    const s = el("div");
    s.append(`Over ${days} days that's `);
    s.appendChild(el("strong", null, fmtUsage(usage / days) + " " + CFG.unit + "/day"));
    if (cost > 0) {
      s.append(" · ");
      s.appendChild(el("strong", null, fmtMoney(cost / days) + "/day"));
    }
    box.appendChild(s);
  }
  box.hidden = box.childNodes.length === 0;
}

function onSubmitBill(ev) {
  ev.preventDefault();
  const days = parseInt($("#fDays").value, 10);
  const entry = {
    id: editingId || uid(),
    date: $("#fDate").value,
    provider: $("#fProvider").value.trim(),
    usage: parseFloat($("#fUsage").value),
    cost: parseFloat($("#fCost").value),
    days: days > 0 ? days : null,
  };
  if (!entry.date || !(entry.usage > 0) || !(entry.cost >= 0)) {
    toast("Please fill in all fields"); return;
  }
  if (editingId) {
    entries = entries.map((e) => (e.id === editingId ? entry : e));
    save();
    toast(CFG.noun[0].toUpperCase() + CFG.noun.slice(1) + " updated");
    editingId = null;
    switchTab("history");
  } else {
    entries.push(entry);
    save();
    toast(`Saved — ${fmtUsage(entry.usage)} ${CFG.unit} for ${fmtMoney(entry.cost)}`);
    prepAddForm();
  }
}

function startEdit(id) {
  const e = entries.find((x) => x.id === id);
  if (!e) return;
  editingId = id;
  costTouched = true; // keep the saved cost unless the user changes it
  switchTab("add");
  $("#addTitle").textContent = "Edit " + CFG.noun;
  $("#saveBtn").textContent = "Save changes";
  $("#cancelEditBtn").hidden = false;
  $("#deleteBtn").hidden = false;
  $("#fDate").value = e.date;
  $("#fProvider").value = e.provider;
  $("#fUsage").value = e.usage;
  $("#fCost").value = e.cost;
  $("#fDays").value = e.days || "";
  $("#daysHint").textContent = "Leave blank to count the days since the previous " + CFG.noun + ".";
  renderProviderChips();
  updateLiveCalc();
}

/* ---------------- history ---------------- */
function renderHistory() {
  const list = derived().reverse();
  const box = $("#historyList");
  box.textContent = "";
  const totalSpend = list.reduce((s, e) => s + e.cost, 0);
  const totalUsage = list.reduce((s, e) => s + e.usage, 0);
  $("#historySummary").textContent = list.length
    ? `${list.length} ${CFG.noun}${list.length === 1 ? "" : "s"} · ${fmtUsage(totalUsage)} ${CFG.unit} · ${fmtMoney(totalSpend, 0)} total`
    : "";
  if (!list.length) {
    box.appendChild(el("div", "empty", `No ${CFG.noun}s yet — add your first one.`));
    return;
  }
  let month = "";
  for (const e of list) {
    const mk = e.date.slice(0, 7);
    if (mk !== month) {
      month = mk;
      const [y, m] = mk.split("-");
      box.appendChild(el("div", "month-head", MONTHS[+m - 1] + " " + y));
    }
    const row = el("button", "fill-row");
    row.type = "button";
    const left = el("div");
    const l1 = el("div", "l1", e.provider || "Unknown provider");
    if (e.perDay != null) l1.appendChild(el("span", "badge", fmtUsage(e.perDay) + " " + CFG.unit + "/day"));
    const l2 = el("div", "l2",
      `${fmtNZDate(e.date)} · ${fmtUsage(e.usage)} ${CFG.unit}` + (e.effDays ? ` · ${e.effDays} days` : ""));
    left.append(l1, l2);
    const right = el("div", "r");
    right.appendChild(el("div", "cost", fmtMoney(e.cost)));
    if (e.rate != null) right.appendChild(el("div", "econ-pill", fmtRate(e.rate) + "/" + CFG.unit));
    row.append(left, right);
    row.addEventListener("click", () => startEdit(e.id));
    box.appendChild(row);
  }
}

/* ---------------- dashboard ---------------- */
function dataYears() {
  const ys = new Set(entries.map((e) => e.date.slice(0, 4)));
  return [...ys].sort().reverse();
}
function renderRangeChips() {
  const box = $("#rangeChips");
  box.textContent = "";
  const defs = [
    ["All", { kind: "all" }],
    ["6 mo", { kind: "months", n: 6 }],
    ["12 mo", { kind: "months", n: 12 }],
    ["24 mo", { kind: "months", n: 24 }],
    ...dataYears().map((y) => [y, { kind: "year", y }]),
  ];
  for (const [label, sel] of defs) {
    const btn = el("button", null, label);
    if (sel.kind === rangeSel.kind && sel.n === rangeSel.n && sel.y === rangeSel.y) btn.classList.add("on");
    btn.addEventListener("click", () => { rangeSel = sel; renderDash(); });
    box.appendChild(btn);
  }
}

function renderDash() {
  const all = derived();
  const bills = all.filter((e) => inRange(e));
  renderRangeChips();
  renderTiles(bills);
  renderUsageChart(bills);
  renderDailyChart(bills);
  renderRateChart(bills);
  renderSpendChart(bills);
  renderProviderChart(bills);
  renderInsights(all, bills);
}

function monthsSpanned(bills) {
  if (bills.length < 2) return 0;
  const ts = bills.map((e) => Date.parse(e.date));
  return (Math.max(...ts) - Math.min(...ts)) / 86400000 / 30.44;
}

function renderTiles(bills) {
  const box = $("#tiles");
  box.textContent = "";
  const spend = bills.reduce((s, e) => s + e.cost, 0);
  const usage = bills.reduce((s, e) => s + e.usage, 0);
  const avgRate = usage ? spend / usage : 0;
  const dayed = bills.filter((e) => e.effDays);
  const totDays = dayed.reduce((s, e) => s + e.effDays, 0);
  const totDayUsage = dayed.reduce((s, e) => s + e.usage, 0);
  const totDayCost = dayed.reduce((s, e) => s + e.cost, 0);
  const perDay = totDays ? totDayUsage / totDays : 0;
  const costDay = totDays ? totDayCost / totDays : 0;
  const months = monthsSpanned(bills);
  const nStr = bills.length + (bills.length === 1 ? ` ${CFG.noun}` : ` ${CFG.noun}s`);
  const tiles = [
    ["Total usage", usage ? fmtUsage(usage) : "–", CFG.unit, nStr],
    ["Total spend", spend ? fmtMoney(spend, spend >= 1000 ? 0 : 2) : "–", "", bills.length ? "avg " + fmtMoney(spend / bills.length) + ` per ${CFG.noun}` : ""],
    ["Avg unit rate", avgRate ? fmtRate(avgRate) : "–", "/" + CFG.unit, "usage-weighted, incl. fixed charges"],
    ["Daily usage", perDay ? fmtUsage(perDay) : "–", CFG.unit + "/day", totDays ? "across " + fmtInt(totDays) + " days" : ""],
    ["Daily cost", costDay ? fmtMoney(costDay) : "–", "/day", ""],
    ["Monthly spend", months > 0.5 ? fmtMoney(spend / months, 0) : "–", "/mo", months > 0.5 ? "averaged over " + months.toFixed(1) + " months" : ""],
  ];
  for (const [label, value, unit, note] of tiles) {
    const t = el("div", "tile");
    t.appendChild(el("div", "t-label", label));
    const v = el("div", "t-value", value);
    if (unit) v.appendChild(el("span", "t-unit", unit));
    t.appendChild(v);
    t.appendChild(el("div", "t-note", note));
    box.appendChild(t);
  }
}

/* ---------------- chart primitives ---------------- */
function niceTicks(min, max, n = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  let step = mag;
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= step0) { step = m * mag; break; }
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 1e6; v += step) ticks.push(+v.toFixed(6));
  return { lo, hi, ticks };
}

function clearChart(box) { box.textContent = ""; }

function makeTip(box) {
  const tip = el("div", "viz-tip");
  tip.hidden = true;
  box.appendChild(tip);
  return tip;
}
function placeTip(tip, box, px, py) {
  tip.hidden = false;
  const bw = box.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
  let x = px + 12;
  if (x + tw > bw - 4) x = px - tw - 12;
  let y = py - th - 10;
  if (y < 0) y = py + 14;
  tip.style.left = Math.max(2, x) + "px";
  tip.style.top = y + "px";
}
function tipRow(tip, label, value, strongValue) {
  const r = el("div");
  if (strongValue) {
    r.appendChild(el("span", "v", value));
    if (label) { r.append(" "); r.append(label); }
  } else {
    r.append(label + (label ? " " : ""));
    r.appendChild(el("span", null, value));
  }
  tip.appendChild(r);
}

// Generic time-series line chart with crosshair + tooltip.
// pts: [{x(ms), y, tipLines:[{v,label,strong}]}] sorted by x
function lineChart(box, pts, { fmtY, height = 200 }) {
  clearChart(box);
  if (pts.length < 2) { box.appendChild(el("div", "empty", "Not enough data in this range.")); return; }
  const W = Math.max(box.clientWidth, 280), H = height;
  const M = { l: 40, r: 14, t: 12, b: 24 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const { lo, hi, ticks } = niceTicks(Math.min(...ys), Math.max(...ys));
  const X = (v) => M.l + ((v - x0) / (x1 - x0 || 1)) * iw;
  const Y = (v) => M.t + (1 - (v - lo) / (hi - lo || 1)) * ih;

  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img" });

  for (const t of ticks) {
    svg.appendChild(sv("line", { x1: M.l, x2: W - M.r, y1: Y(t), y2: Y(t), stroke: "var(--grid)", "stroke-width": 1 }));
    const txt = sv("text", { x: M.l - 7, y: Y(t) + 3.5, "text-anchor": "end" });
    txt.textContent = fmtY(t);
    svg.appendChild(txt);
  }
  svg.appendChild(sv("line", { x1: M.l, x2: W - M.r, y1: Y(lo), y2: Y(lo), stroke: "var(--axis)", "stroke-width": 1 }));

  // x ticks: ~4 evenly spread
  const nT = Math.min(4, pts.length);
  const seen = new Set();
  for (let i = 0; i < nT; i++) {
    const p = pts[Math.round((i * (pts.length - 1)) / (nT - 1 || 1))];
    const lab = fmtTick(p.x);
    if (seen.has(lab)) continue;
    seen.add(lab);
    const anchor = i === 0 ? "start" : i === nT - 1 ? "end" : "middle";
    const txt = sv("text", { x: X(p.x), y: H - 7, "text-anchor": anchor });
    txt.textContent = lab;
    svg.appendChild(txt);
  }

  // area wash + line
  const dLine = pts.map((p, i) => (i ? "L" : "M") + X(p.x).toFixed(1) + " " + Y(p.y).toFixed(1)).join(" ");
  const dArea = dLine + ` L ${X(pts[pts.length - 1].x).toFixed(1)} ${Y(lo)} L ${X(pts[0].x).toFixed(1)} ${Y(lo)} Z`;
  svg.appendChild(sv("path", { d: dArea, fill: "var(--series-wash)" }));
  svg.appendChild(sv("path", { d: dLine, fill: "none", stroke: "var(--series-1)", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));

  // dots with surface ring
  const dots = [];
  for (const p of pts) {
    svg.appendChild(sv("circle", { cx: X(p.x), cy: Y(p.y), r: 5.5, fill: "var(--surface)" }));
    const d = sv("circle", { cx: X(p.x), cy: Y(p.y), r: 3.5, fill: "var(--series-1)" });
    svg.appendChild(d);
    dots.push(d);
  }

  // end label (selective direct label)
  const lastP = pts[pts.length - 1];
  const endTxt = sv("text", { x: X(lastP.x) - 4, y: Y(lastP.y) - 9, "text-anchor": "end", class: "dl" });
  endTxt.textContent = fmtY(lastP.y);
  svg.appendChild(endTxt);

  // crosshair + tooltip
  const cross = sv("line", { y1: M.t, y2: H - M.b, stroke: "var(--axis)", "stroke-width": 1, opacity: 0 });
  svg.appendChild(cross);
  const tip = makeTip(box);
  let hi_i = -1;
  function onMove(ev) {
    const rect = svg.getBoundingClientRect();
    const mx = ((ev.clientX - rect.left) / rect.width) * W;
    let best = 0, bd = Infinity;
    pts.forEach((p, i) => { const d = Math.abs(X(p.x) - mx); if (d < bd) { bd = d; best = i; } });
    const p = pts[best];
    cross.setAttribute("x1", X(p.x)); cross.setAttribute("x2", X(p.x));
    cross.setAttribute("opacity", 1);
    if (hi_i >= 0) dots[hi_i].setAttribute("r", 3.5);
    dots[best].setAttribute("r", 5);
    hi_i = best;
    tip.textContent = "";
    for (const l of p.tipLines) tipRow(tip, l.label, l.v, l.strong);
    placeTip(tip, box, (X(p.x) / W) * rect.width, (Y(p.y) / H) * rect.height);
  }
  function onLeave() {
    cross.setAttribute("opacity", 0);
    tip.hidden = true;
    if (hi_i >= 0) dots[hi_i].setAttribute("r", 3.5);
    hi_i = -1;
  }
  svg.addEventListener("pointermove", onMove);
  svg.addEventListener("pointerdown", onMove);
  svg.addEventListener("pointerleave", onLeave);
  box.appendChild(svg);
}

// Vertical bar chart (monthly). bars: [{label, y, tipLines}]
function barChart(box, bars, { fmtY, height = 200 }) {
  clearChart(box);
  if (!bars.length) { box.appendChild(el("div", "empty", "Not enough data in this range.")); return; }
  const W = Math.max(box.clientWidth, 280), H = height;
  const M = { l: 44, r: 8, t: 12, b: 24 };
  const iw = W - M.l - M.r, ih = H - M.t - M.b;
  const { lo, hi, ticks } = niceTicks(0, Math.max(...bars.map((b) => b.y), 1));
  const Y = (v) => M.t + (1 - (v - lo) / (hi - lo || 1)) * ih;
  const band = iw / bars.length;
  const bw = Math.min(24, Math.max(3, band - 2)); // 2px surface gap between bars

  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img" });
  for (const t of ticks) {
    svg.appendChild(sv("line", { x1: M.l, x2: W - M.r, y1: Y(t), y2: Y(t), stroke: "var(--grid)", "stroke-width": 1 }));
    const txt = sv("text", { x: M.l - 7, y: Y(t) + 3.5, "text-anchor": "end" });
    txt.textContent = fmtY(t);
    svg.appendChild(txt);
  }
  svg.appendChild(sv("line", { x1: M.l, x2: W - M.r, y1: Y(0), y2: Y(0), stroke: "var(--axis)", "stroke-width": 1 }));

  const tip = makeTip(box);
  const rects = [];
  bars.forEach((b, i) => {
    const cx = M.l + band * i + band / 2;
    const x = cx - bw / 2;
    const yTop = Y(b.y), y0 = Y(0);
    const h = Math.max(y0 - yTop, 0);
    const r = Math.min(4, bw / 2, h); // rounded data-end, square baseline
    const d = h <= 0 ? "" :
      `M ${x} ${y0} L ${x} ${yTop + r} Q ${x} ${yTop} ${x + r} ${yTop} L ${x + bw - r} ${yTop} Q ${x + bw} ${yTop} ${x + bw} ${yTop + r} L ${x + bw} ${y0} Z`;
    const path = sv("path", { d, fill: "var(--series-1)" });
    svg.appendChild(path);
    rects.push(path);
    // hit area = full band height
    const hit = sv("rect", { x: M.l + band * i, y: M.t, width: band, height: ih, fill: "transparent" });
    hit.addEventListener("pointermove", (ev) => {
      rects.forEach((p) => p.setAttribute("opacity", 1));
      path.setAttribute("opacity", 0.75);
      tip.textContent = "";
      for (const l of b.tipLines) tipRow(tip, l.label, l.v, l.strong);
      const rect = svg.getBoundingClientRect();
      placeTip(tip, box, (cx / W) * rect.width, (yTop / H) * rect.height);
    });
    hit.addEventListener("pointerleave", () => { path.setAttribute("opacity", 1); tip.hidden = true; });
    svg.appendChild(hit);
  });

  // x labels: up to 6
  const every = Math.ceil(bars.length / 6);
  bars.forEach((b, i) => {
    if (i % every && i !== bars.length - 1) return;
    const txt = sv("text", { x: M.l + band * i + band / 2, y: H - 7, "text-anchor": "middle" });
    txt.textContent = b.label;
    svg.appendChild(txt);
  });
  box.appendChild(svg);
}

// Horizontal bars for provider comparison. rows: [{label, y(rate), n}]
function hbarChart(box, rows, { fmtY }) {
  clearChart(box);
  if (!rows.length) { box.appendChild(el("div", "empty", "Not enough data in this range.")); return; }
  const W = Math.max(box.clientWidth, 280);
  const rowH = 34, M = { l: 8, r: 52, t: 4, b: 4 };
  const H = M.t + M.b + rows.length * rowH;
  const iw = W - M.l - M.r;
  const maxV = Math.max(...rows.map((r) => r.y));
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img" });
  const tip = makeTip(box);
  rows.forEach((r, i) => {
    const yTop = M.t + i * rowH;
    const name = sv("text", { x: M.l, y: yTop + 12, "text-anchor": "start", fill: "var(--ink-2)" });
    name.textContent = r.label + "  ·  " + r.n + (r.n === 1 ? ` ${CFG.noun}` : ` ${CFG.noun}s`);
    svg.appendChild(name);
    const bw = Math.max((r.y / maxV) * iw, 2);
    const bh = 10, by = yTop + 17;
    const rad = Math.min(4, bh / 2, bw);
    const d = `M ${M.l} ${by} L ${M.l + bw - rad} ${by} Q ${M.l + bw} ${by} ${M.l + bw} ${by + rad} L ${M.l + bw} ${by + bh - rad} Q ${M.l + bw} ${by + bh} ${M.l + bw - rad} ${by + bh} L ${M.l} ${by + bh} Z`;
    svg.appendChild(sv("path", { d, fill: "var(--series-1)" }));
    const val = sv("text", { x: M.l + bw + 7, y: by + bh - 1, "text-anchor": "start", class: "dl" });
    val.textContent = fmtY(r.y);
    svg.appendChild(val);
    const hit = sv("rect", { x: 0, y: yTop, width: W, height: rowH, fill: "transparent" });
    hit.addEventListener("pointermove", () => {
      tip.textContent = "";
      tipRow(tip, "/" + CFG.unit + " average", fmtY(r.y), true);
      tipRow(tip, "", `${r.label} · ${r.n} ${r.n === 1 ? CFG.noun : CFG.noun + "s"}`);
      const rect = svg.getBoundingClientRect();
      placeTip(tip, box, (M.l + bw) / W * rect.width, (yTop / H) * rect.height + 10);
    });
    hit.addEventListener("pointerleave", () => { tip.hidden = true; });
    svg.appendChild(hit);
  });
  box.appendChild(svg);
}

/* ---------------- dashboard charts ---------------- */
function monthlyAgg(bills) {
  const byMonth = new Map();
  for (const e of bills) {
    const k = e.date.slice(0, 7);
    const m = byMonth.get(k) || { spend: 0, usage: 0, n: 0 };
    m.spend += e.cost; m.usage += e.usage; m.n++;
    byMonth.set(k, m);
  }
  if (!byMonth.size) return [];
  // continuous month axis from first to last
  const keys = [...byMonth.keys()].sort();
  const out = [];
  let [y, m] = keys[0].split("-").map(Number);
  const [ey, em] = keys[keys.length - 1].split("-").map(Number);
  while (y < ey || (y === ey && m <= em)) {
    const k = `${y}-${String(m).padStart(2, "0")}`;
    out.push([k, byMonth.get(k) || { spend: 0, usage: 0, n: 0 }]);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

function renderUsageChart(bills) {
  const bars = monthlyAgg(bills).map(([k, v]) => ({
    label: fmtMonth(k), y: v.usage,
    tipLines: [
      { v: fmtUsage(v.usage) + " " + CFG.unit, label: "", strong: true },
      { v: `${fmtMonth(k)} · ${v.n} ${CFG.noun}${v.n === 1 ? "" : "s"} · ${fmtMoney(v.spend)}`, label: "" },
    ],
  }));
  barChart($("#chartUsage"), bars, { fmtY: (v) => fmtInt(v) });
}

function renderDailyChart(bills) {
  const pts = bills
    .filter((e) => e.perDay != null)
    .map((e) => ({
      x: Date.parse(e.date), y: e.perDay,
      tipLines: [
        { v: fmtUsage(e.perDay) + " " + CFG.unit + "/day", label: "", strong: true },
        { v: `${fmtNZDate(e.date)} · ${e.provider || "—"}`, label: "" },
        { v: `${fmtUsage(e.usage)} ${CFG.unit} over ${e.effDays} days`, label: "" },
      ],
    }));
  lineChart($("#chartDaily"), pts, { fmtY: (v) => fmtUsage(v) });
}

function renderRateChart(bills) {
  const pts = bills
    .filter((e) => e.rate != null)
    .map((e) => ({
      x: Date.parse(e.date), y: e.rate,
      tipLines: [
        { v: fmtRate(e.rate) + "/" + CFG.unit, label: "", strong: true },
        { v: `${fmtNZDate(e.date)} · ${e.provider || "—"}`, label: "" },
        { v: `${fmtUsage(e.usage)} ${CFG.unit} for ${fmtMoney(e.cost)}`, label: "" },
      ],
    }));
  lineChart($("#chartRate"), pts, { fmtY: (v) => (v < 1 ? (v * 100).toFixed(0) + "¢" : "$" + v.toFixed(2)) });
}

function renderSpendChart(bills) {
  const bars = monthlyAgg(bills).map(([k, v]) => ({
    label: fmtMonth(k), y: v.spend,
    tipLines: [
      { v: fmtMoney(v.spend), label: "", strong: true },
      { v: `${fmtMonth(k)} · ${v.n} ${CFG.noun}${v.n === 1 ? "" : "s"} · ${fmtUsage(v.usage)} ${CFG.unit}`, label: "" },
    ],
  }));
  barChart($("#chartSpend"), bars, { fmtY: (v) => "$" + fmtInt(v) });
}

function renderProviderChart(bills) {
  const agg = new Map();
  for (const e of bills) {
    if (!e.provider) continue;
    const a = agg.get(e.provider) || { spend: 0, usage: 0, n: 0 };
    a.spend += e.cost; a.usage += e.usage; a.n++;
    agg.set(e.provider, a);
  }
  const rows = [...agg.entries()]
    .filter(([, a]) => a.usage > 0)
    .map(([label, a]) => ({ label, y: a.spend / a.usage, n: a.n }))
    .sort((a, b) => a.y - b.y);
  hbarChart($("#chartProviders"), rows, { fmtY: (v) => (v < 1 ? (v * 100).toFixed(1) + "¢" : "$" + v.toFixed(2)) });
}

/* ---------------- insights ---------------- */
const SEASONS = {
  summer: ["12", "01", "02"],
  winter: ["06", "07", "08"],
};

function renderInsights(all, bills) {
  const ul = $("#insightsList");
  ul.textContent = "";
  const add = (emoji, frag) => {
    const li = el("li");
    li.appendChild(el("span", "em", emoji));
    const d = el("div");
    d.append(...frag);
    li.appendChild(d);
    ul.appendChild(li);
  };
  const b = (t) => el("strong", null, t);
  if (!bills.length) { add("·", [`No ${CFG.noun}s in this range.`]); return; }

  // highest / lowest usage month
  const months = monthlyAgg(bills).filter(([, v]) => v.n > 0);
  if (months.length >= 3) {
    const sortedM = [...months].sort((a, b2) => a[1].usage - b2[1].usage);
    const lo = sortedM[0], hi = sortedM[sortedM.length - 1];
    add("📈", [`Biggest month: `, b(fmtMonth(hi[0])), ` at `, b(fmtUsage(hi[1].usage) + " " + CFG.unit),
      ` (${fmtMoney(hi[1].spend)}). Lightest: `, b(fmtMonth(lo[0])), ` at ${fmtUsage(lo[1].usage)} ${CFG.unit}.`]);
  }

  // seasonal comparison (peak season vs opposite), lifetime data
  const seasonal = {};
  for (const e of all.filter((x) => x.perDay != null)) {
    for (const season of Object.keys(SEASONS)) {
      if (SEASONS[season].includes(e.date.slice(5, 7))) {
        (seasonal[season] = seasonal[season] || []).push(e);
      }
    }
  }
  const peak = CFG.peakSeason, off = peak === "winter" ? "summer" : "winter";
  if ((seasonal[peak] || []).length >= 2 && (seasonal[off] || []).length >= 2) {
    const avg = (arr) => arr.reduce((s, e) => s + e.usage, 0) / arr.reduce((s, e) => s + e.effDays, 0);
    const pAvg = avg(seasonal[peak]), oAvg = avg(seasonal[off]);
    const pct = oAvg > 0 ? Math.round(((pAvg - oAvg) / oAvg) * 100) : 0;
    const pctTxt = pct ? ` — ${Math.abs(pct)}% ${pct > 0 ? "higher" : "lower"}.` : ".";
    add("🌗", [`Across all your data, ${peak} runs `, b(fmtUsage(pAvg) + ` ${CFG.unit}/day`),
      ` vs ${fmtUsage(oAvg)} in ${off}${pctTxt}`]);
  }

  // rate trend: latest vs range average
  const rated = bills.filter((e) => e.rate != null);
  if (rated.length >= 3) {
    const latest = rated[rated.length - 1];
    const totU = rated.reduce((s, e) => s + e.usage, 0);
    const avgRate = rated.reduce((s, e) => s + e.cost, 0) / totU;
    const diff = ((latest.rate - avgRate) / avgRate) * 100;
    if (Math.abs(diff) >= 3) {
      add(diff > 0 ? "💸" : "✅", [`Your latest effective rate of `, b(fmtRate(latest.rate) + "/" + CFG.unit),
        ` is `, b(Math.abs(diff).toFixed(0) + "% " + (diff > 0 ? "above" : "below")), ` your average for this range.`]);
    } else {
      add("✅", [`Your latest effective rate of `, b(fmtRate(latest.rate) + "/" + CFG.unit), ` is in line with your average.`]);
    }
  }

  // cadence + monthly spend
  const dates = bills.map((e) => Date.parse(e.date)).sort((a, b2) => a - b2);
  if (dates.length >= 3) {
    const spend = bills.reduce((s, e) => s + e.cost, 0);
    const span = (dates[dates.length - 1] - dates[0]) / 86400000 / 30.44;
    if (span > 0.5) {
      add("🗓", [`That works out to about `, b(fmtMoney(spend / span, 0)), ` per month on ${CFG.usageWord}.`]);
    }
  }

  // provider comparison (≥2 providers with ≥2 bills each)
  const agg = new Map();
  for (const e of bills) {
    if (!e.provider) continue;
    const a = agg.get(e.provider) || { spend: 0, usage: 0, n: 0 };
    a.spend += e.cost; a.usage += e.usage; a.n++;
    agg.set(e.provider, a);
  }
  const multi = [...agg.entries()].filter(([, a]) => a.n >= 2 && a.usage > 0)
    .map(([s, a]) => ({ s, p: a.spend / a.usage, n: a.n }))
    .sort((a, b2) => a.p - b2.p);
  if (multi.length >= 2) {
    const lo = multi[0], hi2 = multi[multi.length - 1];
    const perDay = bills.filter((e) => e.perDay != null);
    const avgDaily = perDay.length ? perDay.reduce((s, e) => s + e.usage, 0) / perDay.reduce((s, e) => s + e.effDays, 0) : 0;
    const frag = [b(lo.s), ` has been your cheapest provider at `, b(fmtRate(lo.p) + "/" + CFG.unit),
      ` — ${fmtRate(hi2.p - lo.p)}/${CFG.unit} less than ${hi2.s}.`];
    if (avgDaily) frag.push(` At your usage that's about `, b(fmtMoney((hi2.p - lo.p) * avgDaily * 30.44, 0)), ` per month.`);
    add("🏷", frag);
  }

  // year-over-year: latest bill's month vs same month last year
  const latest = bills[bills.length - 1];
  if (latest) {
    const mk = latest.date.slice(0, 7);
    const [y, m] = mk.split("-");
    const prevKey = (Number(y) - 1) + "-" + m;
    const cur = all.filter((e) => e.date.slice(0, 7) === mk);
    const prev = all.filter((e) => e.date.slice(0, 7) === prevKey);
    if (cur.length && prev.length) {
      const cu = cur.reduce((s, e) => s + e.usage, 0);
      const pu = prev.reduce((s, e) => s + e.usage, 0);
      if (pu > 0) {
        const pct = Math.round(((cu - pu) / pu) * 100);
        add("🔁", [`${MONTHS[+m - 1]} usage is `, b((pct >= 0 ? "+" : "") + pct + "%"),
          ` vs ${MONTHS[+m - 1]} last year (${fmtUsage(cu)} vs ${fmtUsage(pu)} ${CFG.unit}).`]);
      }
    }
  }
}

/* ---------------- data tab: export / import ---------------- */
function toCSV() {
  const head = `Date,Provider,${CFG.csvUsageHead},Total cost,Days in period,Rate per ${CFG.unit},${CFG.unit} per day`;
  const esc = (s) => (/[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
  const lines = derived().map((e) => [
    e.date, esc(e.provider || ""), e.usage, e.cost.toFixed(2), e.days ?? "",
    e.rate != null ? e.rate.toFixed(4) : "", e.perDay != null ? e.perDay.toFixed(2) : "",
  ].join(","));
  return head + "\n" + lines.join("\n") + "\n";
}
function csvFileName() {
  return CFG.ls.split(".")[0].replace("log", "-log") + "-" + new Date().toISOString().slice(0, 10) + ".csv";
}
function exportCSV() {
  const blob = new Blob([toCSV()], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = csvFileName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast("CSV downloaded");
}
async function shareCSV() {
  const file = new File([toCSV()], csvFileName(), { type: "text/csv" });
  try {
    await navigator.share({ files: [file], title: document.title + " export" });
  } catch (e) { /* user cancelled the share sheet */ }
}

function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}
function parseDateCell(s) {
  s = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}
function importCSV(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) throw new Error("No data rows found");
  const head = rows[0].map((h) => h.toLowerCase());
  const col = (name) => head.findIndex((h) => h.includes(name));
  const iDate = col("date"), iProvider = col("provider"),
    iUsage = col(CFG.csvUsageMatch), iCost = col("cost"), iDays = col("days");
  if (iDate < 0 || iUsage < 0 || iCost < 0) throw new Error(`Missing Date / ${CFG.csvUsageHead} / Total cost columns`);
  const out = [];
  for (const r of rows.slice(1)) {
    const date = parseDateCell(r[iDate] || "");
    if (!date) continue;
    const usage = parseFloat(r[iUsage]);
    const cost = parseFloat(String(r[iCost] ?? "").replace(/[$\s]/g, ""));
    if (!(usage > 0) || !(cost >= 0)) continue;
    const days = iDays >= 0 ? parseInt(r[iDays], 10) : NaN;
    out.push({
      id: uid(), date,
      provider: iProvider >= 0 ? (r[iProvider] || "").trim() : "",
      usage, cost,
      days: days > 0 ? days : null,
    });
  }
  if (!out.length) throw new Error("No valid rows found");
  return out;
}

function renderData() {
  renderRatesForm();
  $("#dataSummary").textContent =
    `${entries.length} ${CFG.noun}${entries.length === 1 ? "" : "s"} on this device.`;
  $("#shareBtn").hidden = !(navigator.share && navigator.canShare &&
    navigator.canShare({ files: [new File(["x"], "x.csv", { type: "text/csv" })] }));
}

/* ---------------- theme ---------------- */
function applyTheme() {
  const t = localStorage.getItem(CFG.lsTheme) || "auto";
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
}
function cycleTheme() {
  const order = ["auto", "light", "dark"];
  const cur = localStorage.getItem(CFG.lsTheme) || "auto";
  const next = order[(order.indexOf(cur) + 1) % order.length];
  localStorage.setItem(CFG.lsTheme, next);
  applyTheme();
  toast("Theme: " + next);
  if (currentTab === "dash") renderDash();
}

/* ---------------- wire up ---------------- */
function init() {
  load();
  loadRates();
  applyTheme();

  document.querySelectorAll(".tabbar button").forEach((b) =>
    b.addEventListener("click", () => {
      if (editingId && b.dataset.tab !== "add") { editingId = null; }
      switchTab(b.dataset.tab);
    }));

  $("#billForm").addEventListener("submit", onSubmitBill);
  // must run before updateLiveCalc so a hand-typed cost isn't auto-filled over
  $("#fCost").addEventListener("input", () => { costTouched = true; });
  ["fUsage", "fCost", "fDays", "fDate"].forEach((id) =>
    $("#" + id).addEventListener("input", updateLiveCalc));
  $("#saveRatesBtn").addEventListener("click", onSaveRates);
  $("#cancelEditBtn").addEventListener("click", () => { editingId = null; switchTab("history"); });
  $("#deleteBtn").addEventListener("click", () => {
    if (!editingId) return;
    const e = entries.find((x) => x.id === editingId);
    if (confirm(`Delete the ${fmtNZDate(e.date)} ${CFG.noun}${e.provider ? " from " + e.provider : ""}?`)) {
      entries = entries.filter((x) => x.id !== editingId);
      save();
      editingId = null;
      toast(CFG.noun[0].toUpperCase() + CFG.noun.slice(1) + " deleted");
      switchTab("history");
    }
  });

  $("#themeBtn").addEventListener("click", cycleTheme);
  $("#exportBtn").addEventListener("click", exportCSV);
  $("#shareBtn").addEventListener("click", shareCSV);
  $("#importBtn").addEventListener("click", () => $("#importFile").click());
  $("#importFile").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = "";
    if (!f) return;
    try {
      const imported = importCSV(await f.text());
      if (confirm(`Replace the ${entries.length} records on this device with ${imported.length} imported records?`)) {
        entries = imported;
        save();
        toast("Imported " + imported.length + " records");
        renderData();
      }
    } catch (err) {
      alert("Couldn't import that file: " + err.message);
    }
  });
  $("#wipeBtn").addEventListener("click", () => {
    if (confirm(`Erase ALL ${CFG.usageWord} data from this device? Consider exporting a CSV first.`) &&
        confirm("Really erase everything? This cannot be undone.")) {
      entries = [];
      save();
      toast("All data erased");
      renderData();
    }
  });

  let rT = null;
  window.addEventListener("resize", () => {
    clearTimeout(rT);
    rT = setTimeout(() => { if (currentTab === "dash") renderDash(); }, 200);
  });

  switchTab("add");

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}

init();
