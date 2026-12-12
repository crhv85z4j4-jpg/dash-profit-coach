// UI wiring. All math lives in calc.ts / shifts.ts.

import {
  DEFAULT_SETTINGS, isEntered, payChart, quickRule, scoreOffer, validateSettings,
  type OfferInput, type OfferKind, type OfferResult, type Settings, type TimeBreakdown,
} from "./calc.js";
import {
  DAYPARTS, MODES, aggregate, groupBy, recommend, shiftMiles, statsFor, toCSV, toISODate, validateShift, weekProgress,
  type Aggregate, type Daypart, type GroupRow, type Shift, type ShiftMode,
} from "./shifts.js";
import { parsePrefill, type Prefill } from "./prefill.js";
import { readOfferImage, warmUp } from "./ocr.js";
import { clearAll, loadSettings, loadShifts, saveSettings, saveShifts } from "./storage.js";

export const APP_VERSION = "1.2.0";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const money = (x: number | null | undefined) => (isEntered(x) ? (x < 0 ? "-$" : "$") + Math.abs(x).toFixed(2) : "—");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Parse a typed number. Blank → null (not zero). Accepts "$9", "9,50". */
export function parseNum(raw: string): number | null {
  const t = raw.trim().replace(/[$\s]/g, "").replace(",", ".");
  if (t === "") return null;
  if (!/^-?\d*\.?\d*$/.test(t) || t === "." || t === "-") return NaN;
  return Number(t);
}

let settings: Settings = loadSettings();
let shifts: Shift[] = loadShifts();
let kind: OfferKind = "single";
let unverified = false;

// ---------------- tabs ----------------
function showTab(name: string) {
  for (const t of ["offer", "chart", "shifts", "settings"]) $(`tab-${t}`).hidden = t !== name;
  document.querySelectorAll<HTMLButtonElement>(".tabbar button").forEach((b) => {
    if (b.dataset.tab === name) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  if (name === "shifts") renderShifts();
  if (name === "chart") renderChart();
  window.scrollTo(0, 0);
}

// ---------------- offer ----------------
const OFFER_FIELDS = ["payout", "offerMiles", "totalMinutes", "addedMiles", "tolls", "stackCount", "ebtRate", "ebtActive", "ebtTips"];
const BD_KEYS: (keyof TimeBreakdown)[] = ["driving", "pickupWait", "shopping", "dropoff", "repositioning"];

function val(id: string): number | null {
  return parseNum($<HTMLInputElement>(id).value);
}

function setKind(k: OfferKind) {
  kind = k;
  document.querySelectorAll<HTMLButtonElement>("#kind-seg button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.kind === k)));
  document.querySelectorAll<HTMLElement>("#offer-form [data-show]").forEach((el) => {
    el.hidden = !(el.dataset.show ?? "").split(" ").includes(k);
  });
  if (k === "ebt") $<HTMLDetailsElement>("more").open = true;
  document.querySelectorAll<HTMLElement>("#tab-offer [data-label-single]").forEach((el) => {
    const key = `label${k[0].toUpperCase()}${k.slice(1)}` as keyof DOMStringMap;
    el.textContent = el.dataset[key] ?? el.dataset.labelSingle ?? "";
  });
  recompute();
}

function readOffer(): { input: OfferInput; invalid: string[] } {
  const invalid: string[] = [];
  const get = (id: string) => {
    const v = val(id);
    const el = $<HTMLInputElement>(id);
    const bad = Number.isNaN(v);
    el.setAttribute("aria-invalid", String(bad));
    if (bad) invalid.push(el.closest("label")?.querySelector("span")?.textContent ?? id);
    return bad ? null : v;
  };
  const breakdown: TimeBreakdown = {};
  for (const k of BD_KEYS) breakdown[k] = get(`bd-${k}`);
  const input: OfferInput = {
    kind,
    payout: kind === "ebt" ? null : get("payout"),
    offerMiles: get("offerMiles"),
    addedMiles: get("addedMiles"),
    totalMinutes: get("totalMinutes"),
    tollsParking: get("tolls"),
    breakdown,
    stackCount: kind === "stack" ? get("stackCount") : null,
    ebtRatePerActiveHour: kind === "ebt" ? get("ebtRate") : null,
    ebtActiveMinutes: kind === "ebt" ? get("ebtActive") : null,
    ebtKnownTips: kind === "ebt" ? get("ebtTips") : null,
    unverified,
  };
  return { input, invalid };
}

function recompute() {
  const { input, invalid } = readOffer();
  const bdSum = BD_KEYS.reduce((a, k) => a + (input.breakdown?.[k] ?? 0), 0);
  const anyBd = BD_KEYS.some((k) => isEntered(input.breakdown?.[k]));
  $("breakdown-sum").textContent = anyBd ? `= ${bdSum} min` : "(optional; used if Minutes is blank)";
  let r: OfferResult;
  if (invalid.length) {
    r = { verdict: "NEEDS INPUT", reason: `Not a number: ${invalid.join(", ")}.`, missing: invalid, notes: [], warnings: [] };
  } else {
    r = scoreOffer(input, settings);
  }
  renderResult(r);
  renderQuick(r);
}

// ---------------- quick entry: tiles + on-screen keypad ----------------
type Tile = "pay" | "mi" | "min";
let activeTile: Tile = "pay";
/** Next key press replaces the tile's value (set when a tile is selected). */
let freshTile = true;
const tileInput = (t: Tile) => (t === "pay" ? (kind === "ebt" ? "ebtRate" : "payout") : t === "mi" ? "offerMiles" : "totalMinutes");

function selectTile(t: Tile) {
  activeTile = t;
  freshTile = true;
  document.querySelectorAll<HTMLButtonElement>(".tile").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tile === t)));
}

