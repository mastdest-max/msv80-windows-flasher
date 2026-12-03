import { previewPathPrefix } from "@/lib/preview-path-prefix";
import {
  parseAtZus,
  parseSgFam,
  indexFaCodes,
  type FaCode,
  type SgFamEntry,
} from "./ncs-daten";

export interface NcsReference {
  /** FA / vehicle-order codes with their German descriptions (from AT.ZUS). */
  faCodes: FaCode[];
  /** code -> FaCode lookup. */
  faIndex: Map<string, FaCode>;
  /** Logical SG -> CABD family map (from SGFAM.DAT). */
  sgFam: SgFamEntry[];
  /** Chassis the FA table is for. */
  chassis: string;
}

let cached: Promise<NcsReference> | null = null;

function assetPrefix(): string {
  return typeof window === "undefined"
    ? ""
    : (previewPathPrefix(window.location.hostname, window.location.pathname) ?? "");
}

async function fetchText(path: string, label: string): Promise<string> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${label} is not in this copy of the app.`);
  return res.text();
}

/**
 * Load the bundled NCS coding reference (E90 vehicle-order codes + the SGFAM
 * module map), parsed with the shared NCS parsers and cached. Served as static
 * assets from public/ncs/, the same way the CAN database is loaded.
 */
export function loadNcsReference(): Promise<NcsReference> {
  if (!cached) {
    const prefix = assetPrefix();
    cached = Promise.all([
      fetchText(`${prefix}/ncs/E90AT.ZUS`, "The NCS vehicle-order table (E90AT.ZUS)"),
      fetchText(`${prefix}/ncs/E89SGFAM.DAT`, "The NCS module map (E89SGFAM.DAT)"),
    ]).then(([zusText, famText]) => {
      const faCodes = parseAtZus(zusText);
      const sgFam = parseSgFam(famText);
      return {
        faCodes,
        faIndex: indexFaCodes(faCodes),
        sgFam,
        chassis: "E90",
      };
    });
  }
  return cached;
}
