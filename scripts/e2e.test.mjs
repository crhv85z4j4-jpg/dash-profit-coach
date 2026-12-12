// End-to-end checks in a real browser (Chromium with iPhone-sized touch viewport):
// calculator flow, mobile layout, offline after first load, shift log + CSV,
// prefill verification, and no third-party network requests.
// Run: npm run test:e2e   (needs Playwright + Chromium; see README)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { startServer } from "./serve.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const PORT = 8123;
const BASE = `http://localhost:${PORT}/`;
const SHOTS = new URL("../screenshots/", import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });

const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
};

let server, browser;
before(async () => {
  server = await startServer(PORT);
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await new Promise((r) => server.close(r));
});

async function newPage(opts = {}) {
  const context = await browser.newContext({ ...IPHONE, acceptDownloads: true, ...opts });
  const page = await context.newPage();
  const errors = [];
  const foreign = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  context.on("request", (r) => { if (!r.url().startsWith(BASE) && !r.url().startsWith("blob:") && !r.url().startsWith("data:")) foreign.push(r.url()); });
  await page.goto(BASE);
  return { context, page, errors, foreign };
}

const TILE = { payout: "pay", ebtRate: "pay", offerMiles: "mi", totalMinutes: "min" };
/** Offer numbers go in through the on-screen keypad (as on the phone); other fields are typed. */
async function fill(page, values) {
  for (const [id, v] of Object.entries(values)) {
    if (TILE[id]) {
      await page.click(`.tile[data-tile="${TILE[id]}"]`);
      for (const ch of String(v)) await page.click(`#keypad [data-key="${ch}"]`);
      if (String(v) === "") { await page.click(`#keypad [data-key="back"]`); }
    } else await page.fill(`#${id}`, String(v));
  }
}

test("calculator: spec offer $9 / 8 mi / 25 min", async () => {
  const { context, page, errors, foreign } = await newPage();
  assert.equal(await page.textContent("#verdict"), "NEEDS INPUT");
  await fill(page, { payout: 9, offerMiles: 8, totalMinutes: 25 });
  assert.equal(await page.textContent("#verdict"), "PASS");
  const kv = await page.textContent("#kv");
  assert.match(kv, /Min payout needed\$14\.02/);
  assert.match(kv, /Profit \/ hour\$12\.96/);
  assert.match(kv, /Est\. profit\$5\.40/);
  assert.match(kv, /Vehicle cost \(8\.0 mi × \$0\.45\)\$3\.60/);
  const wait = await page.textContent("#wait tbody");
  assert.match(wait, /\+5 min wait\$10\.80/); // 5.40 / 0.5h
  assert.match(wait, /\+10 min wait\$9\.26/); // 5.40 / (35/60)
  assert.match(await page.textContent("#notes"), /placeholder/);
  await page.screenshot({ path: SHOTS + "offer-pass.png", fullPage: true });

  await fill(page, { payout: 15 });
  assert.equal(await page.textContent("#verdict"), "TAKE");
  await fill(page, { totalMinutes: 0 });
  assert.equal(await page.textContent("#verdict"), "NEEDS INPUT");
  // quick panel mirrors the result
  await fill(page, { totalMinutes: 25 });
  assert.match(await page.textContent("#qv"), /TAKE[\s\S]*need \$14\.02/);
  // blank minutes → labeled estimate (10 + 2 × 8 = 26 min)
  await page.click('.tile[data-tile="min"]');
  await page.click('#keypad [data-key="back"]');
  assert.equal(await page.textContent("#tile-min"), "≈26");
  assert.equal(await page.textContent("#tile-min-label"), "Min (est.)");
  assert.match(await page.textContent("#qv-detail"), /need \$14\.44/);
  assert.match(await page.textContent("#notes"), /ESTIMATE/);
  await page.click("#clear-offer");
  assert.equal(await page.inputValue("#payout"), "");
  assert.equal(await page.textContent("#verdict"), "NEEDS INPUT");

  // add-on and Earn by Time switch labels and math
  await page.click('[data-kind="addon"]');
  await fill(page, { payout: 4, offerMiles: 1.5, totalMinutes: 7 });
  assert.equal(await page.textContent("#verdict"), "TAKE");
  assert.match(await page.textContent("#kv"), /Min payout needed\$3\.60/);
  await page.click('[data-kind="ebt"]');
  assert.equal(await page.isVisible("#payout"), false);
  await fill(page, { ebtRate: 18, ebtActive: 30, ebtTips: 3, offerMiles: 7, totalMinutes: 40 });
  assert.match(await page.textContent("#kv"), /Est\. pay\$12\.00/);
  await page.screenshot({ path: SHOTS + "offer-ebt.png", fullPage: true });

  assert.deepEqual(errors, []);
  assert.deepEqual(foreign, []);
  await context.close();
});