function pressKey(key: string) {
  if (key === "next") {
    selectTile(activeTile === "pay" ? "mi" : activeTile === "mi" ? "min" : "pay");
    return;
  }
  const el = $<HTMLInputElement>(tileInput(activeTile));
  let v = freshTile ? "" : el.value;
  freshTile = false;
  if (key === "back") v = v.slice(0, -1);
  else if (key === ".") { if (!v.includes(".")) v = (v || "0") + "."; }
  else if (/^\d$/.test(key)) {
    const dec = v.split(".")[1];
    if (dec !== undefined && dec.length >= 2) return; // max 2 decimals
    if (v.replace(".", "").length >= 5) return;
    v = v === "0" ? key : v + key;
  }
  el.value = v;
  if (el.classList.contains("unverified")) {
    el.classList.remove("unverified");
    if (unverified && !document.querySelector("#offer-form input.unverified")) endPrefill();
  }
  recompute();
  // $9.50 typed in full → jump to miles
  if (activeTile === "pay" && /\.\d{2}$/.test(v)) selectTile("mi");
}

function renderQuick(r: OfferResult) {
  const show = (t: Tile, id: string) => {
    const el = $<HTMLInputElement>(tileInput(t));
    const tile = document.querySelector<HTMLElement>(`.tile[data-tile="${t}"]`)!;
    $(id).textContent = el.value === "" ? "—" : el.value;
    tile.classList.toggle("unverified", el.classList.contains("unverified"));
  };
  show("pay", "tile-pay");
  show("mi", "tile-mi");
  const minEl = $<HTMLInputElement>("totalMinutes");
  const minTile = document.querySelector<HTMLElement>('.tile[data-tile="min"]')!;
  minTile.classList.toggle("unverified", minEl.classList.contains("unverified"));
  const isEst = minEl.value === "" && r.timeSource === "estimate";
  minTile.classList.toggle("est", isEst);
  $("tile-min-label").textContent = isEst ? "Min (est.)" : r.timeSource === "breakdown" && minEl.value === "" ? "Min (split)" : kind === "addon" ? "Extra min" : "Minutes";
  $("tile-min").textContent = minEl.value !== "" ? minEl.value : r.totalMinutes !== undefined ? `≈${Math.round(r.totalMinutes)}` : "—";

  const qv = $("qv");
  qv.className = "qv " + ({ TAKE: "take", BORDERLINE: "border", PASS: "pass", "NEEDS INPUT": "needs" } as const)[r.verdict];
  $("qv-verdict").textContent = r.verdict;
  $("qv-detail").textContent =
    r.profitPerHour === undefined
      ? (r.missing.includes("verification") ? "Check the numbers" : r.missing.length ? `Need ${r.missing[0]}` : "")
      : `need ${money(r.minPayout)} · ${money(r.profitPerHour)}/hr`;
}

