# Dash Profit Coach

An iPhone-first, offline calculator and shift log for scoring delivery offers by **profit per hour after vehicle cost, before taxes**. It's a free static web app written in TypeScript. It has no backend, login, analytics, subscriptions or API keys, and it makes no third-party network requests.

It scores offers. **You decide in the Dasher app.** This app never logs in to anything, scrapes anything, or taps Accept/Decline.

## Run it

Requires Node.js 18+ (tested on 22).

```bash
npm install
npm start          # builds, then serves http://localhost:8080/
npm test           # build + 29 unit tests (offer math, shift log, CSV, prefill parser)
npm run test:e2e   # 7 browser tests: UI, mobile layout, offline, shift log, settings, prefill
```

`npm run test:e2e` needs Playwright with Chromium. If you don't have it:
`npm i -D playwright && npx playwright install chromium`.
The browser tests save screenshots to `screenshots/`.

## Defaults (all editable in Settings)

| Setting | Default | Notes |
|---|---|---|
| Profit target | $25/hr | After vehicle cost, before taxes |
| Minimum offer | $6 | Doesn't apply to add-ons, which are scored on the increment only |
| Vehicle cost | $0.45/mi | **Placeholder, not your Silverado's actual cost.** It's marked "placeholder" everywhere until you tick "This is my real measured cost" |
| Borderline margin | $3/hr | Profit/hr within this amount below target = BORDERLINE |
| Weekly goal | $500 | Net after vehicle cost, before taxes |
| Time estimate | 10 min + 2 min/mi | **Starting guess.** Used only when you leave Minutes blank, and always labeled as an estimate |

The app never changes these on its own.

## Fast use with a one-minute offer timer

- **Pay rule** (top of the Offer screen): for example "Need $4.17 + $1.29/mi · min $6", worked out from your settings. Multiply the offer's miles by the per-mile figure and add the fixed part; you often won't need to type anything. Both parts are rounded up, so the rule is never below the exact minimum.
- **Chart tab:** the minimum pay for 1–20 miles, plus a column for a 10-minute-longer trip.
- **Two-number keypad:** tap the pay digits (for example 9 . 5 0); it jumps to Miles by itself after two decimals. Then tap the miles digits (8 . 2). That's about 7 taps, and the iOS keyboard never opens.
  - Minutes are **estimated** as 10 min + 2 min/mi (shown as "≈26", labeled "Min (est.)", with a note in the result). Tap the Minutes tile to type your own if you expect a wait.
  - Tapping a tile replaces its value. **Clear** resets everything for the next offer.
- **More inputs** (below the result) holds added miles, tolls/parking, time breakdown, Earn by Time details and the Shortcut paste button.

The 10 min and 2 min/mi time-estimate values are starting guesses. Tune them in Settings › Time estimate by comparing with your real trips, or turn the estimate off to require typed minutes.

## Offer math

- Effective miles = offer miles + added miles (miles not already in the offer)
- Cost = effective miles × $/mi + tolls/parking
- Profit = shown payout − cost
- Profit/hr = profit ÷ (total minutes ÷ 60)
- Minimum payout = max(minimum offer, cost + target × hours), **rounded up** to the cent

**Verdicts**
- **TAKE**: the payout is at or above the minimum payout.
- **PASS**: the payout is under the minimum offer, or profit/hr is more than the margin below target.
- **BORDERLINE**: profit/hr is within the margin of target.
- **NEEDS INPUT**: payout, miles or time is missing; time is 0; a value is negative or not a number; or prefilled numbers haven't been verified yet.

The result shows the reason, the minimum payout you'd need, and profit/hr and minimum payout if the trip takes **+5 or +10 minutes** longer.

- **Blank is not zero.** Blank payout or miles gives NEEDS INPUT. Blank time uses the labeled estimate (or gives NEEDS INPUT if you turn the estimate off). Blank added miles or tolls are listed as "none entered" in the notes.
- **Time breakdown** (driving, pickup wait, shopping, drop-off, repositioning) is optional. It's used when Total min is blank. If you fill both and they disagree, you get a warning and Total is used, so no minute is counted twice.
- **Stack:** enter the combined pay, combined miles and minutes for the whole trip. It's scored as one trip.
- **Add-on:** enter only the extra pay, extra miles and extra minutes.
- **By Time (Earn by Time):** estimated pay = rate × active minutes + tips **already shown to you**. Unknown tips count as $0. Profit/hr uses total minutes. Actual shift performance is measured against total online time in the Shift log.
- Hidden tips are never assumed.

