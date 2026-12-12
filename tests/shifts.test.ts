import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "../src/calc.js";
import { aggregate, groupBy, recommend, shiftMiles, statsFor, toCSV, validateShift, weekProgress, weekStart, type Shift } from "../src/shifts.js";
import { parsePrefill } from "../src/prefill.js";

const S = { ...DEFAULT_SETTINGS };
let n = 0;
const shift = (p: Partial<Shift>): Shift => ({
  id: String(++n), date: "2026-12-07", zone: "Roswell", daypart: "Dinner", mode: "Earn per Offer",
  onlineMinutes: 180, miles: 60, gross: 120, ...p,
});

test("per-shift gross/h, net/h before taxes, net/mi", () => {
  const st = statsFor(shift({ tollsParking: 3 }), 0.45);
  assert.equal(st.hours, 3);
  assert.equal(st.vehicleCost, 60 * 0.45 + 3); // 30
  assert.equal(st.net, 90);
  assert.equal(st.grossPerHour, 40);
  assert.equal(st.netPerHour, 30);
  assert.equal(st.netPerMile, 1.5);
});

test("odometer miles; typed miles only as fallback", () => {
  assert.equal(shiftMiles(10200.4, 10262.1), 61.7);
  assert.equal(shiftMiles(null, null, 40), 40);
  assert.equal(shiftMiles(100, 90), null);
  assert.equal(shiftMiles(null, 90), null);
});

test("shift validation", () => {
  assert.deepEqual(validateShift(shift({})), []);
  assert.ok(validateShift(shift({ onlineMinutes: 0 })).length);
  assert.ok(validateShift(shift({ activeMinutes: 200 })).some((e) => /Active/.test(e)));
  assert.ok(validateShift(shift({ zone: " " })).length);
  assert.ok(validateShift(shift({ miles: NaN })).length);
});

test("weekly progress toward $500 and hours needed from observed net rate", () => {
  const list = [
    shift({ date: "2026-11-30" }), // previous week (Mon Nov 30 - Sun Dec 6)... is Monday
    shift({ date: "2026-12-07" }), // this week (Mon Dec 7)
    shift({ date: "2026-12-10", gross: 150, miles: 70, onlineMinutes: 240 }),
  ];
  assert.equal(weekStart("2026-12-12"), "2026-12-07"); // Saturday → Monday
  assert.equal(weekStart("2026-12-06"), "2026-11-30"); // Sunday belongs to prior week
  const wp = weekProgress(list, "2026-12-12", S);
  assert.equal(wp.thisWeek.shifts, 2);
  const net = 93 + (150 - 31.5); // 211.5
  assert.ok(Math.abs(wp.thisWeek.net - net) < 1e-9);
  assert.ok(Math.abs(wp.remaining - (500 - net)) < 1e-9);
  const overall = aggregate(list, 0.45);
  assert.ok(Math.abs(wp.observedNetPerHour! - overall.net / overall.hours) < 1e-9);
  assert.ok(Math.abs(wp.hoursNeeded! - (500 - net) / overall.netPerHour!) < 1e-9);
  assert.equal(wp.observedSample.shifts, 3);
  assert.match(wp.note, /3 shifts/);
  assert.match(wp.note, /Small sample/);
  assert.equal(weekProgress([], "2026-12-12", S).hoursNeeded, null);
});

test("goal never auto-changes thresholds; changing cost per mile recomputes history", () => {
  const list = [shift({})];
  const before = JSON.stringify(S);
  weekProgress(list, "2026-12-12", S);
  recommend(groupBy(list, (s) => s.zone, S.costPerMile), "zone");
  assert.equal(JSON.stringify(S), before);
  assert.equal(statsFor(list[0], 0.6).net, 120 - 36);
});

test("zone recommendation waits for sample size", () => {
  const few = [shift({ zone: "Roswell" }), shift({ zone: "Alpharetta", gross: 150 })];
  const r1 = recommend(groupBy(few, (s) => s.zone, 0.45), "zone");
  assert.equal(r1.best, null);
  assert.match(r1.message, /Not enough data/);
  const many = [
    ...[1, 2, 3].map(() => shift({ zone: "Roswell", gross: 110 })),
    ...[1, 2, 3].map(() => shift({ zone: "Alpharetta", gross: 140 })),
  ];
  const rows = groupBy(many, (s) => s.zone, 0.45);
  assert.equal(rows[0].key, "Alpharetta");
  assert.equal(rows[0].shifts, 3);
  const r2 = recommend(rows, "zone");
  assert.equal(r2.best?.key, "Alpharetta");
  assert.match(r2.message, /n=3 shifts, 9\.0 h/);
  assert.match(r2.message, /thresholds are unchanged/);
});

test("CSV export: header, values, escaping, formula injection guard", () => {
  const csv = toCSV([shift({ merchant: 'Joe\'s "Grill", Roswell', zone: "=HYPERLINK(1)" })], 0.45);
  const [header, row] = csv.trim().split("\r\n");
  assert.ok(header.startsWith("date,zone,daypart,mode,online_minutes"));
  assert.ok(header.includes("net_per_hour"));
  assert.ok(row.includes('"Joe\'s ""Grill"", Roswell"'));
  assert.ok(row.includes("'=HYPERLINK(1)"));
  assert.ok(row.includes(",0.45,27,93,40,31,1.55"));
});

test("prefill: Shortcut format keeps only the three numbers", () => {
  const p = parsePrefill("pay=9.00 mi=8.0 min=25");
  assert.deepEqual([p.payout, p.miles, p.minutes], [9, 8, 25]);
  const partial = parsePrefill("pay=$12.50 mi=");
  assert.deepEqual([partial.payout, partial.miles, partial.minutes], [12.5, null, null]);
});

test("prefill: raw on-screen text → numbers only; addresses ignored", () => {
  const text = "$9.50\nGuaranteed (incl. tips)\n8.2 mi\nDeliver by 7:45 PM\n123 Main St, Roswell GA\nJane D.";
  const p = parsePrefill(text);
  assert.deepEqual([p.payout, p.miles, p.minutes], [9.5, 8.2, null]);
  assert.ok(p.notes.some((n) => /No minutes on screen/.test(n)));
  assert.equal(JSON.stringify(p).includes("Main"), false);
  assert.equal(JSON.stringify(p).includes("Jane"), false);
  const none = parsePrefill("hello");
  assert.deepEqual([none.payout, none.miles, none.minutes], [null, null, null]);
});

test("prefill: tolerates common text-recognition slips", () => {
  const p = parsePrefill("S9.50\nGuaranteed\n8.2mi\nDeliver by 7:45 PM\n4 Smith St");
  assert.deepEqual([p.payout, p.miles], [9.5, 8.2]);
  const q = parsePrefill("$ 12.25 total\n3,4 mi");
  assert.deepEqual([q.payout, q.miles], [12.25, 3.4]);
  // words starting with S aren't money
  assert.equal(parsePrefill("Suite 100 Smith").payout, null);
  // status-bar style numbers aren't money or miles
  const r = parsePrefill("7:55 96%");
  assert.deepEqual([r.payout, r.miles, r.minutes], [null, null, null]);
});