function renderRule() {
  const q = quickRule(settings);
  const floor = Number.isInteger(q.floor) ? `$${q.floor}` : money(q.floor);
  $("rule-text").textContent = `${money(q.fixed)} + ${money(q.perMile)}/mi, min ${floor}`;
}

function renderChart() {
  const q = quickRule(settings);
  $("chart-rule").textContent = `Need at least ${money(q.fixed)} + ${money(q.perMile)} per mile, and never under ${money(q.floor)}.`;
  const rows = payChart(settings);
  $<HTMLTableElement>("chart-table").tBodies[0].innerHTML = rows
    .map((r) => `<tr><td>${r.miles}</td><td>${Math.round(r.minutes)}</td><td><strong>${money(r.minPayout)}</strong></td><td>${money(r.minPayoutPlus10)}</td></tr>`)
    .join("");
  $("chart-basis").textContent =
    `For ${money(settings.hourlyTarget)}/hr profit at ${money(settings.costPerMile)}/mi` +
    (settings.costPerMileConfirmed ? "" : " (placeholder cost)") +
    `, with time estimated as ${settings.baseMinutes} min + ${settings.minutesPerMile} min/mi. ` +
    "Long restaurant waits or added miles back to your zone need more: use the +10 column or the calculator.";
}

function renderResult(r: OfferResult) {
  const box = $("result");
  box.className = "result " + ({ TAKE: "take", BORDERLINE: "border", PASS: "pass", "NEEDS INPUT": "needs" } as const)[r.verdict];
  $("verdict").textContent = r.verdict;
  $("reason").textContent = r.reason;
  const kv = $("kv");
  const wait = $<HTMLTableElement>("wait");
  if (r.profitPerHour === undefined) {
    kv.innerHTML = "";
    wait.hidden = true;
  } else {
    const payLabel = kind === "ebt" ? "Est. pay" : kind === "addon" ? "Extra pay" : "Payout";
    const rows: [string, string, boolean?][] = [
      ["Min payout needed", money(r.minPayout), true],
      ["Profit / hour", money(r.profitPerHour), true],
      ["Est. profit", money(r.profit)],
      [payLabel, money(r.payout)],
      [`Vehicle cost (${r.effectiveMiles!.toFixed(1)} mi × ${money(settings.costPerMile)}${isEntered(readOffer().input.tollsParking) ? " + tolls" : ""})`, money(r.cost)],
      [`Time (${r.timeSource === "breakdown" ? "from breakdown" : r.timeSource === "estimate" ? "ESTIMATE" : "entered"})`, `${r.totalMinutes} min`],
    ];
    kv.innerHTML = rows.map(([k, v, hl]) => `<dt>${esc(k)}</dt><dd${hl ? ' class="hl"' : ""}>${esc(v)}</dd>`).join("");
    wait.hidden = false;
    wait.tBodies[0].innerHTML =
      `<tr><td>As entered</td><td>${money(r.profitPerHour)}</td><td>${money(r.minPayout)}</td></tr>` +
      r.waitScenarios!.map((w) => `<tr><td>+${w.extraMinutes} min wait</td><td>${money(w.profitPerHour)}</td><td>${money(w.minPayout)}</td></tr>`).join("");
  }
  $("warnings").innerHTML = r.warnings.map((w) => `<li>${esc(w)}</li>`).join("");
  $("notes").innerHTML = r.notes.map((n) => `<li>${esc(n)}</li>`).join("");
}

function clearOffer() {
  for (const id of OFFER_FIELDS) $<HTMLInputElement>(id).value = "";
  for (const k of BD_KEYS) $<HTMLInputElement>(`bd-${k}`).value = "";
  endPrefill();
  selectTile("pay");
  recompute();
}

