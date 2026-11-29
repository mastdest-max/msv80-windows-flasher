import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addExpectedCode,
  addNote,
  emptyKnowledge,
  lookupPidLabel,
  normalizePidLabelKey,
  parse,
  removeExpectedCode,
  removePidLabel,
  resetLearnedRanges,
  saveSession,
  setCarName,
  setPidLabel,
  undoLast,
  updateBaseline,
} from "../knowledge.ts";

const V1_JSON = JSON.stringify({
  version: 1,
  cars: {
    MI20S: {
      carKey: "MI20S",
      label: "MI20S",
      dmeIdent: "MSV80",
      baselines: {
        coolant: {
          idle: { n: 3, mean: 90, m2: 50, min: 80, max: 100, unit: "°C", updated: 1 },
        },
      },
      knownErrors: [],
      corrections: [{ id: "c1", text: "coolant ~90", source: "user", added: 1 }],
      notes: [{ id: "n1", text: "old note", added: 1 }],
    },
  },
});

describe("knowledge v2 learning / undo", () => {
  it("migrates real v1 JSON and keeps mergeable fields", () => {
    const store = parse(V1_JSON);
    assert.equal(store.version, 2);
    assert.equal(store.cars.MI20S.corrections.length, 1);
    assert.equal(store.cars.MI20S.notes.length, 1);
    assert.equal(store.cars.MI20S.baselines.coolant.idle.mean, 90);
    assert.deepEqual(store.cars.MI20S.pidLabels, {});
    assert.deepEqual(store.cars.MI20S.expectedCodes, []);
    assert.deepEqual(store.cars.MI20S.sessions, []);
    assert.deepEqual(store.undo, []);
  });

  it("undoes every undoable kind including reset ranges", () => {
    let store = emptyKnowledge();
    store = setCarName(store, "car1", "Blue");
    store = setPidLabel(store, "car1", "5C", "oil temp");
    store = addExpectedCode(store, "car1", "30FF", "expected");
    store = addNote(store, "car1", "note text");
    store = updateBaseline(store, "car1", "rpm", "idle", 700, "rpm");
    store = saveSession(store, "car1", ["30FF"]);
    assert.equal(store.cars.car1.sessions.length, 1);
    store = removeExpectedCode(store, "car1", "30FF");
    assert.equal(store.cars.car1.expectedCodes.length, 0);

    // undo remove expected → expected back
    let r = undoLast(store, "car1");
    store = r.store;
    assert.match(r.summary || "", /expected/i);
    assert.equal(store.cars.car1.expectedCodes.length, 1);

    store = resetLearnedRanges(store, "car1");
    assert.deepEqual(store.cars.car1.baselines, {});
    r = undoLast(store, "car1");
    store = r.store;
    assert.match(r.summary || "", /Reset/);
    assert.ok(store.cars.car1.baselines.rpm);

    // undo session, note, label, name
    r = undoLast(store, "car1");
    store = r.store;
    assert.match(r.summary || "", /session/i);
    r = undoLast(store, "car1");
    store = r.store;
    assert.match(r.summary || "", /note/i);
    r = undoLast(store, "car1");
    store = r.store;
    assert.match(r.summary || "", /Labeled|expected/i);
  });

  it("does not treat demo learning as a session (sessions always demo:false)", () => {
    let store = emptyKnowledge();
    store = saveSession(store, "car1", ["2A82"]);
    assert.equal(store.cars.car1.sessions[0].demo, false);
  });

  it("adds labels by channel name with normalized keys and length caps", () => {
    let store = emptyKnowledge();
    store = setPidLabel(store, "car1", "RPM", "Engine Speed");
    assert.equal(normalizePidLabelKey("RPM"), "rpm");
    assert.equal(normalizePidLabelKey("5c"), "5C");
    assert.equal(store.cars.car1.pidLabels.rpm, "Engine Speed");
    assert.equal(lookupPidLabel(store.cars.car1.pidLabels, "Rpm")?.label, "Engine Speed");

    const longKey = "k".repeat(80);
    const longLabel = "L".repeat(200);
    store = setPidLabel(store, "car1", longKey, longLabel);
    const storedKey = Object.keys(store.cars.car1.pidLabels).find((k) => k.startsWith("k"));
    assert.ok(storedKey);
    assert.equal(storedKey!.length, 64);
    assert.equal(store.cars.car1.pidLabels[storedKey!].length, 128);

    const before = store;
    store = setPidLabel(store, "car1", "rpm", "   ");
    assert.equal(store, before);
    store = setPidLabel(store, "car1", "", "x");
    assert.equal(store, before);
  });

  it("removePidLabel is undoable and case-insensitive; missing is a no-op", () => {
    let store = emptyKnowledge();
    store = setPidLabel(store, "car1", "5C", "oil temp");
    store = setPidLabel(store, "car1", "coolant", "engine coolant temp");
    const undoBefore = store.undo.length;

    const missing = removePidLabel(store, "car1", "map");
    assert.equal(missing.removed, null);
    assert.equal(missing.store, store);
    assert.equal(missing.store.undo.length, undoBefore);

    const removed = removePidLabel(store, "car1", "5c");
    assert.equal(removed.removed, "oil temp");
    store = removed.store;
    assert.equal(store.cars.car1.pidLabels["5C"], undefined);
    assert.equal(store.cars.car1.pidLabels.coolant, "engine coolant temp");
    assert.equal(store.undo[store.undo.length - 1]?.kind, "label-remove");

    const r = undoLast(store, "car1");
    store = r.store;
    assert.match(r.summary || "", /Removed label/i);
    assert.equal(store.cars.car1.pidLabels["5C"], "oil temp");
  });
});
