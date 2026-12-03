// Standalone checks for the WinKFP flash-set parsers.
// Run: node --experimental-strip-types --loader ./scripts/ts-ext-loader.mjs scripts/verify-flash.ts
//
// Fixtures in src/lib/msv/__fixtures__/flash are trimmed copies of real BMW
// exchange files (full metadata header + a few Intel-HEX records + EOF) so this
// runs without the multi-megabyte originals.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parseExchangeHeader,
  verifyExchangeFile,
  parseZusbau,
  programFileForHw,
  dataFileForSw,
  pickStockFlash,
} from "../src/lib/msv/flash-set.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fx = join(here, "..", "src", "lib", "msv", "__fixtures__", "flash");

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, got?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name}${got !== undefined ? ` — got ${JSON.stringify(got)}` : ""}`);
  }
}

// --- .0pa program container -------------------------------------------------
const paText = readFileSync(join(fx, "7602216A.0pa"), "utf8");
const pa = parseExchangeHeader(paText, "7602216A.0pa");
check("pa.kind == program", pa.kind === "program", pa.kind);
check("pa.system == MSV80", pa.system === "MSV80", pa.system);
check("pa.fileName == 7602216A.0pa", pa.fileName === "7602216A.0pa", pa.fileName);
check("pa.progstand == 9RKMI20S", pa.progstand === "9RKMI20S", pa.progstand);
check("pa.series true (Serien-SW)", pa.series === true, pa.identification);
check("pa.siemensFile == 4V5B2RY0.s19", pa.siemensFile === "4V5B2RY0.s19", pa.siemensFile);
const paV = verifyExchangeFile(paText);
check("pa payload verifies", paV.ok === true, paV.error);

// --- .0da data container ----------------------------------------------------
const daText = readFileSync(join(fx, "S8619599.0da"), "utf8");
const da = parseExchangeHeader(daText, "S8619599.0da");
check("da.kind == data", da.kind === "data", da.kind);
check("da.system == MSV80.1", da.system === "MSV80.1", da.system);
check("da.projekt == N52KP/N51", da.projekt === "N52KP/N51", da.projekt);
check("da.series false (no Serien-SW)", da.series === false, da.identification);
const daV = verifyExchangeFile(daText);
check("da payload verifies", daV.ok === true, daV.error);

// --- corrupt payload is rejected --------------------------------------------
const broken = daText.replace(/:02000002/, ":02000003"); // flip a byte, checksum now wrong
check("corrupt payload rejected", verifyExchangeFile(broken).ok === false);

// --- Zusbauvorschrift (MSV801.DAT) rows -------------------------------------
const datSample = [
  "; Zusbauvorschrift MSV80.1",
  "$HEADER something",
  "8619598,0000000,8613002,A,8619599DA,0FFFFFFFFFD,000,1 1",
  "8619596,0000000,8613000,A,8619597DA,0FFFFFFFFFD,000,1 1",
  "",
].join("\n");
const zb = parseZusbau(datSample);
check("parseZusbau found 2 rows", zb.length === 2, zb.length);
check("row0 zb", zb[0].zb === "8619598", zb[0].zb);
check("row0 hw", zb[0].hw === "8613002", zb[0].hw);
check("row0 sw", zb[0].sw === "8619599DA", zb[0].sw);

// --- file-name derivation ---------------------------------------------------
check("programFileForHw", programFileForHw("8613002") === "8613002A.0pa", programFileForHw("8613002"));
check("dataFileForSw strips suffix", dataFileForSw("8619599DA") === "S8619599.0da", dataFileForSw("8619599DA"));

// --- stock picker: match a DME by SW, resolve program+data, check availability
const pick = pickStockFlash(zb, { sw: "8619599DA" }, ["8613002A.0pa", "S8619599.0da"]);
check("picker resolves entry", pick !== null && pick.entry.hw === "8613002", pick?.entry.hw);
check("picker program file", pick?.program === "8613002A.0pa", pick?.program);
check("picker data file", pick?.data === "S8619599.0da", pick?.data);
check("picker program available", pick?.programAvailable === true);
check("picker data available", pick?.dataAvailable === true);
const pick2 = pickStockFlash(zb, { hw: "8613000" }, []);
check("picker by hw, nothing available", pick2?.programAvailable === false && pick2?.entry.sw === "8619597DA");
check("picker unknown id -> null", pickStockFlash(zb, { sw: "9999999" }) === null);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