// ---------------- prefill (clipboard, from the optional Shortcut) ----------------
function applyPrefill(text: string) {
  applyNumbers(parsePrefill(text), "");
}

function applyNumbers(p: Prefill, lead: string) {
  const set = (id: string, v: number | null, cents = false) => {
    const el = $<HTMLInputElement>(id);
    el.value = v === null ? "" : cents ? v.toFixed(2) : String(v);
    el.classList.toggle("unverified", v !== null);
  };
  if (kind === "ebt") setKind("single");
  set("payout", p.payout, true);
  set("offerMiles", p.miles);
  set("totalMinutes", p.minutes);
  const found = [p.payout, p.miles, p.minutes].filter((x) => x !== null).length;
  unverified = found > 0;
  $("prefill-banner").hidden = false;
  // With the time estimate on, missing minutes are expected; don't clutter the banner with it.
  const notes = p.notes.filter((n) => !(settings.estimateTime && /^No minutes/.test(n)));
  const missed = [p.payout === null && "pay", p.miles === null && "miles"].filter(Boolean);
  $("prefill-notes").textContent =
    lead +
    (!found ? " No numbers found. Type them in." : missed.length ? ` Couldn't find ${missed.join(" or ")}: type it.` : "") +
    (notes.length ? " " + notes.join(" ") : "");
  if (!found) unverified = false;
  recompute();
}

function endPrefill() {
  unverified = false;
  $("prefill-banner").hidden = true;
  $("prefill-notes").textContent = "";
  document.querySelectorAll("input.unverified").forEach((el) => el.classList.remove("unverified"));
}

function bannerMessage(msg: string) {
  $("prefill-banner").hidden = false;
  $("prefill-notes").textContent = " " + msg;
}

let ocrBusy = false;
async function runOcr(blob: Blob) {
  if (ocrBusy) return;
  ocrBusy = true;
  document.querySelectorAll<HTMLButtonElement>(".shot").forEach((b) => (b.disabled = true));
  endPrefill();
  bannerMessage("Reading the screenshot on this phone…");
  try {
    const r = await readOfferImage(blob);
    applyNumbers(r, ` Read on this phone (${(r.ms / 1000).toFixed(1)} s), picture discarded.`);
  } catch {
    bannerMessage("Couldn't read that picture here (the reader needs one online use first). Type the numbers instead.");
  } finally {
    ocrBusy = false;
    document.querySelectorAll<HTMLButtonElement>(".shot").forEach((b) => (b.disabled = false));
  }
}

/** Paste: an image on the clipboard (iOS screenshot, then Copy and Delete) is read on-device; text is parsed for numbers. */
async function pasteFromClipboard() {
  warmUp().catch(() => {});
  try {
    if (navigator.clipboard && "read" in navigator.clipboard) {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) {
          await runOcr(await item.getType(type));
          return;
        }
      }
      for (const item of items) {
        if (item.types.includes("text/plain")) {
          let text = await (await item.getType("text/plain")).text();
          applyPrefill(text);
          text = "";
          return;
        }
      }
      bannerMessage("Nothing to paste. Take a screenshot, tap its thumbnail, then Done › Copy and Delete.");
      return;
    }
    let text = await (navigator.clipboard as Clipboard).readText();
    applyPrefill(text);
    text = "";
  } catch {
    bannerMessage("Couldn't read the clipboard. Use Choose screenshot or type the numbers.");
  }
}

/** URL-fragment prefill (#pay=..&mi=..&min=..). Fragments never reach the server. Cleared immediately. */
function prefillFromHash() {
  const h = location.hash.slice(1);
  if (!/(^|&)(pay|mi|min)=/.test(h)) return;
  history.replaceState(null, "", location.pathname + location.search);
  const params = new URLSearchParams(h);
  const parts = (["pay", "mi", "min"] as const).filter((k) => params.has(k)).map((k) => `${k}=${params.get(k)}`);
  applyPrefill(parts.join(" "));
}

