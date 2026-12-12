// Offer math for Dash Profit Coach. Pure functions, no DOM, fully unit-tested.
// Every number here comes from what the driver typed (or verified after a prefill).
// Nothing is assumed about hidden tips.

export type Verdict = "TAKE" | "BORDERLINE" | "PASS" | "NEEDS INPUT";
export type OfferKind = "single" | "stack" | "addon" | "ebt";

export interface Settings {
  /** Profit per hour target, after vehicle cost, before taxes. */
  hourlyTarget: number;
  /** Lowest shown payout worth taking for a new (non add-on) offer. */
  minOffer: number;
  /** Vehicle cost per mile. Default 0.45 is a PLACEHOLDER, not a measured cost. */
  costPerMile: number;
  /** True once the driver confirms costPerMile is their real figure. */
  costPerMileConfirmed: boolean;
  /** Profit/hour this far below target is BORDERLINE instead of PASS ($/hr). */
  borderlineMargin: number;
  /** Weekly profit goal (after vehicle cost, before taxes). */
  weeklyGoal: number;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  hourlyTarget: 25,
  minOffer: 6,
  costPerMile: 0.45,
  costPerMileConfirmed: false,
  borderlineMargin: 3,
  weeklyGoal: 500,
});

/** Minutes split so time is not counted twice. Each is optional. */
export interface TimeBreakdown {
  driving?: number | null;
  pickupWait?: number | null;
  shopping?: number | null;
  dropoff?: number | null;
  repositioning?: number | null;
}

export const BREAKDOWN_LABELS: Record<keyof TimeBreakdown, string> = {
  driving: "Driving",
  pickupWait: "Pickup wait",
  shopping: "Shopping",
  dropoff: "Drop-off",
  repositioning: "Repositioning",
};

export interface OfferInput {
  kind: OfferKind;
  /** Shown payout. For add-ons: the extra pay only. Not used for Earn by Time. */
  payout?: number | null;
  /** Miles shown in the offer. For add-ons: extra miles only. */
  offerMiles?: number | null;
  /** Miles NOT already in the offer (drive to store, back to zone...). Blank = none entered. */
  addedMiles?: number | null;
  /** Estimated total minutes for the whole trip (or the extra minutes for an add-on). */
  totalMinutes?: number | null;
  /** Optional split of the minutes. Used when totalMinutes is blank. */
  breakdown?: TimeBreakdown;
  tollsParking?: number | null;
  /** Earn by Time: hourly base rate paid per ACTIVE hour. */
  ebtRatePerActiveHour?: number | null;
  /** Earn by Time: estimated active minutes (base is paid on these only). */
  ebtActiveMinutes?: number | null;
  /** Earn by Time: tips the app has actually shown you. Unknown tips are not counted. */
  ebtKnownTips?: number | null;
  /** Number of orders in a stack (display only). */
  stackCount?: number | null;
  /** True while prefilled numbers have not been checked against the Dasher app. */
  unverified?: boolean;
}

export interface WaitScenario {
  extraMinutes: number;
  profitPerHour: number;
  minPayout: number;
}

export interface OfferResult {
  verdict: Verdict;
  reason: string;
  missing: string[];
  notes: string[];
  warnings: string[];
  payout?: number;
  effectiveMiles?: number;
  cost?: number;
  profit?: number;
  totalMinutes?: number;
  timeSource?: "total" | "breakdown";
  profitPerHour?: number;
  minPayout?: number;
  /** How far payout is above (+) or below (-) the minimum payout. */
  payoutGap?: number;
  waitScenarios?: WaitScenario[];
}