test("mobile layout: no sideways scroll, big inputs, iOS zoom-safe font sizes", async () => {
  for (const [width, height] of [[320, 568], [375, 667], [390, 844], [430, 932]]) {
    const { context, page } = await newPage({ viewport: { width, height } });
    for (const tab of ["offer", "chart", "shifts", "settings"]) {
      await page.click(`.tabbar [data-tab="${tab}"]`);
      if (tab === "shifts") await page.click("#shift-form-wrap summary");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `horizontal overflow ${overflow}px at ${width}px on ${tab}`);
      const small = await page.$$eval("input:not([type=checkbox]), select", (els) =>
        els.filter((e) => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id));
      assert.deepEqual(small, [], `inputs under 16px (iOS would zoom) at ${width}px`);
    }
    await page.click('.tabbar [data-tab="offer"]');
    const key = await page.$eval('#keypad [data-key="5"]', (e) => e.getBoundingClientRect());
    assert.ok(key.height >= 44 && key.width >= 60, `keypad key ${key.width}x${key.height}`);
    const fs = await page.$eval("#tile-pay", (e) => parseFloat(getComputedStyle(e).fontSize));
    assert.ok(fs >= 26);
    const tabbarBox = await page.$eval(".tabbar", (e) => e.getBoundingClientRect());
    assert.ok(Math.abs(tabbarBox.bottom - height) < 1);
    if (height >= 667) {
      // the whole quick panel (rule, tiles, verdict, keypad) fits above the tab bar without scrolling
      const bottom = await page.$eval("#keypad", (e) => e.getBoundingClientRect().bottom);
      assert.ok(bottom <= tabbarBox.top, `keypad bottom ${bottom} hidden behind tab bar at ${width}x${height}`);
    }
    if (width === 375) {
      await fill(page, { payout: "9.50", offerMiles: "8.2" });
      await page.screenshot({ path: SHOTS + "quick-375x667.png" });
    }
    await context.close();
  }
});

test("offline after first load (service worker)", async () => {
  const { context, page } = await newPage();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  // wait until SW controls the page and cache is filled
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    const c = await caches.open(keys.find((k) => k.startsWith("dpc-")));
    return (await c.keys()).length;
  });
  assert.ok(cached >= 12, `cached ${cached} files`);

  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector("#keypad");
  assert.equal(await page.isVisible("#offline-badge"), true);
  await fill(page, { payout: 9, offerMiles: 8, totalMinutes: 25 });
  assert.match(await page.textContent("#kv"), /\$14\.02/);
  // a fresh tab in the same (offline) profile also opens
  const p2 = await context.newPage();
  await p2.goto(BASE);
  await fill(p2, { payout: 20 });
  assert.equal(await p2.textContent("#verdict"), "NEEDS INPUT");
  await page.screenshot({ path: SHOTS + "offline.png" });
  await context.close();
});

