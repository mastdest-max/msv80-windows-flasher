// NCS CABD (.C**) coding-data reader — READ-ONLY / decode-and-display.
//
// The .C** files are BMW NCS "SGDAT" binaries: a schema header (record-type
// dictionary) terminated by 0xFFFF, followed by a data section whose records
// follow the schema. The schema (always identical across modules) defines:
//   DATEINAME, SGID_CODIERINDEX/HARDWARENUMMER/SWNUMMER, SPEICHERORG,
//   ANLIEFERZUSTAND, CODIERDATENBLOCK (BLOCKNR,WORTADR,BYTEADR,BEZEICHNUNG),
//   HERSTELLERDATENBLOCK, PARZUWEISUNG_FSW (BLOCKNR,WORTADR,BYTEADR,FSW,
//   INDEX,MASKE,EINHEIT,INDIVID), PARZUWEISUNG_DIR, KENNUNG_* ...
//
// This module extracts the parts that can be read UNAMBIGUOUSLY and safely:
//   * the SG file identity (DATEINAME), and
//   * the readable coding-block names (CODIERDATENBLOCK BEZEICHNUNG), which are
//     the section labels NCS Dummy shows in its tree (e.g. "Vmax-Config",
//     "EEPROM_Security", "Check-Control", "CTM_OPTIONEN").
//
// It deliberately does NOT yet decode the per-parameter PARZUWEISUNG_FSW
// byte/bit/mask records into writable settings. That decode must be exact — a
// wrong mask or address would mis-code a module — so it is gated behind
// validated work and is never used to write coding. Treat everything here as a
// navigation/inspection aid only.

export interface CabdInfo {
  /** The SG file name stored inside the file, e.g. "MSV80.C06". */
  dateiname: string;
  /** Human-readable coding-block names (CODIERDATENBLOCK BEZEICHNUNG), in file order. */
  blocks: string[];
  /** Byte length of the file. */
  size: number;
  /** Offset of the schema terminator (0xFFFF); data section begins after it. */
  dataStart: number;
}

const SCHEMA_TOKENS = new Set([
  "BYTE",
  "BLOCK",
  "BYTE BLOCK",
  "L",
  "BYTE BLOCK L",
]);

/** Find the first 0xFF 0xFF (schema/data boundary). Returns -1 if absent. */
function findSchemaEnd(buf: Uint8Array): number {
  for (let i = 0; i + 1 < buf.length; i++) {
    if (buf[i] === 0xff && buf[i + 1] === 0xff) return i;
  }
  return -1;
}

/** Extract printable latin1 runs (identifier-like) from a byte range. */
function identifierRuns(buf: Uint8Array, start: number, end: number): string[] {
  const out: string[] = [];
  let cur = "";
  const flush = () => {
    const s = cur.trim();
    // identifier-ish: starts with letter/underscore, >=3 alnum/._- chars
    if (
      s.length >= 3 &&
      /^[A-Za-z_]/.test(s) &&
      (s.match(/[A-Za-z0-9]/g)?.length ?? 0) >= 3
    ) {
      out.push(s);
    }
    cur = "";
  };
  for (let i = start; i < end; i++) {
    const b = buf[i];
    // allow letters, digits, _ - and interior spaces; anything else ends a run
    if (
      (b >= 0x41 && b <= 0x5a) || // A-Z
      (b >= 0x61 && b <= 0x7a) || // a-z
      (b >= 0x30 && b <= 0x39) || // 0-9
      b === 0x5f || // _
      b === 0x2d || // -
      b === 0x2e || // . (keeps "MSV80.C06" intact)
      b === 0x20 // space
    ) {
      cur += String.fromCharCode(b);
    } else {
      flush();
    }
  }
  flush();
  return out;
}

/**
 * Parse a .C** CABD file (read-only). Extracts the SG identity and the
 * readable coding-block names. Byte-level parameter decoding is intentionally
 * out of scope here (see module header).
 */
export function readCabd(bytes: Uint8Array): CabdInfo {
  const end = findSchemaEnd(bytes);
  const dataStart = end >= 0 ? end + 2 : 0;
  const runs = identifierRuns(bytes, dataStart, bytes.length);
  const dateiname = runs.length ? runs[0] : "";
  const blocks = runs
    .slice(1)
    .filter((s) => !SCHEMA_TOKENS.has(s) && s !== dateiname);
  return { dateiname, blocks, size: bytes.length, dataStart };
}
