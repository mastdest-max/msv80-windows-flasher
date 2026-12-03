// WinKFP flash-set tooling for MSV80/MSV80.1.
//
// Two kinds of input:
//
//  1. The BMW flash containers themselves — ".0pa" (program/firmware) and
//     ".0da" (data/calibration). Both are "Austausch-Datei" text files: a
//     ';'-comment metadata header followed by an Intel-HEX payload ending in
//     the standard ":00000001FF" EOF record. We read the header for
//     identification and reuse parseIntelHex() to verify payload integrity
//     (per-record checksums + EOF).
//
//  2. The <SGTYP>.DAT "Zusbauvorschrift" index (e.g. MSV801.DAT), which maps
//     each DME assembly number (ZB) to its hardware (HW) and software (SW)
//     part numbers. With it we can take a connected DME's HW/SW and pick the
//     matching .0pa + .0da to restore stock firmware+calibration.
//
// Everything here is read-only / identify-and-verify. It does NOT write to the
// car (that path lives in flash-panel / winkfp-job) and it is scoped to BMW's
// own unmodified stock files — it is not a tool for building modified tunes.

import { parseIntelHex } from "./intel-hex";

export type ExchangeKind = "program" | "data" | "unknown";

export interface ExchangeHeader {
  /** ".0pa" => program, ".0da" => data; falls back to K_F1 wording. */
  kind: ExchangeKind;
  /** ZL_System, e.g. "MSV80". */
  system: string | null;
  /** ZL_Projekt. */
  projekt: string | null;
  /** K_File-Name — the part-number file name, e.g. "7602216A.0pa". */
  fileName: string | null;
  /** Progstand from K_V2 "Progstand: 9RKMI20S" — the program/cal status code. */
  progstand: string | null;
  /** K_F1 identification line, e.g. "Serien-SW KW_17/2009" / "Muster-SW …". */
  identification: string | null;
  /** True when K_F1 says "Serien" (series/production) rather than "Muster" (sample). */
  series: boolean;
  /** Underlying Siemens S19 file name (Z_File-Name). */
  siemensFile: string | null;
  /** BMW release date (K_Stand). */
  stand: string | null;
}

function headerValue(lines: string[], key: string): string | null {
  const re = new RegExp(`^${key}\\s*:\\s*(.+)$`, "i");
  for (const l of lines) {
    const m = l.match(re);
    if (m) return m[1].trim();
  }
  return null;
}

/** Read the ';'-comment metadata header of a .0pa/.0da exchange file. */
export function parseExchangeHeader(text: string, fileName?: string): ExchangeHeader {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.startsWith(":")) break; // first Intel-HEX record ends the header
    if (raw.startsWith(";")) {
      const t = raw.replace(/^;+/, "").trim();
      if (t && !/^=+$/.test(t)) lines.push(t);
    }
  }
  const name = headerValue(lines, "K_File-Name") ?? fileName ?? null;
  const ext = (name ?? fileName ?? "").toLowerCase();
  const kind: ExchangeKind = ext.endsWith(".0pa")
    ? "program"
    : ext.endsWith(".0da")
      ? "data"
      : "unknown";
  const k_v2 = headerValue(lines, "K_V2"); // "Progstand:  9RKMI20S"
  const progstand = k_v2?.match(/Progstand:\s*(\S+)/i)?.[1] ?? null;
  const identification = headerValue(lines, "K_F1");
  return {
    kind,
    system: headerValue(lines, "ZL_System"),
    projekt: headerValue(lines, "ZL_Projekt"),
    fileName: name,
    progstand,
    identification,
    series: /serien/i.test(identification ?? ""),
    siemensFile: headerValue(lines, "Z_File-Name"),
    stand: headerValue(lines, "K_Stand"),
  };
}

export interface ExchangeVerify {
  ok: boolean;
  /** Number of payload bytes (excluding 0xFF fill), from parseIntelHex. */
  bytes: number;
  /** Fill bytes skipped. */
  skipped: number;
  /** $REFERENZ / program id if present in the payload. */
  reference: string | null;
  /** Error message if the payload is broken (bad checksum, short record, …). */
  error?: string;
}

/**
 * Verify the Intel-HEX payload of an exchange file: every record checksum must
 * pass and there must be real data. Reuses the app's Intel-HEX parser so the
 * exact same validation runs here as on the write path.
 */
export function verifyExchangeFile(text: string): ExchangeVerify {
  try {
    const img = parseIntelHex(text);
    return { ok: true, bytes: img.bytes, skipped: img.skipped, reference: img.reference };
  } catch (err) {
    return {
      ok: false,
      bytes: 0,
      skipped: 0,
      reference: null,
      error: err instanceof Error ? err.message : "The Intel-HEX payload could not be read.",
    };
  }
}

export interface ZusbauEntry {
  /** Assembly (Zusammenbau) number. */
  zb: string;
  typ: string;
  /** Hardware number — matches the ".0pa" program file (`<hw>A.0pa`). */
  hw: string;
  ix: string;
  /** Software number — matches the ".0da" data file (`S<sw-digits>.0da`). */
  sw: string;
  am: string;
  pin: string;
  /** Freikennung column. */
  cs: string;
}

/** Parse a <SGTYP>.DAT Zusbauvorschrift (CSV-ish, ';'-comment lines ignored). */
export function parseZusbau(text: string): ZusbauEntry[] {
  const out: ZusbauEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(";") || line.startsWith("$")) continue;
    // 8619598,0000000,8613002,A,8619599DA,0FFFFFFFFFD,000,1 1
    const m = line.match(
      /^(\d+),(\d+),(\d+),([A-Z0-9]),(\S+),(\S+),(\d+),(\S)\s+(\S)$/
    );
    if (!m) continue;
    out.push({
      zb: m[1],
      typ: m[2],
      hw: m[3],
      ix: m[4],
      sw: m[5],
      am: m[6],
      pin: m[7],
      cs: m[9],
    });
  }
  return out;
}

/** Program (.0pa) file name expected for a hardware number. */
export function programFileForHw(hw: string): string {
  return `${hw}A.0pa`;
}

/** Data (.0da) file name expected for a software number (trailing letters dropped). */
export function dataFileForSw(sw: string): string {
  return `S${sw.replace(/[A-Za-z]+$/, "")}.0da`;
}

export interface FlashChoice {
  entry: ZusbauEntry;
  program: string;
  data: string;
  /** True when both expected files are present in `available`. */
  programAvailable: boolean;
  dataAvailable: boolean;
}

/**
 * Given the Zusbau table and (optionally) the set of flash files you actually
 * have, resolve the stock program + data pair for a DME identified by HW
 * and/or SW number. Pass whichever identifiers you read from the car.
 */
export function pickStockFlash(
  entries: ZusbauEntry[],
  id: { hw?: string; sw?: string },
  available: string[] = []
): FlashChoice | null {
  const have = new Set(available.map((f) => f.toUpperCase()));
  const entry = entries.find(
    (e) =>
      (id.sw && e.sw.toUpperCase() === id.sw.toUpperCase()) ||
      (id.hw && e.hw === id.hw)
  );
  if (!entry) return null;
  const program = programFileForHw(entry.hw);
  const data = dataFileForSw(entry.sw);
  return {
    entry,
    program,
    data,
    programAvailable: have.has(program.toUpperCase()),
    dataAvailable: have.has(data.toUpperCase()),
  };
}
