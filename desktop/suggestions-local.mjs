/**
 * Suggestion notes for a future version. Never executed. Never applied.
 */

import { existsSync, mkdirSync, readdirSync, renameSync, unlinkSync, writeFileSync, statSync } from "node:fs";
import { join, basename } from "node:path";

export const MAX_SUGGESTION_BYTES = 20 * 1024;
export const MAX_SUGGESTION_FILES = 200;
export const HEADER =
  "Notes for a future version. Never executed. The app does not modify itself.";

/**
 * @param {string} text
 * @param {number} [max=80]
 */
export function slugifySuggestion(text, max = 80) {
  let s = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (s.length > max) s = s.slice(0, max).replace(/-+$/g, "");
  return s || "note";
}

/**
 * @param {string} ask
 * @param {(s: string) => string} [redact]
 */
export function buildSuggestionMarkdown(ask, redact) {
  let body = String(ask || "");
  if (typeof redact === "function") body = redact(body);
  body = body.slice(0, MAX_SUGGESTION_BYTES);
  return [
    "# Suggestion",
    "",
    HEADER,
    "",
    "## What you asked",
    "",
    body,
    "",
    "## How to pick this up",
    "",
    "Read this note. If you still want it, change the source yourself and rebuild.",
    "Do not point the reader at this folder as code. Nothing here is sent to the car or executed.",
    "",
  ].join("\n");
}

/**
 * @param {string} dir absolute suggestions directory
 * @param {string} ask
 * @param {{ redact?: (s: string) => string, now?: Date }} [opts]
 */
export function saveSuggestionFile(dir, ask, opts = {}) {
  if (!dir || typeof dir !== "string") {
    return { ok: false, error: "No suggestions directory." };
  }
  mkdirSync(dir, { recursive: true });

  const existing = listSuggestionFiles(dir);
  if (existing.length >= MAX_SUGGESTION_FILES) {
    // prune oldest
    const sorted = existing.slice().sort((a, b) => a.mtime - b.mtime);
    while (sorted.length >= MAX_SUGGESTION_FILES) {
      const oldest = sorted.shift();
      if (!oldest) break;
      try {
        unlinkSync(oldest.path);
      } catch {
        return { ok: false, error: "Suggestions folder is full (200 files) and could not prune." };
      }
    }
  }

  const now = opts.now || new Date();
  const stamp = formatStamp(now);
  const slug = slugifySuggestion(ask, 80);
  const name = `${stamp}-${slug}.md`;
  const path = join(dir, basename(name));
  if (!path.startsWith(dir)) {
    return { ok: false, error: "Refusing path outside suggestions folder." };
  }

  const markdown = buildSuggestionMarkdown(ask, opts.redact);
  if (Buffer.byteLength(markdown, "utf8") > MAX_SUGGESTION_BYTES) {
    return { ok: false, error: "Suggestion exceeds 20 KB after redaction." };
  }

  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, markdown, "utf8");
  renameSync(tmp, path);
  return { ok: true, path, name, markdown };
}

/**
 * @param {string} dir
 */
export function listSuggestionFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".md")) continue;
    const path = join(dir, name);
    try {
      const st = statSync(path);
      if (st.isFile()) out.push({ name, path, mtime: st.mtimeMs });
    } catch {
      /* skip */
    }
  }
  return out;
}

function formatStamp(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