// ---------------- shifts ----------------
function fillSelect(id: string, opts: readonly string[]) {
  $<HTMLSelectElement>(id).innerHTML = opts.map((o) => `<option>${esc(o)}</option>`).join("");
}

function defaultDaypart(d = new Date()): Daypart {
  const h = d.getHours();
  if (h < 10) return "Breakfast";
  if (h < 14) return "Lunch";
  if (h < 17) return "Afternoon";
  if (h < 21) return "Dinner";
  return "Late night";
}

function resetShiftForm() {
  for (const id of ["s-online-h", "s-online-m", "s-active", "s-gross", "s-odo-start", "s-odo-end", "s-miles", "s-tolls", "s-wait", "s-merchant"])
    $<HTMLInputElement>(id).value = "";
  $<HTMLInputElement>("s-date").value = toISODate(new Date());
  $<HTMLSelectElement>("s-daypart").value = defaultDaypart();
  $("shift-errors").innerHTML = "";
}

function saveShiftFromForm() {
  const n = (id: string) => parseNum($<HTMLInputElement>(id).value);
  const errs: string[] = [];
  const nums: Record<string, number | null> = {};
  for (const id of ["s-online-h", "s-online-m", "s-active", "s-gross", "s-odo-start", "s-odo-end", "s-miles", "s-tolls", "s-wait"]) {
    const v = n(id);
    if (Number.isNaN(v) || (isEntered(v) && v < 0)) errs.push(`${$(id).closest("label")?.querySelector("span")?.firstChild?.textContent?.trim()} isn't a valid number.`);
    nums[id] = Number.isNaN(v) ? null : v;
  }
  const h = nums["s-online-h"], m = nums["s-online-m"];
  const onlineMinutes = isEntered(h) || isEntered(m) ? (h ?? 0) * 60 + (m ?? 0) : NaN;
  const merchant = $<HTMLInputElement>("s-merchant").value.trim();
  const draft: Partial<Shift> = {
    id: (crypto.randomUUID?.() ?? String(Date.now() + Math.random())),
    date: $<HTMLInputElement>("s-date").value,
    zone: $<HTMLInputElement>("s-zone").value.trim(),
    daypart: $<HTMLSelectElement>("s-daypart").value as Daypart,
    mode: $<HTMLSelectElement>("s-mode").value as ShiftMode,
    onlineMinutes,
    activeMinutes: nums["s-active"],
    odometerStart: nums["s-odo-start"],
    odometerEnd: nums["s-odo-end"],
    miles: shiftMiles(nums["s-odo-start"], nums["s-odo-end"], nums["s-miles"]) ?? NaN,
    gross: nums["s-gross"] ?? NaN,
    tollsParking: nums["s-tolls"],
    merchantWaitMinutes: nums["s-wait"],
  };
  if (merchant) draft.merchant = merchant.slice(0, 60);
  errs.push(...validateShift(draft));
  if (errs.length) {
    $("shift-errors").innerHTML = errs.map((e) => `<li>${esc(e)}</li>`).join("");
    return;
  }
  shifts.push(draft as Shift);
  saveShifts(shifts);
  resetShiftForm();
  $<HTMLDetailsElement>("shift-form-wrap").open = false;
  renderShifts();
}

