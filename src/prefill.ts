// Turns text (from the clipboard, filled by the optional iPhone Shortcut) into
// at most three numbers: payout, miles, minutes. The text itself is never
// stored or displayed; only the numbers are returned, and the app marks them
// unverified until the driver checks them against the Dasher app.

export interface Prefill {
  payout: number | null;
  miles: number | null;
  minutes: number | null;
  /** Human-readable notes about how numbers were picked (no source text). */
  notes: string[];
}

const NUM = String.raw`(\d{1,4}(?:[.,]\d{1,2})?)`;

function num(s: string | undefined): number | null {
  if (!s) return null;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Cap on how much text is examined; screenshots of offer cards are short. */
const MAX_LEN = 4000;

export function parsePrefill(raw: string): Prefill {
  const text = (raw ?? "").slice(0, MAX_LEN);
  const notes: string[] = [];

  // 1) Tagged format the documented Shortcut produces: "pay=9.00 mi=8.0 min=25"
  const tagPay = text.match(new RegExp(String.raw`\bpay\s*=\s*\$?\s*` + NUM, "i"));
  const tagMi = text.match(new RegExp(String.raw`\bmi\s*=\s*` + NUM, "i"));
  const tagMin = text.match(new RegExp(String.raw`\bmin\s*=\s*` + NUM, "i"));
  if (tagPay || tagMi || tagMin) {
    return {
      payout: num(tagPay?.[1]),
      miles: num(tagMi?.[1]),
      minutes: num(tagMin?.[1]),
      notes: ["Read from Shortcut output."],
    };
  }

  // 2) Raw on-screen text. Payout = first dollar amount.
  // "$9.50"; text recognition sometimes reads "$" as "S" or "§", so accept those only with cents.
  const dollarRe = new RegExp(String.raw`(?:\$\s?` + NUM + String.raw`|(?<![A-Za-z0-9])[S§]\s?(\d{1,4}[.,]\d{2})\b)`, "g");
  const dollars = [...text.matchAll(dollarRe)].map((m) => num(m[1] ?? m[2])).filter((n): n is number => n !== null);
  const payout = dollars.length ? dollars[0] : null;
  if (dollars.length > 1) notes.push(`Found ${dollars.length} dollar amounts; used the first. Check it's the total offer.`);

  const milesM = [...text.matchAll(new RegExp(NUM + String.raw`\s?(?:mi|miles?)\b`, "gi"))].map((m) => num(m[1])).filter((n): n is number => n !== null);
  const miles = milesM.length ? milesM[0] : null;
  if (milesM.length > 1) notes.push(`Found ${milesM.length} mileage figures; used the first.`);

  const minM = [...text.matchAll(new RegExp(NUM + String.raw`\s?(?:min|mins|minutes)\b`, "gi"))].map((m) => num(m[1])).filter((n): n is number => n !== null);
  const minutes = minM.length ? minM[0] : null;
  if (minutes === null) notes.push("No minutes on screen (offers show a deliver-by time): time is your estimate or what you type.");

  return { payout, miles, minutes, notes };
}
