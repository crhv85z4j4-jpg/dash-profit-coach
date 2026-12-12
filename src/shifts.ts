// Shift log math: per-shift and aggregate rates, weekly progress, zone/time
// comparisons with sample sizes, and CSV export. Pure functions.

import { isEntered, roundCents, type Settings } from "./calc.js";

export type Daypart = "Breakfast" | "Lunch" | "Afternoon" | "Dinner" | "Late night";
export const DAYPARTS: Daypart[] = ["Breakfast", "Lunch", "Afternoon", "Dinner", "Late night"];
export type ShiftMode = "Earn per Offer" | "Earn by Time";
export const MODES: ShiftMode[] = ["Earn per Offer", "Earn by Time"];

export interface Shift {
  id: string;
  /** Local date YYYY-MM-DD. */
  date: string;
  zone: string;
  daypart: Daypart;
  mode: ShiftMode;
  onlineMinutes: number;
  activeMinutes?: number | null;
  odometerStart?: number | null;
  odometerEnd?: number | null;
  /** Miles driven; derived from odometer if both readings given. */
  miles: number;
  gross: number;
  tollsParking?: number | null;
  merchantWaitMinutes?: number | null;
  /** Only stored if the driver typed it. Never a customer name or address. */
  merchant?: string | null;
}

export interface ShiftStats {
  hours: number;
  vehicleCost: number;
  net: number;
  grossPerHour: number | null;
  netPerHour: number | null;
  netPerMile: number | null;
  activePct: number | null;
}

export function shiftMiles(odoStart: number | null | undefined, odoEnd: number | null | undefined, typedMiles?: number | null): number | null {
  if (isEntered(odoStart) && isEntered(odoEnd)) {
    const d = odoEnd - odoStart;
    return d >= 0 ? roundCents(d) : null;
  }
  return isEntered(typedMiles) ? typedMiles : null;
}

export function validateShift(s: Partial<Shift>): string[] {
  const errs: string[] = [];
  if (!s.date || !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) errs.push("Date is required.");
  if (!s.zone || !s.zone.trim()) errs.push("Zone is required.");
  if (!isEntered(s.onlineMinutes) || s.onlineMinutes <= 0) errs.push("Online time must be more than 0.");
  if (!isEntered(s.gross) || s.gross < 0) errs.push("Gross payout is required (0 or more).");
  if (isEntered(s.odometerStart) && isEntered(s.odometerEnd) && s.odometerEnd < s.odometerStart)
    errs.push("Odometer end is less than start.");
  if (!isEntered(s.miles) || s.miles < 0) errs.push("Miles are required: enter odometer start and end, or miles driven.");
  if (isEntered(s.activeMinutes) && isEntered(s.onlineMinutes) && s.activeMinutes > s.onlineMinutes)
    errs.push("Active time can't exceed online time.");
  if (isEntered(s.tollsParking) && s.tollsParking < 0) errs.push("Tolls/parking can't be negative.");
  return errs;
}

/** Stats use the CURRENT cost per mile, so replacing the placeholder updates history. */
export function statsFor(shift: Shift, costPerMile: number): ShiftStats {
  const hours = shift.onlineMinutes / 60;
  const vehicleCost = shift.miles * costPerMile + (isEntered(shift.tollsParking) ? shift.tollsParking : 0);
  const net = shift.gross - vehicleCost;
  return {
    hours,
    vehicleCost,
    net,
    grossPerHour: hours > 0 ? shift.gross / hours : null,
    netPerHour: hours > 0 ? net / hours : null,
    netPerMile: shift.miles > 0 ? net / shift.miles : null,
    activePct: isEntered(shift.activeMinutes) && shift.onlineMinutes > 0 ? shift.activeMinutes / shift.onlineMinutes : null,
  };
}

export interface Aggregate {
  shifts: number;
  hours: number;
  miles: number;
  gross: number;
  net: number;
  grossPerHour: number | null;
  netPerHour: number | null;
  netPerMile: number | null;
}

export function aggregate(shifts: Shift[], costPerMile: number): Aggregate {
  let hours = 0, miles = 0, gross = 0, net = 0;
  for (const s of shifts) {
    const st = statsFor(s, costPerMile);
    hours += st.hours;
    miles += s.miles;
    gross += s.gross;
    net += st.net;
  }
  return {
    shifts: shifts.length,
    hours,
    miles,
    gross,
    net,
    grossPerHour: hours > 0 ? gross / hours : null,
    netPerHour: hours > 0 ? net / hours : null,
    netPerMile: miles > 0 ? net / miles : null,
  };
}

/** Monday (local) of the week containing date YYYY-MM-DD, as YYYY-MM-DD. */
export function weekStart(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const dow = (dt.getDay() + 6) % 7; // Mon=0
  dt.setDate(dt.getDate() - dow);
  return toISODate(dt);
}

