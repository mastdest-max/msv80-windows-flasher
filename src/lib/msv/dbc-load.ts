import { previewPathPrefix } from "@/lib/preview-path-prefix";
import { parseDbc, type DbcDatabase } from "./dbc";

let cached: Promise<DbcDatabase> | null = null;

/**
 * Load and parse the E90 CAN database. Served as a static asset from the
 * public folder (drop bmw-e90.dbc there), loaded once and cached, the same
 * way the INPA job list is.
 */
export function loadE90Dbc(): Promise<DbcDatabase> {
  if (!cached) {
    const prefix = typeof window === "undefined" ? "" : (previewPathPrefix(window.location.hostname, window.location.pathname) ?? "");
    cached = fetch(`${prefix}/bmw-e90.dbc`).then(async (response) => {
      if (!response.ok) throw new Error("The CAN database (bmw-e90.dbc) is not in this copy of the app.");
      return parseDbc(await response.text());
    });
  }
  return cached;
}
