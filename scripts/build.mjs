// Build: compile TypeScript, copy static files, write the service worker with
// a content-hashed cache name so updates replace the offline copy.
import { execFileSync } from "node:child_process";
import { cpSync, copyFileSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const tsc = join(root, "node_modules/.bin/tsc");
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });
rmSync(join(root, "dist-test"), { recursive: true, force: true });

execFileSync(tsc, ["-p", join(root, "tsconfig.json")], { stdio: "inherit" });
execFileSync(tsc, ["-p", join(root, "tsconfig.test.json")], { stdio: "inherit" });
execFileSync(tsc, ["-p", join(root, "tsconfig.sw.json")], { stdio: "inherit" });
cpSync(join(root, "public"), dist, { recursive: true });
writeFileSync(join(dist, ".nojekyll"), "");

// On-device screenshot reader (Tesseract, Apache-2.0), served from this site only.
const nm = join(root, "node_modules");
const ocr = join(dist, "ocr");
for (const d of ["core", "lang"]) mkdirSync(join(ocr, d), { recursive: true });
copyFileSync(join(nm, "tesseract.js/dist/tesseract.esm.min.js"), join(ocr, "tesseract.esm.min.js"));
copyFileSync(join(nm, "tesseract.js/dist/worker.min.js"), join(ocr, "worker.min.js"));
for (const f of ["tesseract-core-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js", "tesseract-core-relaxedsimd-lstm.wasm.js"])
  copyFileSync(join(nm, "tesseract.js-core", f), join(ocr, "core", f));
copyFileSync(join(nm, "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"), join(ocr, "lang", "eng.traineddata.gz"));
copyFileSync(join(nm, "tesseract.js/LICENSE.md"), join(ocr, "LICENSE-tesseract.js.md"));

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
// The reader (~7 MB) is cached on first use, not at install, so the first app load stays small.
const files = walk(dist).filter((p) => !p.endsWith("sw.js") && !p.endsWith(".nojekyll") && !relative(dist, p).startsWith("ocr")).sort();
const hash = createHash("sha256");
for (const f of files) hash.update(relative(dist, f)).update(readFileSync(f));
const version = hash.digest("hex").slice(0, 12);
const assets = ["./", ...files.map((f) => "./" + relative(dist, f).split("\\").join("/"))];

const swPath = join(dist, "sw.js");
let sw = readFileSync(swPath, "utf8");
sw = sw.replace("__VERSION__", version).replace(/const ASSETS = __ASSETS__;/, `const ASSETS = ${JSON.stringify(assets)};`);
sw = sw.replace(/^export \{\};\s*$/m, "");
if (sw.includes("__ASSETS__") || sw.includes("__VERSION__")) throw new Error("sw.js placeholders not replaced");
writeFileSync(swPath, sw);
console.log(`Built dist/ (${assets.length} cached files, cache dpc-${version})`);