Worked example (one of the tests): $9, 8 mi, 25 min at $0.45/mi gives cost $3.60, profit **$5.40**, **$12.96/hr**, minimum payout **$14.02** (3.60 + 25 × 25/60 = 14.0167, rounded up). Verdict: PASS.

## Shift log

Shifts are saved only on this phone, in browser local storage. Each shift records:

- date, zone, daypart, mode (Earn per Offer / Earn by Time)
- online time, and active time if you know it
- odometer start/end (or miles if you didn't note the odometer)
- gross payout, tolls/parking
- optional merchant wait, and optional merchant name (saved only if you type it)

Customer names and addresses are never stored.

It shows:

- gross/hr, net/hr before taxes, and net/mi, overall and by zone and daypart
- this week's (Mon–Sun) net vs. $500
- the online hours still needed at your **observed** net/hr, with the sample size it's based on

A zone or daypart is only named "best" once at least two groups each have 3+ shifts and 6+ hours. Until then it says there isn't enough data, and shows n for every row. Net always uses your *current* $/mi, so replacing the placeholder updates your history.

**Export CSV** downloads every shift with its computed rates.

On iPhone, the CSV opens a download prompt; it saves to Files › Downloads. Back it up now and then: deleting the home-screen app or clearing Safari website data erases the log.

## Free HTTPS deployment (needed for offline + install)

Offline support (a service worker) and Add to Home Screen need HTTPS. Pick one of these free options:

**Option A: GitHub Pages** (the workflow is included at `.github/workflows/pages.yml`)
1. On a free GitHub plan, Pages needs a **public** repository. Only the code becomes public; your shift data never leaves your phone.
2. In the repository, go to Settings › General › Danger Zone › **Change visibility** and choose **Public**.
3. Go to Settings › **Pages** › Build and deployment › Source and choose **GitHub Actions**.
4. Go to Actions › **Deploy to GitHub Pages** › **Run workflow**. After that, every push to `main` runs the tests and redeploys.
5. The app is at `https://<your-user>.github.io/dash-profit-coach/`.

**Option B: Cloudflare Pages** (free, and works with a private repository). Connect the repository, then set framework preset **None**, build command `npm run build`, output directory `dist`, and environment variable `NODE_VERSION=22`.

**Option C: one-off upload.** Run `npm run build` and drag `dist/` into Cloudflare Pages "Direct Upload" or Netlify Drop.

All paths in the app are relative, so it works under a sub-path such as `/repo/`.

## Add to Home Screen (iPhone)

1. Open your HTTPS URL in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**. On iOS 18 and later, keep "Open as Web App" on.
3. Open **Dash Coach** from the Home Screen once while online. This first load caches it for offline use.
4. Set your thresholds in **Settings** inside the home-screen app. The home-screen app keeps its own storage, separate from Safari tabs.

## iPhone checks to do yourself

I tested in Chromium with an iPhone-sized touch viewport (320–430 px wide), not on a real iPhone or in WebKit. Please check these on your phone:

1. Tapping a big field opens the **decimal keypad**, and the page doesn't zoom in.
2. Enter 9 / 8 / 25 and confirm you see PASS, $14.02 and $12.96/hr.
3. Turn on **Airplane Mode**, force-quit Dash Coach, and reopen it. It should load and show "Offline", and the calculator should still work.
4. Log a test shift, force-quit, reopen, and check it's still there. Then **Export CSV**, open it from Files, and delete the test shift.
5. Check that the bottom tab bar sits clear of the home indicator and the header clears the notch.
6. After you deploy an update, reopen the app twice. The first open fetches the new version and the second uses it.

## Optional: iPhone Shortcut to prefill numbers from a screenshot

**Status:** I designed this from the Shortcuts actions listed below, but **I could not run it on an iPhone, so it is unverified.** The app side is tested: it reads the clipboard when you tap Paste numbers, keeps only payout, miles and minutes, and requires verification before scoring. Manual entry is always available, and the Clear button is right there.

Only take the screenshot while you're **parked**.

### What it does

The Shortcut finds the latest screenshot, reads its text **on the device** (Live Text), pulls out the first dollar amount and the first mileage, and copies only `pay=$X mi=Y` to the clipboard. Then:

1. Open Dash Coach and tap **Paste numbers**. iOS shows a "Paste" bubble; tap it.
2. The fields fill in and are highlighted. The verdict stays **NEEDS INPUT** until you compare them with the Dasher app and tap **Numbers match** (or retype each highlighted field).
3. Enter your own time estimate. Offer cards usually show a deliver-by time, not minutes.

The app never sees the image. It doesn't accept image uploads at all.

### Exact setup (Shortcuts app, iOS 17 or 18; Live Text needs iPhone XS or newer)

1. Open **Shortcuts**, tap **+**, and name the shortcut **Dash Numbers**.
2. Add **Get Latest Screenshots**. Tap the count and set it to **1**.
3. Add **Extract Text from Image**. Its input should be *Latest Screenshots*.
4. Add **Match Text**. Pattern: `\$\d+(\.\d{1,2})?`. Input: *Text from Image*. Keep Case Sensitive on.
5. Add **Get Item from List**, set to **First Item** of *Matches*. Tap the output and rename it **Pay**.
6. Add another **Match Text**. Pattern: `\d+(\.\d+)?(?=\s?mi\b)`. Input: *Text from Image* (tap the field and pick the magic variable from step 3).
7. Add **Get Item from List**, **First Item** of *Matches*. Rename the output **Miles**.
8. Add **Text** and type `pay=`, insert **Pay**, then type ` mi=` (with a leading space), and insert **Miles**.
9. Add **Copy to Clipboard** with input *Text*. Expand it and set **Local Only: On** and **Expire At: 2 minutes from now** (use "Current Date" plus 2 minutes, or leave Expire off if your iOS version doesn't offer it).
10. Optional: add **Delete Photos** with input *Latest Screenshots*. iOS will ask you to confirm the delete each time.

**Running it:** take the screenshot, then run **Dash Numbers** from a Home Screen icon, a widget, or Settings › Accessibility › Touch › **Back Tap**. Then switch to Dash Coach and tap Paste numbers.

### Limitations (read these)

- **Screenshots are saved to Photos by iOS.** If iCloud Photos is on, iOS uploads them to iCloud. That isn't this app, but it is an upload. Use step 10 or delete the screenshot yourself, and check Recently Deleted.
- The **first** dollar amount might not be the total offer, for example if a peak-pay badge is shown first. The **first** "mi" figure might be wrong too. That's why verification is required.
- The Shortcut **cannot open the home-screen app** directly. iOS's "Open URLs" opens Safari, whose storage is separate. Use the clipboard instead.
  - URL prefill exists anyway: `https://…/#pay=9&mi=8&min=25`. The fragment never reaches the server, and the app clears it immediately. Pages opened in Safari use Safari's own settings, not the home-screen app's.
- iOS text recognition can misread digits, for example 8 as 3, or misplace a decimal point.
- If you paste raw text that the Shortcut didn't reduce, the app still extracts only the three numbers and discards the text, but that raw text sat in your clipboard. The steps above copy numbers only.

## Dasher integration

**Disabled.** I haven't confirmed any official, authorized API that gives drivers access to their own offers. Until one is confirmed, the app has no integration code: no credentials, no scraping, no private endpoints, no automated taps.

## Privacy

- No server, account, cookies, analytics or third-party requests. A Content Security Policy limits the page to its own origin, and the browser tests assert that no other origin is contacted.
- Two things are stored on the phone: settings and shifts (`localStorage`). Settings › **Delete all data** erases both.

## Project layout

```
src/calc.ts      offer math (pure, unit-tested)
src/shifts.ts    shift stats, weekly progress, grouping, CSV
src/prefill.ts   clipboard/URL text → payout, miles, minutes only
src/storage.ts   localStorage
src/app.ts       UI
src/sw.ts        service worker (offline cache, versioned per build)
public/          index.html, styles.css, manifest, icons
tests/           unit tests (node:test)
scripts/         build, local server, browser tests, icon renderer
```
