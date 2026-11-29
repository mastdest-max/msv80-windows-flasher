import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addCorrection,
  addKnownError,
  baselineFor,
  baselineStd,
  carKeyFor,
  classifyOperatingState,
  clearAll,
  clearCar,
  emptyKnowledge,
  mergeDeveloperUpdates,
  parse,
  relevantEntries,
  serialize,
  updateBaseline,
} from "./knowledge.ts";

describe("knowledge", () => {
  it("classifies operating states from rpm/load/speed", () => {
    assert.equal(classifyOperatingState({ rpm: 0 }), "key_on_engine_off");
    assert.equal(classifyOperatingState({ rpm: 750, speed: 0, load: 18 }), "idle");
    assert.equal(classifyOperatingState({ rpm: 2200, speed: 80, load: 35 }), "cruise");
    assert.equal(classifyOperatingState({ rpm: 4200, load: 70 }), "load");
    assert.equal(classifyOperatingState({}), "unknown");
  });

  it("builds car keys from ident", () => {
    assert.equal(carKeyFor({ program: "MI20S" }), "MI20S");
    assert.equal(carKeyFor({ family: "MSV80" }), "MSV80");
    assert.equal(carKeyFor(null), "unknown");
  });

  it("updates baselines with Welford stats", () => {
    let store = emptyKnowledge();
    store = updateBaseline(store, "car1", "coolant", "idle", 80, "°C");
    store = updateBaseline(store, "car1", "coolant", "idle", 90, "°C");
    store = updateBaseline(store, "car1", "coolant", "idle", 100, "°C");
    const stat = baselineFor(store, "car1", "coolant", "idle");
    assert.ok(stat);
    assert.equal(stat.n, 3);
    assert.equal(stat.mean, 90);
    assert.equal(stat.min, 80);
    assert.equal(stat.max, 100);
    assert.ok(baselineStd(stat) > 0);
  });

  it("stores corrections and clears cars", () => {
    let store = emptyKnowledge();
    store = addCorrection(store, "car1", { id: "c1", text: "coolant should read ~90 at idle", channelId: "coolant", source: "user" });
    assert.equal(store.cars.car1.corrections.length, 1);
    store = clearCar(store, "car1");
    assert.equal(store.cars.car1, undefined);
    store = addKnownError(store, "car1", {
      id: "e1",
      pattern: "RX timeout",
      explanation: "no reply",
      fix: "ignition on",
      source: "user",
    });
    store = clearAll(store);
    assert.deepEqual(store, emptyKnowledge());
  });

  it("merges developer updates with dedupe and validation", () => {
    let store = emptyKnowledge();
    const updates = {
      version: 1,
      knownErrors: [
        { id: "kdcan-rx-timeout", pattern: "RX timeout", explanation: "no reply", fix: "check ignition" },
        { id: "kdcan-rx-timeout", pattern: "RX timeout", explanation: "dup", fix: "dup" },
      ],
      corrections: [],
    };
    const first = mergeDeveloperUpdates(store, updates);
    assert.equal(first.added, 1);
    store = first.store;
    const second = mergeDeveloperUpdates(store, updates);
    assert.equal(second.added, 0);
    assert.equal(second.skipped, 2);
    const bad = mergeDeveloperUpdates(store, { version: 99, knownErrors: [] });
    assert.ok(bad.error);
  });

  it("parse rejects bad input and migrates v1→v2", () => {
    assert.throws(() => parse("{"), /not valid/);
    assert.throws(() => parse({ version: 99, cars: {} }), /Unsupported/);
    assert.throws(() => parse({ version: 1, cars: [] }), /cars map/);
    const ok = parse(serialize(emptyKnowledge()));
    assert.equal(ok.version, 2);
    const v1 = parse(
      JSON.stringify({
        version: 1,
        cars: {
          car1: {
            carKey: "car1",
            label: "car1",
            baselines: {},
            knownErrors: [],
            corrections: [],
            notes: [],
          },
        },
      }),
    );
    assert.equal(v1.version, 2);
    assert.deepEqual(v1.cars.car1.pidLabels, {});
    assert.deepEqual(v1.cars.car1.expectedCodes, []);
    assert.deepEqual(v1.undo, []);
  });

  it("relevantEntries pulls matching known errors", () => {
    let store = emptyKnowledge();
    store = addKnownError(store, "_shared", {
      id: "e1",
      pattern: "RX timeout",
      explanation: "nothing came back",
      fix: "ignition",
      source: "developer",
    });
    const hit = relevantEntries(store, null, { logText: "RX timeout on wake" });
    assert.equal(hit.knownErrors.length, 1);
  });
});