function aggTable(rows: (Aggregate & { key?: string })[], keyLabel?: string): string {
  const head = `<tr>${keyLabel ? `<th>${keyLabel}</th>` : ""}<th>n</th><th>Hours</th><th>Gross/h</th><th>Net/h</th><th>Net/mi</th></tr>`;
  const body = rows
    .map(
      (r) =>
        `<tr>${keyLabel ? `<td>${esc(r.key ?? "")}</td>` : ""}<td>${r.shifts}</td><td>${r.hours.toFixed(1)}</td><td>${money(r.grossPerHour)}</td><td>${money(r.netPerHour)}</td><td>${money(r.netPerMile)}</td></tr>`,
    )
    .join("");
  return `<div class="tablewrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

function groupBlock(rows: GroupRow[], what: string, label: string): string {
  if (!rows.length) return `<p class="hint">No shifts yet.</p>`;
  const rec = recommend(rows, what);
  return aggTable(rows, label) + `<p class="hint">${esc(rec.message)}</p>`;
}

function renderShifts() {
  const cpm = settings.costPerMile;
  const wp = weekProgress(shifts, toISODate(new Date()), settings);
  const placeholder = settings.costPerMileConfirmed ? "" : ` <em class="badge warn">$${cpm.toFixed(2)}/mi placeholder</em>`;
  $("week-card").innerHTML = `
    <h2>This week <small class="hint">(from ${wp.weekStart}, Mon–Sun)</small></h2>
    <div class="big-num">${money(wp.thisWeek.net)} <small class="hint">of ${money(wp.goal)} net before taxes</small></div>
    <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(wp.pct * 100)}"><div></div></div>
    <p>${money(wp.remaining)} to go · ${wp.hoursNeeded === null ? "hours needed: —" : `about <strong>${wp.hoursNeeded.toFixed(1)} h</strong> more online`}</p>
    <p class="hint">${esc(wp.note)}${placeholder}</p>
    <p class="hint">This week: ${wp.thisWeek.shifts} shift(s), ${wp.thisWeek.hours.toFixed(1)} h, gross ${money(wp.thisWeek.gross)}.</p>`;
  // CSP blocks inline style attributes; CSSOM width is allowed
  const bar = $("week-card").querySelector<HTMLDivElement>(".progress > div");
  if (bar) { bar.style.width = `${(wp.pct * 100).toFixed(1)}%`; }

  const all = aggregate(shifts, cpm);
  $("overall").innerHTML = shifts.length ? aggTable([all]) + `<p class="hint">Net = gross − miles × ${money(cpm)}/mi − tolls/parking. Per-hour uses total online time.</p>` : `<p class="hint">No shifts yet.</p>`;
  $("by-zone").innerHTML = groupBlock(groupBy(shifts, (s) => s.zone, cpm), "zone", "Zone");
  $("by-daypart").innerHTML = groupBlock(groupBy(shifts, (s) => `${s.daypart}`, cpm), "daypart", "Daypart");

  const sorted = [...shifts].sort((a, b) => b.date.localeCompare(a.date));
  $("shift-list").innerHTML = sorted.length
    ? sorted
        .map((s) => {
          const st = statsFor(s, cpm);
          return `<div class="shift-item"><div><strong>${esc(s.date)}</strong> · ${esc(s.zone)} · ${esc(s.daypart)} · ${esc(s.mode)}<br>
          ${(s.onlineMinutes / 60).toFixed(1)} h · ${s.miles} mi · gross ${money(s.gross)} · net ${money(st.net)} (${money(st.netPerHour)}/h)${s.merchant ? ` · ${esc(s.merchant)}` : ""}</div>
          <button type="button" class="btn" data-del="${esc(s.id)}">Delete</button></div>`;
        })
        .join("")
    : `<p class="hint">No shifts yet.</p>`;
}

function exportCSV() {
  const csv = toCSV(shifts, settings.costPerMile);
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `dash-shifts-${toISODate(new Date())}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------------- settings ----------------
const NUM_SETTINGS: (keyof Settings)[] = ["hourlyTarget", "minOffer", "costPerMile", "borderlineMargin", "weeklyGoal", "baseMinutes", "minutesPerMile"];

function renderSettings() {
  for (const k of NUM_SETTINGS) $<HTMLInputElement>(`set-${k}`).value = String(settings[k]);
  $<HTMLInputElement>("set-costPerMileConfirmed").checked = settings.costPerMileConfirmed;
  $<HTMLInputElement>("set-estimateTime").checked = settings.estimateTime;
  updateCpmBadge();
  renderRule();
}

function updateCpmBadge() {
  $("cpm-badge").hidden = settings.costPerMileConfirmed;
}

