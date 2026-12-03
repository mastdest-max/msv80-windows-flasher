// Standalone verification for the NCS DATEN parsers, run with:
//   node --experimental-strip-types scripts/verify-ncs.ts
// Asserts the CABD reader, SGFAM map and FA-code (ZUS) parser against the
// committed real-data fixtures in src/lib/msv/__fixtures__/ncs/.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readCabd } from "../src/lib/msv/ncs-cabd.ts";
import {
  parseSgFam,
  parseAtZus,
  indexFaCodes,
  cabdFamilyForSg,
} from "../src/lib/msv/ncs-daten.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fx = (n: string) => join(here, "../src/lib/msv/__fixtures__/ncs", n);
const bytes = (n: string) => new Uint8Array(readFileSync(fx(n)));
const text = (n: string) => readFileSync(fx(n), "latin1");

let failures = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}  ${detail}`);
  }
}

console.log("CABD reader:");
const msv = readCabd(bytes("MSV80.C06"));
check("MSV80.C06 dateiname", msv.dateiname === "MSV80.C06", msv.dateiname);
check(
  "MSV80.C06 blocks",
  JSON.stringify(msv.blocks) === JSON.stringify(["Vmax-Config", "OL_UL-Config"]),
  JSON.stringify(msv.blocks)
);
const cid = readCabd(bytes("CID_90.C02"));
check("CID_90.C02 dateiname", cid.dateiname === "CID_90.C02", cid.dateiname);
check(
  "CID_90.C02 has known blocks",
  ["EEPROM_Security", "Power_Management", "Photo_Sensor", "DTC_Adjustment"].every(
    (b) => cid.blocks.includes(b)
  ),
  JSON.stringify(cid.blocks)
);

console.log("SGFAM module map:");
const sgfam = parseSgFam(text("E89SGFAM.DAT"));
check("97 modules parsed", sgfam.length === 97, String(sgfam.length));
check("CID -> CID_90", cabdFamilyForSg(sgfam, "CID") === "CID_90");
check("DSC -> DSC_87", cabdFamilyForSg(sgfam, "DSC") === "DSC_87");
check("62BMO -> MSD80", cabdFamilyForSg(sgfam, "62BMO") === "MSD80");

console.log("FA codes (ZUS):");
const fa = parseAtZus(text("E89AT.ZUS"));
check("many FA codes", fa.length > 200, String(fa.length));
const faIdx = indexFaCodes(fa);
check(
  "MTFL = daytime running lights",
  faIdx.get("MTFL")?.description === "mit Tagfahrlicht",
  faIdx.get("MTFL")?.description
);
check(
  "FLCS present (K word)",
  faIdx.get("FLCS")?.kind === "K" &&
    (faIdx.get("FLCS")?.description.includes("Fahrlichtsteuerung") ?? false),
  faIdx.get("FLCS")?.description
);

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
