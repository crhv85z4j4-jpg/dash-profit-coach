// One-off: render public/icons/icon.svg to the PNG sizes iOS and the manifest need.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import { readFileSync } from "node:fs";
const dir = new URL("../public/icons/", import.meta.url).pathname;
const svg = readFileSync(dir + "icon.svg", "utf8");
const browser = await chromium.launch();
for (const [name, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{width:${size}px;height:${size}px;display:block}</style>${svg}`);
  await page.screenshot({ path: dir + name });
  await page.close();
}
await browser.close();
console.log("icons written");