function onSettingsInput() {
  const next: Settings = { ...settings };
  const errs: string[] = [];
  for (const k of NUM_SETTINGS) {
    const el = $<HTMLInputElement>(`set-${k}`);
    const v = parseNum(el.value);
    const bad = v === null || Number.isNaN(v) || v < 0;
    el.setAttribute("aria-invalid", String(bad));
    if (bad) errs.push(`${el.closest("label")?.querySelector("span")?.firstChild?.textContent?.trim()} needs a number (0 or more).`);
    else (next as unknown as Record<string, number>)[k] = v;
  }
  next.costPerMileConfirmed = $<HTMLInputElement>("set-costPerMileConfirmed").checked;
  next.estimateTime = $<HTMLInputElement>("set-estimateTime").checked;
  errs.push(...validateSettings(next));
  $("settings-errors").innerHTML = errs.map((e) => `<li>${esc(e)}</li>`).join("");
  if (errs.length) return; // keep last valid settings
  settings = next;
  saveSettings(settings);
  updateCpmBadge();
  renderRule();
  recompute();
}

// ---------------- boot ----------------
function init() {
  document.querySelectorAll("form").forEach((f) => f.addEventListener("submit", (e) => e.preventDefault()));
  document.querySelectorAll<HTMLButtonElement>(".tabbar button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab!)));
  document.querySelectorAll<HTMLButtonElement>("#kind-seg button").forEach((b) => b.addEventListener("click", () => setKind(b.dataset.kind as OfferKind)));
  $("offer-form").addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.classList.contains("unverified")) t.classList.remove("unverified");
    // editing every prefilled field counts as checking it
    if (unverified && !document.querySelector("#offer-form input.unverified")) endPrefill();
    recompute();
  });
  $("clear-offer").addEventListener("click", clearOffer);
  document.querySelectorAll<HTMLButtonElement>(".tile").forEach((b) => b.addEventListener("click", () => selectTile(b.dataset.tile as Tile)));
  document.querySelectorAll<HTMLButtonElement>("#keypad [data-key]").forEach((b) => b.addEventListener("click", () => pressKey(b.dataset.key!)));
  $("rule").addEventListener("click", () => showTab("chart"));
  $("paste-shot").addEventListener("click", pasteFromClipboard);
  $("pick-shot").addEventListener("click", () => {
    warmUp().catch(() => {}); // load the reader while the photo picker is open
    $<HTMLInputElement>("shot-file").click();
  });
  $<HTMLInputElement>("shot-file").addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ""; // don't hold on to the file
    if (file) runOcr(file);
  });
  $("prefill-ok").addEventListener("click", () => { endPrefill(); recompute(); });
  $("prefill-cancel").addEventListener("click", clearOffer);

  fillSelect("s-daypart", DAYPARTS);
  fillSelect("s-mode", MODES);
  resetShiftForm();
  $("save-shift").addEventListener("click", saveShiftFromForm);
  $("export-csv").addEventListener("click", exportCSV);
  $("shift-list").addEventListener("click", (e) => {
    const id = (e.target as HTMLElement).dataset.del;
    if (!id) return;
    if (!confirm("Delete this shift?")) return;
    shifts = shifts.filter((s) => s.id !== id);
    saveShifts(shifts);
    renderShifts();
  });

  renderSettings();
  $("settings-form").addEventListener("input", onSettingsInput);
  $("reset-settings").addEventListener("click", () => {
    if (!confirm("Reset thresholds to $25/hr, $6 minimum, $0.45/mi placeholder?")) return;
    settings = { ...DEFAULT_SETTINGS };
    saveSettings(settings);
    renderSettings();
    recompute();
  });
  $("wipe-all").addEventListener("click", () => {
    if (!confirm("Delete all shifts and settings from this phone? This can't be undone.")) return;
    clearAll();
    settings = loadSettings();
    shifts = [];
    renderSettings();
    renderShifts();
    recompute();
  });
  $("version").textContent = `Version ${APP_VERSION}. Works offline after the first load.`;

  const updateOnline = () => ($("offline-badge").hidden = navigator.onLine);
  window.addEventListener("online", updateOnline);
  window.addEventListener("offline", updateOnline);
  updateOnline();

  setKind("single");
  prefillFromHash();
  window.addEventListener("hashchange", prefillFromHash);

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("sw.js").catch(() => { /* offline support unavailable */ });
  }
}

init();
