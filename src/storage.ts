// Local-only persistence (localStorage on this device). Nothing is sent anywhere.

import { DEFAULT_SETTINGS, isEntered, type Settings } from "./calc.js";
import type { Shift } from "./shifts.js";

const SETTINGS_KEY = "dpc.settings.v1";
const SHIFTS_KEY = "dpc.shifts.v1";

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function loadSettings(): Settings {
  const saved = read<Partial<Settings>>(SETTINGS_KEY) ?? {};
  const out: Settings = { ...DEFAULT_SETTINGS };
  for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const v = saved[k];
    if (typeof DEFAULT_SETTINGS[k] === "boolean") {
      if (typeof v === "boolean") (out as unknown as Record<string, boolean>)[k] = v;
    } else if (isEntered(v as number) && (v as number) >= 0) {
      (out as unknown as Record<string, number>)[k] = v as number;
    }
  }
  return out;
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export function loadShifts(): Shift[] {
  const list = read<Shift[]>(SHIFTS_KEY);
  return Array.isArray(list) ? list : [];
}

export function saveShifts(list: Shift[]): void {
  localStorage.setItem(SHIFTS_KEY, JSON.stringify(list));
}

export function clearAll(): void {
  localStorage.removeItem(SETTINGS_KEY);
  localStorage.removeItem(SHIFTS_KEY);
}
