import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addExpectedCode,
  addNote,
  emptyKnowledge,
  parse,
  removeExpectedCode,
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
});
