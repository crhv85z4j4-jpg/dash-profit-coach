import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, ceilCents, combineStack, estimateMinutes, minimumPayout, payChart, quickRule, scoreOffer, type Settings } from "../src/calc.js";

const S: Settings = { ...DEFAULT_SETTINGS }; // $25/h, $6 min, $0.45/mi placeholder, $3/h margin
const near = (a: number | undefined, b: number, eps = 0.005) => {
  assert.ok(a !== undefined && Math.abs(a - b) < eps, `expected ${b}, got ${a}`);
};

test("defaults are $25/h, $6 minimum, $0.45/mi placeholder", () => {
  assert.equal(S.hourlyTarget, 25);
  assert.equal(S.minOffer, 6);
  assert.equal(S.costPerMile, 0.45);
  assert.equal(S.costPerMileConfirmed, false);
  assert.equal(S.weeklyGoal, 500);
  assert.equal(S.estimateTime, true);
  assert.equal(S.baseMinutes, 10);
  assert.equal(S.minutesPerMile, 2);
});

test("spec case: $9, 8 mi, 25 min at $0.45/mi → $5.40 profit, $12.96/h, $14.02 minimum", () => {
  const r = scoreOffer({ kind: "single", payout: 9, offerMiles: 8, totalMinutes: 25 }, S);
  near(r.cost, 3.6);
  near(r.profit, 5.4);
  assert.equal(r.profitPerHour!.toFixed(2), "12.96");
  assert.equal(r.minPayout, 14.02);
  assert.equal(r.verdict, "PASS");
  assert.match(r.reason, /\$12\.96\/hr/);
  assert.ok(r.notes.some((n) => /placeholder/.test(n)), "placeholder cost is flagged");
  assert.ok(r.notes.some((n) => /tips aren't assumed/.test(n)));
});

test("minimum payout rounds UP to the cent", () => {
  assert.equal(ceilCents(14.0167), 14.02);
  assert.equal(ceilCents(14.01), 14.01); // float noise doesn't add a cent
  assert.equal(ceilCents(0.1 + 0.2), 0.3);
  assert.equal(minimumPayout(3.6, 25, S), 14.02);
  // configured minimum offer wins on tiny trips
  assert.equal(minimumPayout(0.45, 1, S), 6);
});

test("profitable short order → TAKE", () => {
  const r = scoreOffer({ kind: "single", payout: 8.5, offerMiles: 2, totalMinutes: 12 }, S);
  near(r.profit, 7.6);
  near(r.profitPerHour, 38);
  assert.equal(r.minPayout, 6); // 0.90 + 5.00 = 5.90 < $6 minimum
  assert.equal(r.verdict, "TAKE");
});

test("short order paying under the $6 minimum → PASS even with good $/h", () => {
  const r = scoreOffer({ kind: "single", payout: 5, offerMiles: 0.5, totalMinutes: 5 }, S);
  assert.ok(r.profitPerHour! > 25);
  assert.equal(r.verdict, "PASS");
  assert.match(r.reason, /minimum offer/);
});

test("added miles and tolls raise cost and the minimum", () => {
  const base = scoreOffer({ kind: "single", payout: 12, offerMiles: 5, totalMinutes: 20 }, S);
  const more = scoreOffer({ kind: "single", payout: 12, offerMiles: 5, addedMiles: 4, tollsParking: 1, totalMinutes: 20 }, S);
  near(base.cost, 2.25);
  near(more.effectiveMiles, 9);
  near(more.cost, 9 * 0.45 + 1);
  near(more.profit, 12 - 5.05);
  assert.equal(base.minPayout, ceilCents(2.25 + 25 / 3));
  assert.equal(more.minPayout, ceilCents(5.05 + 25 / 3)); // 13.39
  assert.equal(more.minPayout, 13.39);
  assert.equal(base.verdict, "TAKE");
  near(more.profitPerHour, 20.85);
  assert.equal(more.verdict, "PASS"); // 20.85/h is more than $3/h under target
});

test("long wait: same offer drops from TAKE to PASS; +5/+10 min scenarios shown", () => {
  const quick = scoreOffer({ kind: "single", payout: 15, offerMiles: 6, totalMinutes: 25 }, S);
  assert.equal(quick.verdict, "TAKE"); // (15-2.70)/(25/60) = 29.52
  near(quick.waitScenarios![0].profitPerHour, 12.3 / (30 / 60)); // 24.60
  near(quick.waitScenarios![1].profitPerHour, 12.3 / (35 / 60)); // 21.09
  assert.equal(quick.waitScenarios![0].minPayout, ceilCents(2.7 + 25 * 0.5));
  const slow = scoreOffer({
    kind: "single", payout: 15, offerMiles: 6,
    breakdown: { driving: 20, pickupWait: 25, dropoff: 3 },
  }, S);
  assert.equal(slow.timeSource, "breakdown");
  assert.equal(slow.totalMinutes, 48);
  near(slow.profitPerHour, 12.3 / 0.8); // 15.375
  assert.equal(slow.verdict, "PASS");
});

test("breakdown and total disagree → warning, total used (no double counting)", () => {
  const r = scoreOffer({ kind: "single", payout: 15, offerMiles: 6, totalMinutes: 25, breakdown: { driving: 20, pickupWait: 15 } }, S);
  assert.equal(r.totalMinutes, 25);
  assert.equal(r.timeSource, "total");
  assert.equal(r.warnings.length, 1);
});

test("borderline margin is configurable", () => {
  // profit/h = (12 - 2.25)/(25/60) = 23.40, target 25
  const input = { kind: "single" as const, payout: 12, offerMiles: 5, totalMinutes: 25 };
  assert.equal(scoreOffer(input, S).verdict, "BORDERLINE"); // margin $3
  assert.equal(scoreOffer(input, { ...S, borderlineMargin: 1 }).verdict, "PASS");
  assert.equal(scoreOffer(input, { ...S, borderlineMargin: 0 }).verdict, "PASS");
});

test("all three thresholds are editable and drive the math", () => {
  const r = scoreOffer({ kind: "single", payout: 9, offerMiles: 8, totalMinutes: 25 }, { ...S, hourlyTarget: 12, minOffer: 4, costPerMile: 0.3 });
  near(r.cost, 2.4);
  near(r.profitPerHour, 6.6 / (25 / 60));
  assert.equal(r.minPayout, ceilCents(2.4 + 5));
  assert.equal(r.verdict, "TAKE");
});

test("stack is scored as one trip with combined pay, miles and minutes", () => {
  const combined = combineStack([{ payout: 7.5, miles: 4.2 }, { payout: 6.25, miles: 3.1 }]);
  assert.equal(combined.payout, 13.75);
  near(combined.miles!, 7.3);
  const r = scoreOffer({ kind: "stack", payout: combined.payout, offerMiles: combined.miles, totalMinutes: 32, stackCount: 2 }, S);
  near(r.cost, 7.3 * 0.45);
  near(r.profitPerHour, (13.75 - 3.285) / (32 / 60)); // 19.62
  assert.equal(r.minPayout, ceilCents(3.285 + 25 * 32 / 60)); // 16.62
  assert.equal(r.verdict, "PASS");
  assert.ok(r.notes.some((n) => /one trip/.test(n) && /2 orders/.test(n)));
  assert.equal(combineStack([{ payout: 5, miles: null }]).miles, null);
});

test("add-on uses incremental pay, miles and minutes; $6 minimum doesn't apply", () => {
  const r = scoreOffer({ kind: "addon", payout: 4, offerMiles: 1.5, totalMinutes: 7 }, S);
  near(r.cost, 0.675);
  near(r.profitPerHour, 3.325 / (7 / 60)); // 28.50
  assert.equal(r.minPayout, ceilCents(0.675 + 25 * 7 / 60)); // 3.5917 → 3.60, not $6
  assert.equal(r.minPayout, 3.6);
  assert.equal(r.verdict, "TAKE");
  const weak = scoreOffer({ kind: "addon", payout: 2, offerMiles: 3, totalMinutes: 12 }, S);
  assert.equal(weak.verdict, "PASS");
});

test("Earn by Time: base from active minutes, only known tips, $/h over total minutes", () => {
  const r = scoreOffer({
    kind: "ebt", ebtRatePerActiveHour: 18, ebtActiveMinutes: 30, ebtKnownTips: 3, offerMiles: 7, totalMinutes: 40,
  }, S);
  near(r.payout, 12); // 18 × 0.5 + 3
  near(r.profit, 12 - 3.15);
  near(r.profitPerHour, 8.85 / (40 / 60)); // 13.28
  assert.equal(r.verdict, "PASS");
  const noTips = scoreOffer({ kind: "ebt", ebtRatePerActiveHour: 18, ebtActiveMinutes: 30, offerMiles: 7, totalMinutes: 40 }, S);
  near(noTips.payout, 9);
  assert.ok(noTips.notes.some((n) => /No tips counted/.test(n)));
  const missing = scoreOffer({ kind: "ebt", offerMiles: 7, totalMinutes: 40 }, S);
  assert.equal(missing.verdict, "NEEDS INPUT");
  assert.deepEqual(missing.missing, ["hourly rate per active hour", "active minutes"]);
});

test("missing inputs → NEEDS INPUT, blanks are never silent zeroes", () => {
  const NOEST = { ...S, estimateTime: false };
  const r = scoreOffer({ kind: "single" }, NOEST);
  assert.equal(r.verdict, "NEEDS INPUT");
  assert.deepEqual(r.missing, ["total minutes", "payout", "offer miles"]);
  // with the time estimate on, blank minutes come from miles, so only pay and miles are asked for
  assert.deepEqual(scoreOffer({ kind: "single" }, S).missing, ["payout", "offer miles"]);
  assert.equal(scoreOffer({ kind: "single", payout: 9, offerMiles: 8 }, NOEST).verdict, "NEEDS INPUT");
  assert.equal(r.profitPerHour, undefined);
  assert.equal(r.minPayout, undefined);
  const noMiles = scoreOffer({ kind: "single", payout: 9, totalMinutes: 25 }, S);
  assert.equal(noMiles.verdict, "NEEDS INPUT");
  assert.match(noMiles.reason, /offer miles/);
  const nanInput = scoreOffer({ kind: "single", payout: NaN, offerMiles: 8, totalMinutes: 25 }, S);
  assert.equal(nanInput.verdict, "NEEDS INPUT");
  // blank added miles is called out, not silently zeroed
  const ok = scoreOffer({ kind: "single", payout: 9, offerMiles: 8, totalMinutes: 25 }, S);
  assert.ok(ok.notes.some((n) => /No added miles entered/.test(n)));
});

test("zero minutes → NEEDS INPUT, no division by zero", () => {
  const r = scoreOffer({ kind: "single", payout: 9, offerMiles: 8, totalMinutes: 0 }, S);
  assert.equal(r.verdict, "NEEDS INPUT");
  assert.match(r.reason, /more than 0 minutes/);
  assert.equal(r.profitPerHour, undefined);
  const bd = scoreOffer({ kind: "single", payout: 9, offerMiles: 8, breakdown: { driving: 0 } }, S);
  assert.equal(bd.verdict, "NEEDS INPUT");
});

test("negative values and unverified prefills are rejected", () => {
  assert.equal(scoreOffer({ kind: "single", payout: -1, offerMiles: 8, totalMinutes: 25 }, S).verdict, "NEEDS INPUT");
  const u = scoreOffer({ kind: "single", payout: 9, offerMiles: 8, totalMinutes: 25, unverified: true }, S);
  assert.equal(u.verdict, "NEEDS INPUT");
  assert.match(u.reason, /verified/);
  assert.equal(u.profitPerHour, undefined);
});

test("TAKE exactly at the minimum payout", () => {
  const r = scoreOffer({ kind: "single", payout: 14.02, offerMiles: 8, totalMinutes: 25 }, S);
  assert.equal(r.verdict, "TAKE");
  const under = scoreOffer({ kind: "single", payout: 14.01, offerMiles: 8, totalMinutes: 25 }, S);
  assert.equal(under.verdict, "BORDERLINE"); // 24.98/h
});

test("time estimate: blank minutes → 10 + 2 min/mi, clearly labeled", () => {
  assert.equal(estimateMinutes(8, S), 26);
  const r = scoreOffer({ kind: "single", payout: 9, offerMiles: 8 }, S);
  assert.equal(r.timeSource, "estimate");
  assert.equal(r.totalMinutes, 26);
  assert.equal(r.minPayout, ceilCents(3.6 + 25 * 26 / 60)); // 14.44
  assert.equal(r.minPayout, 14.44);
  assert.ok(r.notes.some((n) => /ESTIMATE/.test(n)));
  // added miles count toward the estimate too
  assert.equal(scoreOffer({ kind: "single", payout: 9, offerMiles: 8, addedMiles: 3 }, S).totalMinutes, 32);
  // typed minutes always win over the estimate
  assert.equal(scoreOffer({ kind: "single", payout: 9, offerMiles: 8, totalMinutes: 25 }, S).timeSource, "total");
  // breakdown beats the estimate as well
  assert.equal(scoreOffer({ kind: "single", payout: 9, offerMiles: 8, breakdown: { pickupWait: 20, driving: 16 } }, S).totalMinutes, 36);
});

test("quick rule: fixed + per mile, rounded up, matches or beats the exact minimum", () => {
  const q = quickRule(S);
  assert.equal(q.fixed, 4.17); // 25 × 10/60 = 4.1667
  assert.equal(q.perMile, 1.29); // 0.45 + 25 × 2/60 = 1.2833
  assert.equal(q.floor, 6);
  for (const row of payChart(S)) {
    const rule = Math.max(q.floor, q.fixed + q.perMile * row.miles);
    assert.ok(rule >= row.minPayout - 1e-9, `rule ${rule} under exact ${row.minPayout} at ${row.miles} mi`);
    assert.ok(rule - row.minPayout < 0.1 + 0.01 * row.miles, "rule stays close to exact");
  }
  const q2 = quickRule({ ...S, hourlyTarget: 30, costPerMile: 0.6, baseMinutes: 12, minutesPerMile: 2.5 });
  assert.equal(q2.fixed, 6);
  assert.equal(q2.perMile, 1.85);
});

test("pay chart: 1–20 miles, $6 floor on short trips, +10 min column", () => {
  const rows = payChart(S);
  assert.equal(rows.length, 20);
  assert.deepEqual(rows[0], { miles: 1, minutes: 12, minPayout: 6, minPayoutPlus10: ceilCents(0.45 + 25 * 22 / 60) });
  const r8 = rows[7];
  assert.equal(r8.miles, 8);
  assert.equal(r8.minPayout, 14.44);
  assert.equal(r8.minPayoutPlus10, ceilCents(3.6 + 25 * 36 / 60)); // 18.60
});
