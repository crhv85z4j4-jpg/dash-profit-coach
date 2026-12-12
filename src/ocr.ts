// On-device screenshot reading. The image is processed in memory on the phone
// with Tesseract (bundled with the app, same origin, no network service), then
// discarded. Only payout / miles / minutes leave this module; the recognized
// text (which can include customer names and addresses) is never stored,
// displayed, or returned.

import { parsePrefill, type Prefill } from "./prefill.js";

interface TesseractWorker {
  recognize(image: HTMLCanvasElement): Promise<{ data: { text: string } }>;
  terminate(): Promise<unknown>;
}

const BASE = new URL("../ocr/", import.meta.url).href;
let workerPromise: Promise<TesseractWorker> | null = null;

/** Start loading the engine (≈6 MB the first time, then cached for offline). Safe to call repeatedly. */
export function warmUp(): Promise<TesseractWorker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const url = BASE + "tesseract.esm.min.js";
      const mod = await import(/* webpackIgnore: true */ url);
      const createWorker = mod.createWorker ?? mod.default?.createWorker;
      const worker: TesseractWorker = await createWorker("eng", 1, {
        workerPath: BASE + "worker.min.js",
        corePath: BASE + "core",
        langPath: BASE + "lang",
        workerBlobURL: false,
        cacheMethod: "none", // the service worker caches the files; nothing else is kept
      });
      return worker;
    })().catch((e) => {
      workerPromise = null;
      throw e;
    });
  }
  return workerPromise;
}

async function toBitmap(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if ("createImageBitmap" in window) {
    try {
      return await createImageBitmap(blob);
    } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Grayscale, flip dark-mode screenshots to dark-on-light, stretch contrast, drop the status bar. */
function preprocess(src: ImageBitmap | HTMLImageElement): HTMLCanvasElement {
  const w0 = src.width, h0 = src.height;
  const top = Math.round(h0 * 0.06); // status bar (clock, battery) is never part of the offer
  const scale = Math.min(1, 1000 / w0);
  const w = Math.round(w0 * scale), h = Math.round((h0 - top) * scale);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(src, 0, top, w0, h0 - top, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = y;
    sum += y;
  }
  const invert = sum / (d.length / 4) < 110;
  for (let i = 0; i < d.length; i += 4) {
    let y = invert ? 255 - d[i] : d[i];
    y = y < 90 ? 0 : y > 200 ? 255 : ((y - 90) * 255) / 110; // contrast stretch
    d[i] = d[i + 1] = d[i + 2] = y;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export interface OcrResult extends Prefill {
  ms: number;
}

/** Read an offer screenshot. Returns numbers only. */
export async function readOfferImage(blob: Blob): Promise<OcrResult> {
  const t0 = performance.now();
  const workerP = warmUp();
  const bmp = await toBitmap(blob);
  const canvas = preprocess(bmp);
  if ("close" in bmp) bmp.close();
  let text = "";
  try {
    const worker = await workerP;
    text = (await worker.recognize(canvas)).data.text;
  } finally {
    canvas.width = canvas.height = 0; // release pixels
  }
  const result = parsePrefill(text);
  text = "";
  return { ...result, ms: Math.round(performance.now() - t0) };
}
