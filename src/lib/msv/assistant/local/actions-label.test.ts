import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { carKeyFor, emptyKnowledge, setPidLabel } from "../knowledge.ts";
import { clearDemoOverlay, diagnosticsSnapshot, publishDemoOverlay } from "../../diagnostics.ts";
import { buildDemoOverlay } from "./demo.ts";
import { executeLocalCommand } from "./actions.ts";
import { parseAssistantCommand } from "./parse.ts";

describe("local label actions", () => {
  it("demo mode does not learn label add or remove", async () => {
    const overlay = buildDemoOverlay("MSV80");
    publishDemoOverlay({
      dme: overlay.dme,
      engine: overlay.engine,
      banner: overlay.banner,
      ident: overlay.ident,
      channels: overlay.channels,
      codes: overlay.codes,
    });
    try {
      assert.equal(diagnosticsSnapshot().demo.active, true);
      const carKey = carKeyFor(diagnosticsSnapshot().dmeIdent);
      let knowledge = setPidLabel(emptyKnowledge(), carKey, "5C", "oil temp");
      const undoLen = knowledge.undo.length;

      const add = await executeLocalCommand(parseAssistantCommand("coolant is engine coolant temp"), {
        knowledge,
        setKnowledge: (n) => {
          knowledge = n;
        },
        link: null,
        can500: false,
      });
      assert.match(add.reply, /Demo data is not written/i);
      assert.equal(add.knowledge.cars[carKey]?.pidLabels.coolant, undefined);
      assert.equal(add.knowledge.undo.length, undoLen);

      const rem = await executeLocalCommand(parseAssistantCommand("forget PID 5C"), {
        knowledge,
        setKnowledge: (n) => {
          knowledge = n;
        },
        link: null,
        can500: false,
      });
      assert.match(rem.reply, /Demo data is not written/i);
      assert.equal(rem.knowledge.cars[carKey]?.pidLabels["5C"], "oil temp");
      assert.equal(rem.knowledge.undo.length, undoLen);
    } finally {
      clearDemoOverlay();
    }
  });

  it("add and remove labels outside demo, undo restores", async () => {
    clearDemoOverlay();
    let knowledge = emptyKnowledge();
    const deps = {
      setKnowledge: (n: typeof knowledge) => {
        knowledge = n;
      },
      link: null as null,
      can500: false,
    };

    let r = await executeLocalCommand(parseAssistantCommand("parameter rpm is engine speed on this car"), {
      ...deps,
      knowledge,
    });
    knowledge = r.knowledge;
    assert.match(r.reply, /engine speed/i);
    assert.equal(knowledge.cars.unknown?.pidLabels.rpm, "engine speed");

    r = await executeLocalCommand(parseAssistantCommand("forget parameter rpm"), { ...deps, knowledge });
    knowledge = r.knowledge;
    assert.match(r.reply, /Removed label for rpm/i);
    assert.equal(knowledge.cars.unknown?.pidLabels.rpm, undefined);

    r = await executeLocalCommand(parseAssistantCommand("undo"), { ...deps, knowledge });
    knowledge = r.knowledge;
    assert.equal(knowledge.cars.unknown?.pidLabels.rpm, "engine speed");
  });
});