test("shift log: save locally, stats, weekly progress, CSV export, persistence", async () => {
  const { context, page, errors } = await newPage();
  await page.click('.tabbar [data-tab="shifts"]');
  assert.match(await page.textContent("#week-card"), /\$0\.00 of \$500\.00/);
  await page.click("#shift-form-wrap summary");
  await page.click("#save-shift");
  assert.match(await page.textContent("#shift-errors"), /Zone is required/);

  await fill(page, { "s-zone": "Roswell", "s-online-h": 3, "s-online-m": 0, "s-active": 120, "s-gross": 120, "s-odo-start": 10000, "s-odo-end": 10060, "s-tolls": 3, "s-merchant": "Chick-fil-A" });
  await page.selectOption("#s-daypart", "Dinner");
  await page.click("#save-shift");
  assert.equal(await page.textContent("#shift-errors"), "");
  const overall = await page.textContent("#overall");
  assert.match(overall, /\$40\.00\$30\.00\$1\.50/); // gross/h, net/h, net/mi
  assert.match(await page.textContent("#week-card"), /\$90\.00 of \$500\.00/);
  assert.match(await page.textContent("#week-card"), /about 13\.7 h more online/); // 410 / 30
  assert.match(await page.textContent("#by-zone"), /Not enough data/);

  await page.reload();
  await page.click('.tabbar [data-tab="shifts"]');
  assert.match(await page.textContent("#shift-list"), /Roswell · Dinner/);
  await page.screenshot({ path: SHOTS + "shifts.png", fullPage: true });

  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export-csv")]);
  assert.match(dl.suggestedFilename(), /^dash-shifts-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync(await dl.path(), "utf8");
  assert.match(csv, /^date,zone,daypart/);
  assert.match(csv, /Roswell,Dinner,Earn per Offer,180,120,10000,10060,60,120,3,,Chick-fil-A,0\.45,30,90,40,30,1\.50/);

  // nothing but settings + shifts in storage; no screenshots/addresses
  const keys = await page.evaluate(() => Object.keys(localStorage));
  assert.deepEqual(keys.sort(), ["dpc.shifts.v1"]);
  assert.deepEqual(errors, []);
  await context.close();
});

test("settings are editable, persist, and the $/mi placeholder is labeled", async () => {
  const { context, page } = await newPage();
  await page.click('.tabbar [data-tab="settings"]');
  assert.equal(await page.isVisible("#cpm-badge"), true);
  assert.equal(await page.inputValue("#set-hourlyTarget"), "25");
  assert.equal(await page.inputValue("#set-minOffer"), "6");
  assert.equal(await page.inputValue("#set-costPerMile"), "0.45");
  await fill(page, { "set-hourlyTarget": 20, "set-costPerMile": 0.62 });
  await page.check("#set-costPerMileConfirmed");
  assert.equal(await page.isVisible("#cpm-badge"), false);
  await fill(page, { "set-minOffer": "" });
  assert.match(await page.textContent("#settings-errors"), /needs a number/);
  await fill(page, { "set-minOffer": 7 });
  await page.screenshot({ path: SHOTS + "settings.png", fullPage: true });
  await page.reload();
  await page.click('.tabbar [data-tab="settings"]');
  assert.equal(await page.inputValue("#set-hourlyTarget"), "20");
  assert.equal(await page.inputValue("#set-minOffer"), "7");
  await page.click('.tabbar [data-tab="offer"]');
  await fill(page, { payout: 9, offerMiles: 8, totalMinutes: 25 });
  // cost 4.96, min = 4.96 + 20*25/60 = 13.2933 → 13.30
  assert.match(await page.textContent("#kv"), /Min payout needed\$13\.30/);
  assert.doesNotMatch(await page.textContent("#notes"), /placeholder/);
  await context.close();
});

test("prefill must be verified before scoring; URL fragment is cleared", async () => {
  const { context, page } = await newPage();
  await page.goto(BASE + "#pay=9.00&mi=8&min=25");
  await page.waitForFunction(() => location.hash === "");
  assert.equal(await page.inputValue("#payout"), "9.00");
  assert.equal(await page.isVisible("#prefill-banner"), true);
  assert.equal(await page.textContent("#verdict"), "NEEDS INPUT");
  assert.match(await page.textContent("#reason"), /verified/);
  assert.equal(await page.$$eval("input.unverified", (e) => e.length), 3);
  await page.screenshot({ path: SHOTS + "prefill-verify.png" });
  await page.click("#prefill-ok");
  assert.equal(await page.textContent("#verdict"), "PASS");
  assert.match(await page.textContent("#kv"), /\$14\.02/);

  // clipboard path (what the Shortcut fills)
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText("$11.25\n6.1 mi\n123 Main St\nJane"));
  await page.click("#paste-shot");
  await page.waitForFunction(() => document.querySelector("#payout").value === "11.25");
  assert.equal(await page.inputValue("#payout"), "11.25");
  assert.equal(await page.inputValue("#offerMiles"), "6.1");
  assert.equal(await page.inputValue("#totalMinutes"), "");
  assert.doesNotMatch(await page.textContent("#prefill-notes"), /No minutes/); // estimate covers time
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  assert.doesNotMatch(stored, /Main|Jane/);
  await context.close();
});