export function toISODate(dt: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

export interface WeekProgress {
  weekStart: string;
  thisWeek: Aggregate;
  goal: number;
  remaining: number;
  pct: number;
  /** Net/hour used for the projection, from ALL logged shifts. */
  observedNetPerHour: number | null;
  observedSample: { shifts: number; hours: number };
  /** Online hours still needed at the observed net rate; null if no usable rate. */
  hoursNeeded: number | null;
  note: string;
}

export function weekProgress(all: Shift[], today: string, settings: Settings): WeekProgress {
  const ws = weekStart(today);
  const cpm = settings.costPerMile;
  const thisWeek = aggregate(all.filter((s) => weekStart(s.date) === ws), cpm);
  const overall = aggregate(all, cpm);
  const goal = settings.weeklyGoal;
  const remaining = Math.max(0, goal - thisWeek.net);
  const rate = overall.netPerHour;
  let hoursNeeded: number | null = null;
  let note: string;
  if (overall.shifts === 0) {
    note = "Log a shift to estimate the hours you need.";
  } else if (rate === null || rate <= 0) {
    note = "Your observed net/hour isn't positive, so hours needed can't be estimated.";
  } else {
    hoursNeeded = remaining / rate;
    note = `Based on ${overall.shifts} shift${overall.shifts === 1 ? "" : "s"} (${overall.hours.toFixed(1)} h online) at an observed net of $${rate.toFixed(2)}/h before taxes.`;
    if (overall.shifts < 5) note += " Small sample: treat as rough.";
  }
  return {
    weekStart: ws,
    thisWeek,
    goal,
    remaining,
    pct: goal > 0 ? Math.min(1, Math.max(0, thisWeek.net / goal)) : 1,
    observedNetPerHour: rate,
    observedSample: { shifts: overall.shifts, hours: overall.hours },
    hoursNeeded,
    note,
  };
}

export interface GroupRow extends Aggregate {
  key: string;
  enoughData: boolean;
}

/** Minimum sample before a group can be called "best". */
export const MIN_SHIFTS_FOR_RECOMMENDATION = 3;
export const MIN_HOURS_FOR_RECOMMENDATION = 6;

export function groupBy(shifts: Shift[], keyFn: (s: Shift) => string, costPerMile: number): GroupRow[] {
  const map = new Map<string, Shift[]>();
  for (const s of shifts) {
    const k = keyFn(s);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(s);
  }
  const rows: GroupRow[] = [];
  for (const [key, list] of map) {
    const a = aggregate(list, costPerMile);
    rows.push({ key, ...a, enoughData: a.shifts >= MIN_SHIFTS_FOR_RECOMMENDATION && a.hours >= MIN_HOURS_FOR_RECOMMENDATION });
  }
  rows.sort((x, y) => (y.netPerHour ?? -Infinity) - (x.netPerHour ?? -Infinity));
  return rows;
}

export interface Recommendation {
  best: GroupRow | null;
  message: string;
}

/** Only names a "best" group when at least two groups have enough data. Never changes settings. */
export function recommend(rows: GroupRow[], what: string): Recommendation {
  const ready = rows.filter((r) => r.enoughData && r.netPerHour !== null);
  if (ready.length < 2) {
    return {
      best: null,
      message: `Not enough data to recommend a ${what} yet. Need at least 2 ${what}s with ${MIN_SHIFTS_FOR_RECOMMENDATION}+ shifts and ${MIN_HOURS_FOR_RECOMMENDATION}+ hours each (have ${ready.length}).`,
    };
  }
  const best = ready[0];
  return {
    best,
    message: `Best ${what} so far: ${best.key} at $${best.netPerHour!.toFixed(2)}/h net (n=${best.shifts} shifts, ${best.hours.toFixed(1)} h). Your thresholds are unchanged.`,
  };
}

const CSV_COLUMNS = [
  "date", "zone", "daypart", "mode", "online_minutes", "active_minutes", "odometer_start", "odometer_end",
  "miles", "gross", "tolls_parking", "merchant_wait_minutes", "merchant", "cost_per_mile",
  "vehicle_cost", "net_before_taxes", "gross_per_hour", "net_per_hour", "net_per_mile",
] as const;

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(2)) : String(v);
  // Neutralize spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s) && typeof v !== "number") s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(shifts: Shift[], costPerMile: number): string {
  const lines = [CSV_COLUMNS.join(",")];
  const sorted = [...shifts].sort((a, b) => a.date.localeCompare(b.date));
  for (const s of sorted) {
    const st = statsFor(s, costPerMile);
    const row = [
      s.date, s.zone, s.daypart, s.mode, s.onlineMinutes, s.activeMinutes, s.odometerStart, s.odometerEnd,
      s.miles, s.gross, s.tollsParking, s.merchantWaitMinutes, s.merchant, String(costPerMile),
      st.vehicleCost, st.net, st.grossPerHour, st.netPerHour, st.netPerMile,
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
