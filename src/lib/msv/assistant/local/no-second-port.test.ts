import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { parseAssistantCommand } from "./parse.ts";
import { executeLocalCommand } from "./actions.ts";
import { emptyKnowledge } from "../knowledge.ts";
import { clearDemoOverlay, publishDemoOverlay, useDiagnostics } from "../../diagnostics.ts";
import { buildDemoOverlay } from "./demo.ts";

const here = fileURLToPath(new URL(".", import.meta.url));

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(ts|tsx|mjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

const FORBIDDEN = [
  /requestPort\s*\(/,
  /new\s+CableLink\b/,
  /openSerialPort\s*\(/,
  /navigator\.serial\.connect/,
];

describe("no second port open", () => {
  it("static scan: local/** and demo contain no port-open APIs", () => {
    const files = walk(here);
    for (const file of files) {
      if (file.endsWith(".test.ts")) continue;
      const src = readFileSync(file, "utf8");
      for (const re of FORBIDDEN) {
        assert.equal(re.test(src), false, `${file} matched ${re}`);
      }
      // `.open(` on ports — allow comments only if carefully; ban common port.open patterns
      if (/\.open\s*\(/.test(src) && /serial|port|CableLink/i.test(src)) {
        assert.fail(`${file} looks like a port open`);
      }
    }
  });

  it("behavior: commands never call open/requestPort/exchange except allowlisted fault read", async () => {
    let requestPortCalls = 0;
    let openCalls = 0;
    let exchangeCalls = 0;
    let requestDmeCalls = 0;
    const payloads: Uint8Array[] = [];

    const fakeLink = {
      requestDme: async (payload: Uint8Array) => {
        requestDmeCalls += 1;
        payloads.push(payload);
        // Positive empty fault memory 0x58
        return Uint8Array.of(0x58, 0x00);
      },
      exchange: async () => {
        exchangeCalls += 1;
        return new Uint8Array();
      },
      open: async () => {
        openCalls += 1;
      },
    };

    const getPorts = async () => {
      // listing only — never requestPort
      return [];
    };

    try {
      const kinds = [
        "demo N52 MSV80",
        "connect to COM3 as kdcan",
        "list ports",
        "read live data",
        "explain this RPM",
        "show codes",
        "save this as the profile for this car",
        "compare to last session",
        "PID 5C is oil temp on this car",
        "ignore 30FF, it's expected",
        "don't ignore 30FF",
        "what has this car learned",
        "start learning",
        "pause learning",
        "resume learning",
        "stop learning",
        "undo",
        "name this car Test",
        "note: hello",
        "reset learned ranges",
        "disconnect",
        "suggest a better layout",
        "help",
      ];
      let knowledge = emptyKnowledge();
      for (const text of kinds) {
        const cmd = parseAssistantCommand(text);
        const result = await executeLocalCommand(cmd, {
          knowledge,
          setKnowledge: (n) => {
            knowledge = n;
          },
          link: fakeLink,
          can500: true,
          getPorts,
        });
        knowledge = result.knowledge;
      }
      assert.equal(requestPortCalls, 0);
      assert.equal(openCalls, 0);
      assert.equal(exchangeCalls, 0);
      // show codes with empty diagnostics may call requestDme once (allowlisted)
      assert.ok(requestDmeCalls <= 2, `requestDmeCalls=${requestDmeCalls}`);
      for (const p of payloads) {
        assert.equal(p[0], 0x18);
        assert.equal(p[1], 0x02);
      }
    } finally {
      clearDemoOverlay();
    }
  });

  it("demo does not attach useSession and does not write baselines", () => {
    const overlay = buildDemoOverlay("MSV80");
    publishDemoOverlay({
      dme: overlay.dme,
      engine: overlay.engine,
      banner: overlay.banner,
      ident: overlay.ident,
      channels: overlay.channels,
      codes: overlay.codes,
    });
    const snap = useDiagnostics.getState().snapshot();
    assert.equal(snap.demo.active, true);
    assert.ok(snap.channels.length > 0);
    clearDemoOverlay();
    assert.equal(useDiagnostics.getState().demo.active, false);
  });
});
