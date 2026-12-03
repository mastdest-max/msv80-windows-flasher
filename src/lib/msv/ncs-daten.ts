// NCS SP-DATEN index parsers.
//
// These parse the plain-text/structured NCS "DATEN" folder index files that
// ship alongside the binary .C** CABD coding files:
//
//   * <BR>SGFAM.DAT  — maps each logical control module (SG) to its CABD file
//                      family and SGBD, e.g. CID -> CID_90, DSC -> DSC_87.
//   * <BR>AT.ZUS     — the vehicle-order (FA) code list: the E / H / K words
//                      with their German descriptions, e.g. K MTFL = "mit
//                      Tagfahrlicht" (daytime running lights on).
//
// This is the translated layer that drives the FA/VO-coding menu: every FA
// code here carries a human-readable description straight from BMW's data, so
// no external keyword table is required. (The per-function FSW/PSW name table
// needed to name individual coding *bits* lives in the SGBD / ASCII SWT*.TXT
// files, which are NOT part of the DATEN folder — see ncs-cabd.ts.)

export interface SgFamEntry {
  /** Logical SG short name used in the vehicle order, e.g. "CIC", "DSC", "62BMO". */
  sg: string;
  /** Auftragsdatei reference (column 2), e.g. "A_E65". */
  cabdRef: string;
  /** CABD / SGBD family (column 3) — the base name of the .C** file family,
   *  e.g. "CID_90", "DSC_87", "CICR". Match this against available .C** files. */
  sgbd: string;
}

/** Parse a <BR>SGFAM.DAT (Baureihen-SGFAM/ZCS) file. Text decoded as latin1. */
export function parseSgFam(text: string): SgFamEntry[] {
  const out: SgFamEntry[] = [];
  const re = /^S (\S+)\s+(\S+)\s+(\S+)\s+\d+\s+\d+/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out.push({ sg: m[1], cabdRef: m[2], sgbd: m[3] });
  }
  return out;
}

export type FaWordKind = "E" | "H" | "K";

export interface FaCode {
  /** E = development, H = retrofit/history, K = customer-codeable. */
  kind: FaWordKind;
  /** 4-char FA code, e.g. "MTFL", "FLCS". */
  code: string;
  /** German description from the .ZUS file. */
  description: string;
}

/**
 * Parse a <BR>AT.ZUS vehicle-order code list. Returns every E/H/K word that
 * carries a description comment. Text decoded as latin1.
 */
export function parseAtZus(text: string): FaCode[] {
  const out: FaCode[] = [];
  const re = /^([EHK]) (\S{4})\s+\/\/(.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    out.push({
      kind: m[1] as FaWordKind,
      code: m[2],
      description: m[3].trim(),
    });
  }
  return out;
}

/** Index FA codes by code for quick description lookup (last definition wins). */
export function indexFaCodes(codes: FaCode[]): Map<string, FaCode> {
  const map = new Map<string, FaCode>();
  for (const c of codes) map.set(c.code, c);
  return map;
}

/**
 * Resolve a logical SG to the CABD .C** file family name, given a SGFAM table.
 * Returns the sgbd family (e.g. "CID_90") or undefined if the SG is unknown.
 */
export function cabdFamilyForSg(
  sgFam: SgFamEntry[],
  sg: string
): string | undefined {
  return sgFam.find((e) => e.sg === sg)?.sgbd;
}
