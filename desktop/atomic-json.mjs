/**
 * Atomic JSON read/write helpers for assistant state (no silent truncation).
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

export const DEFAULT_STATE_MAX = 512 * 1024;

/**
 * @param {string} file
 * @param {string} text
 * @param {{ maxBytes?: number }} [opts]
 */
export function atomicWriteJson(file, text, opts = {}) {
  const max = typeof opts.maxBytes === "number" ? opts.maxBytes : DEFAULT_STATE_MAX;
  if (typeof text !== "string") throw new Error("atomicWriteJson requires a string.");
  if (text.length > max) {
    throw new Error(`Refusing to write oversized JSON (${text.length} > ${max}).`);
  }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, text, "utf8");
  renameSync(tmp, file);
}

/**
 * @param {string} file
 * @param {unknown} fallback
 * @param {{ maxBytes?: number, onQuarantine?: (msg: string) => void }} [opts]
 */
export function readJsonFile(file, fallback, opts = {}) {
  const max = typeof opts.maxBytes === "number" ? opts.maxBytes : DEFAULT_STATE_MAX;
  const log = typeof opts.onQuarantine === "function" ? opts.onQuarantine : () => {};
  try {
    if (!existsSync(file)) return fallback;
    const raw = readFileSync(file, "utf8");
    if (raw.length > max) {
      const corrupt = `${file}.corrupt-${Date.now()}`;
      try {
        renameSync(file, corrupt);
      } catch {
        /* ignore */
      }
      log(`assistant state oversize, quarantined: ${file}`);
      return fallback;
    }
    return JSON.parse(raw);
  } catch {
    try {
      if (existsSync(file)) {
        const corrupt = `${file}.corrupt-${Date.now()}`;
        renameSync(file, corrupt);
        log(`assistant state corrupt, quarantined: ${file}`);
      }
    } catch {
      /* ignore */
    }
    return fallback;
  }
}