/** Treat null/undefined/NaN/blank as "not entered". */
export function isEntered(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Round to cents for display/storage (half away from zero). */
export function roundCents(x: number): number {
  return Math.round((x + Number.EPSILON * Math.sign(x)) * 100) / 100;
}

/**
 * Round UP to the nearest cent. A tiny tolerance stops float noise
 * (e.g. 14.000000000002) from adding a cent.
 */
export function ceilCents(x: number): number {
  return Math.ceil(x * 100 - 1e-7) / 100;
}

export function breakdownTotal(b: TimeBreakdown | undefined): number | null {
  if (!b) return null;
  let sum = 0;
  let any = false;
  for (const k of Object.keys(BREAKDOWN_LABELS) as (keyof TimeBreakdown)[]) {
    const v = b[k];
    if (isEntered(v)) {
      sum += v;
      any = true;
    }
  }
  return any ? sum : null;
}

/** Profit-per-hour floor payout: max(min offer, cost + target × hours), rounded up to the cent. */
export function minimumPayout(cost: number, minutes: number, s: Settings, applyMinOffer = true): number {
  const byRate = cost + s.hourlyTarget * (minutes / 60);
  return ceilCents(applyMinOffer ? Math.max(s.minOffer, byRate) : byRate);
}

export function validateSettings(s: Settings): string[] {
  const errs: string[] = [];
  if (!isEntered(s.hourlyTarget) || s.hourlyTarget < 0) errs.push("Hourly target must be 0 or more.");
  if (!isEntered(s.minOffer) || s.minOffer < 0) errs.push("Minimum offer must be 0 or more.");
  if (!isEntered(s.costPerMile) || s.costPerMile < 0) errs.push("Cost per mile must be 0 or more.");
  if (!isEntered(s.borderlineMargin) || s.borderlineMargin < 0) errs.push("Borderline margin must be 0 or more.");
  if (!isEntered(s.weeklyGoal) || s.weeklyGoal < 0) errs.push("Weekly goal must be 0 or more.");
  return errs;
}

const money = (x: number) => (x < 0 ? "-$" : "$") + Math.abs(x).toFixed(2);

export function scoreOffer(input: OfferInput, s: Settings): OfferResult {
  const missing: string[] = [];
  const notes: string[] = [];
  const warnings: string[] = [];
  const isAddon = input.kind === "addon";
  const isEbt = input.kind === "ebt";

  const settingErrors = validateSettings(s);
  if (settingErrors.length) {
    return { verdict: "NEEDS INPUT", reason: settingErrors.join(" "), missing: ["settings"], notes, warnings };
  }

  // ---- time ----
  const fromBreakdown = breakdownTotal(input.breakdown);
  let minutes: number | null = null;
  let timeSource: "total" | "breakdown" | undefined;
  if (isEntered(input.totalMinutes)) {
    minutes = input.totalMinutes;
    timeSource = "total";
    if (fromBreakdown !== null && Math.abs(fromBreakdown - input.totalMinutes) > 0.5) {
      warnings.push(
        `Time breakdown adds to ${fmtMin(fromBreakdown)} but total says ${fmtMin(input.totalMinutes)}. Using the total. Clear one so time isn't counted twice.`,
      );
    }
  } else if (fromBreakdown !== null) {
    minutes = fromBreakdown;
    timeSource = "breakdown";
    notes.push(`Total time ${fmtMin(fromBreakdown)} comes from the breakdown.`);
  } else {
    missing.push(isAddon ? "extra minutes" : "total minutes");
  }

  // ---- payout ----
  let payout: number | null = null;
  if (isEbt) {
    const rate = input.ebtRatePerActiveHour;
    const active = input.ebtActiveMinutes;
    if (!isEntered(rate)) missing.push("hourly rate per active hour");
    if (!isEntered(active)) missing.push("active minutes");
    if (isEntered(rate) && isEntered(active)) {
      const tips = isEntered(input.ebtKnownTips) ? input.ebtKnownTips : 0;
      payout = rate * (active / 60) + tips;
      notes.push(
        `Earn by Time estimate: ${money(rate)}/active hr × ${fmtMin(active)} = ${money(rate * (active / 60))}` +
          (isEntered(input.ebtKnownTips) ? ` + ${money(tips)} known tips.` : ". No tips counted (none entered)."),
      );
      if (minutes !== null && active > minutes + 0.5) {
        warnings.push("Active minutes are more than total minutes. Total should include all time, active or not.");
      }
    }
  } else if (isEntered(input.payout)) {
    payout = input.payout;
  } else {
    missing.push(isAddon ? "extra pay" : "payout");
  }

  // ---- miles ----
  if (!isEntered(input.offerMiles)) missing.push(isAddon ? "extra miles" : "offer miles");

  // ---- validity ----
  const negatives: string[] = [];
  const checkNeg = (label: string, v: number | null | undefined) => {
    if (isEntered(v) && v < 0) negatives.push(label);
  };
  checkNeg("payout", input.payout);
  checkNeg("offer miles", input.offerMiles);
  checkNeg("added miles", input.addedMiles);
  checkNeg("minutes", input.totalMinutes);
  checkNeg("tolls/parking", input.tollsParking);
  checkNeg("hourly rate", input.ebtRatePerActiveHour);
  checkNeg("active minutes", input.ebtActiveMinutes);
  checkNeg("known tips", input.ebtKnownTips);
  if (input.breakdown) {
    for (const [k, v] of Object.entries(input.breakdown)) checkNeg(BREAKDOWN_LABELS[k as keyof TimeBreakdown], v);
  }
  if (negatives.length) {
    return { verdict: "NEEDS INPUT", reason: `Negative values aren't valid: ${negatives.join(", ")}.`, missing: negatives, notes, warnings };
  }

  if (input.unverified) {
    return {
      verdict: "NEEDS INPUT",
      reason: "Prefilled numbers aren't verified yet. Check payout, miles and time against the Dasher app, then tap “Numbers match”.",
      missing: ["verification"],
      notes,
      warnings,
    };
  }

  if (missing.length) {
    return { verdict: "NEEDS INPUT", reason: `Enter ${joinList(missing)}.`, missing, notes, warnings };
  }

  if (minutes === null || minutes <= 0) {
    return {
      verdict: "NEEDS INPUT",
      reason: "Time must be more than 0 minutes. Profit per hour can't be computed from zero time.",
      missing: ["total minutes"],
      notes,
      warnings,
    };
  }

  // ---- math ----
  const offerMiles = input.offerMiles as number;
  const added = isEntered(input.addedMiles) ? input.addedMiles : 0;
  if (!isEntered(input.addedMiles)) notes.push("No added miles entered, so only the offer miles are costed.");
  const tolls = isEntered(input.tollsParking) ? input.tollsParking : 0;
  const effectiveMiles = offerMiles + added;
  const cost = effectiveMiles * s.costPerMile + tolls;
  const pay = payout as number;
  const profit = pay - cost;
  const hours = minutes / 60;
  const profitPerHour = profit / hours;
  // Add-ons are scored on the increment only; the per-offer minimum is for new offers.
  const applyMin = !isAddon;
  const minPay = minimumPayout(cost, minutes, s, applyMin);
  const rawMin = Math.max(applyMin ? s.minOffer : -Infinity, cost + s.hourlyTarget * hours);

  if (!s.costPerMileConfirmed) {
    notes.push(`Vehicle cost uses ${money(s.costPerMile)}/mi, a placeholder. Set your real cost in Settings.`);
  }
  if (!isEbt) notes.push("Payout is what the offer shows. Hidden or unknown tips aren't assumed.");
  if (isAddon) notes.push("Add-on scored on the extra pay, miles and minutes only. The minimum offer doesn't apply to an add-on.");
  if (input.kind === "stack") {
    const n = isEntered(input.stackCount) && input.stackCount > 1 ? `${input.stackCount} orders` : "all orders";
    notes.push(`Stack scored as one trip: combined pay, miles and minutes for ${n}.`);
  }

  // ---- verdict ----
  let verdict: Verdict;
  let reason: string;
  const belowMinOffer = applyMin && pay + 1e-9 < s.minOffer;
  const target = s.hourlyTarget;
  if (pay + 1e-9 >= rawMin) {
    verdict = "TAKE";
    reason = `${money(profitPerHour)}/hr profit meets your ${money(target)}/hr target` + (applyMin ? ` and the pay clears your ${money(s.minOffer)} minimum.` : ".");
  } else if (belowMinOffer) {
    verdict = "PASS";
    reason = `Pay ${money(pay)} is under your ${money(s.minOffer)} minimum offer.`;
  } else if (profitPerHour + 1e-9 >= target - s.borderlineMargin) {
    verdict = "BORDERLINE";
    reason = `${money(profitPerHour)}/hr is within ${money(s.borderlineMargin)}/hr of your ${money(target)}/hr target. Needs ${money(minPay)} to meet it.`;
  } else {
    verdict = "PASS";
    reason = `${money(profitPerHour)}/hr is below your ${money(target)}/hr target by more than ${money(s.borderlineMargin)}/hr. Needs ${money(minPay)}.`;
  }

  const waitScenarios: WaitScenario[] = [5, 10].map((extra) => ({
    extraMinutes: extra,
    profitPerHour: profit / ((minutes + extra) / 60),
    minPayout: minimumPayout(cost, minutes + extra, s, applyMin),
  }));

  return {
    verdict,
    reason,
    missing,
    notes,
    warnings,
    payout: pay,
    effectiveMiles,
    cost,
    profit,
    totalMinutes: minutes,
    timeSource,
    profitPerHour,
    minPayout: minPay,
    payoutGap: pay - minPay,
    waitScenarios,
  };
}

/** Combine separately entered stacked orders into one trip (pay and miles add; time is for the whole trip). */
export function combineStack(parts: { payout?: number | null; miles?: number | null }[]): {
  payout: number | null;
  miles: number | null;
} {
  const pays = parts.map((p) => p.payout);
  const miles = parts.map((p) => p.miles);
  return {
    payout: pays.every(isEntered) && pays.length ? pays.reduce((a, b) => a + b, 0) : null,
    miles: miles.every(isEntered) && miles.length ? miles.reduce((a, b) => a + b, 0) : null,
  };
}

function fmtMin(m: number): string {
  return `${Number.isInteger(m) ? m : m.toFixed(1)} min`;
}

function joinList(xs: string[]): string {
  if (xs.length <= 1) return xs.join("");
  return xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1];
}