test("fast path: 2 numbers, auto-advance, no iOS keyboard, chart tab", async () => {
  const { context, page, errors } = await newPage();
  assert.match(await page.textContent("#rule"), /\$4\.17 \+ \$1\.29\/mi, min \$6Chart/);
  // 9.50 auto-advances to miles after two decimals; 8 more taps total
  for (const k of ["9", ".", "5", "0", "8", ".", "2"]) await page.click(`#keypad [data-key="${k}"]`);
  assert.equal(await page.inputValue("#payout"), "9.50");
  assert.equal(await page.inputValue("#offerMiles"), "8.2");
  // 8.2 mi → 26.4 min est., cost 3.69, need 3.69 + 11.00 = 14.69
  assert.match(await page.textContent("#qv"), /PASS[\s\S]*need \$14\.69/);
  // no text input got focus, so the iOS keyboard never opens
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "BUTTON");
  // next offer: tapping a tile replaces its value
  await page.click('.tile[data-tile="pay"]');
  for (const k of ["1", "6"]) await page.click(`#keypad [data-key="${k}"]`);
  assert.equal(await page.inputValue("#payout"), "16");
  assert.match(await page.textContent("#qv"), /TAKE/);
  await page.click('#keypad [data-key="back"]');
  assert.equal(await page.inputValue("#payout"), "1");
  await page.click("#clear-offer");
  assert.equal(await page.textContent("#tile-pay"), "—");
  assert.equal(await page.textContent("#tile-mi"), "—");
  // chart
  await page.click("#rule");
  assert.equal(await page.isVisible("#tab-chart"), true);
  const rows = await page.$$eval("#chart-table tbody tr", (trs) => trs.map((tr) => tr.textContent));
  assert.equal(rows.length, 20);
  assert.equal(rows[0], "112$6.00$9.62");
  assert.equal(rows[7], "826$14.44$18.60");
  assert.match(await page.textContent("#chart-basis"), /placeholder cost/);
  await page.screenshot({ path: SHOTS + "chart.png", fullPage: true });
  assert.deepEqual(errors, []);
  await context.close();
});

/** Render a generic offer-card screenshot (not any real app's design) at iPhone resolution. */
async function makeOfferShot(path, { dark = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 3 });
  const p = await ctx.newPage();
  const bg = dark ? "#111" : "#fff", fg = dark ? "#f2f2f2" : "#111", sub = dark ? "#aaa" : "#555";
  await p.setContent(`<body style="margin:0;font-family:Helvetica,Arial,sans-serif;background:${bg};color:${fg}">
    <div style="display:flex;justify-content:space-between;padding:14px 28px;font-weight:600">7:55<span>96%</span></div>
    <div style="height:330px;background:${dark ? "#2a3340" : "#dfe7ef"}"></div>
    <div style="padding:20px 24px">
      <div style="font-size:44px;font-weight:800">$9.50</div>
      <div style="color:${sub};font-size:17px">Guaranteed (incl. tips)</div>
      <div style="font-size:24px;font-weight:700;margin-top:18px">8.2 mi</div>
      <div style="color:${sub};font-size:17px;margin-top:6px">Deliver by 8:21 PM</div>
      <div style="font-size:18px;margin-top:22px">Pickup: Sample Grill</div>
      <div style="font-size:18px">Drop-off: 123 Main St, Roswell</div>
    </div></body>`);
  await p.screenshot({ path });
  await ctx.close();
}

test("screenshot reader: on-device text reading fills pay and miles, needs confirmation, works offline", async () => {
  const light = SHOTS + "sample-offer-light.png", dark = SHOTS + "sample-offer-dark.png";
  await makeOfferShot(light);
  await makeOfferShot(dark, { dark: true });
  const { context, page, errors, foreign } = await newPage();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller || navigator.serviceWorker.ready);

  const read = async (file) => {
    await page.setInputFiles("#shot-file", file);
    await page.waitForFunction(() => /Read on this phone|Couldn't read/.test(document.querySelector("#prefill-notes").textContent), null, { timeout: 60000 });
  };
  await read(light);
  console.log("# light:", await page.textContent("#prefill-notes"));
  assert.match(await page.textContent("#prefill-notes"), /Read on this phone \([\d.]+ s\), picture discarded\.$/);
  assert.equal(await page.inputValue("#payout"), "9.50");
  assert.equal(await page.inputValue("#offerMiles"), "8.2");
  assert.equal(await page.inputValue("#totalMinutes"), "");
  assert.equal(await page.textContent("#qv-verdict"), "NEEDS INPUT");
  assert.equal(await page.$$eval(".tile.unverified", (t) => t.length), 2);
  await page.screenshot({ path: SHOTS + "ocr-verify.png" });
  await page.click("#prefill-ok");
  assert.equal(await page.textContent("#qv-verdict"), "PASS");
  assert.match(await page.textContent("#qv-detail"), /need \$14\.69/);
  // nothing from the picture is kept
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  assert.doesNotMatch(stored, /Main|Grill|Roswell/);
  assert.equal(await page.$$eval("img, canvas", (e) => e.length), 0);
  assert.equal(await page.inputValue("#shot-file"), "");

  await page.click("#clear-offer");
  await read(dark);
  console.log("# dark:", await page.textContent("#prefill-notes"));
  assert.equal(await page.inputValue("#payout"), "9.50");
  assert.equal(await page.inputValue("#offerMiles"), "8.2");

  // Paste path: image on the clipboard (iOS: screenshot → Done → Copy and Delete)
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.click("#clear-offer");
  const b64 = readFileSync(light).toString("base64");
  await page.evaluate(async (b) => {
    const bin = atob(b);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: "image/png" });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  }, b64);
  assert.equal(await page.textContent("#prefill-notes"), "");
  await page.click("#paste-shot");
  await page.waitForFunction(() => /Read on this phone|Couldn't/.test(document.querySelector("#prefill-notes").textContent), null, { timeout: 60000 });
  assert.equal(await page.inputValue("#payout"), "9.50");
  assert.equal(await page.inputValue("#offerMiles"), "8.2");

  // offline: the reader was cached on first use
  const cachedOcr = await page.evaluate(async () => (await (await caches.open("dpc-ocr-v1")).keys()).map((r) => new URL(r.url).pathname.split("/ocr/")[1]));
  assert.ok(cachedOcr.includes("lang/eng.traineddata.gz"), JSON.stringify(cachedOcr));
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector("#keypad");
  assert.equal(await page.textContent("#prefill-notes"), "");
  await read(light);
  assert.match(await page.textContent("#prefill-notes"), /Read on this phone/);
  assert.equal(await page.inputValue("#offerMiles"), "8.2");

  assert.deepEqual(foreign, []);
  assert.deepEqual(errors, []);
  await context.close();
});
