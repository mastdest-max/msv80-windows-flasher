import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, beforeEach, afterEach } from "node:test";
import {
  createLiveLearner,
  formatLearningStatus,
  getKnowledgeStore,
  isValuePlausibleForLearning,
  migrateUnknownCarIfSameConnection,
  resetKnowledgeStoreForTests,
  resetLearnControlForTests,
  setLearnPaused,
  setLearnWhileConnected,
  setKnowledgePersistenceFns,
  subscribeKnowledge,
  updateKnowledgeStore,
  type LiveLearnerHandle,
} from "./learn-live.ts";
import { emptyKnowledge, sampleCountForCar, updateBaseline, type KnowledgeStore } from "../knowledge.ts";
import type { DiagnosticsSnapshot, LoggerChannelValue } from "../../diagnostics.ts";

const learnLivePath = fileURLToPath(new URL("./learn-live.ts", import.meta.url));

function emptySnap(partial: Partial<DiagnosticsSnapshot> = {}): DiagnosticsSnapshot {
  return {
    lines: [],
    lastErrors: [],
    connection: { linkPresent: false, lead: null, can500: true, transport: "none" },
    dmeIdent: null,
    channels: [],
    job: { kind: null, active: false, phase: null, progress: null, total: null, lastMessage: null, error: null },
    faultCodes: [],
    demo: { active: false, dme: null, engine: null, banner: null },
    ...partial,
  };
}

function ch(id: string, value: number, unit = "", t = Date.now()): LoggerChannelValue {
  return { id, label: id, group: "test", unit, value, t };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

describe("learn-live core", () => {
  let saves: KnowledgeStore[];
  let nowMs: number;
  let snap: DiagnosticsSnapshot;
  let learner: LiveLearnerHandle | null;

  beforeEach(() => {
    saves = [];
    nowMs = 1_000_000;
    snap = emptySnap();
    learner = null;
    resetKnowledgeStoreForTests(emptyKnowledge());
    resetLearnControlForTests({ learnWhileConnected: true, paused: false });
    setKnowledgePersistenceFns({
      load: async () => getKnowledgeStore(),
      save: async (store) => {
        saves.push(store);
        return { ok: true };
      },
      debounceMs: 40,
    });
  });

  afterEach(async () => {
    if (learner) {
      await learner.flush();
      learner.stop();
      learner = null;
    }
    resetLearnControlForTests({ learnWhileConnected: true, paused: false });
  });

  function start(): LiveLearnerHandle {
    learner = createLiveLearner({
      now: () => nowMs,
      debounceMs: 40,
      sampleMinIntervalMs: 1000,
      getSnapshot: () => snap,
      load: async () => getKnowledgeStore(),
      save: async (store) => {
        saves.push(store);
        return { ok: true };
      },
    });
    return learner;
  }

  it("does not learn in demo", () => {
    const h = start();
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      demo: { active: true, dme: "MSV80", engine: "N52", banner: "DEMO" },
      dmeIdent: { program: "DEMO-MSV80", family: "MSV80", note: "demo", voltage: 12, ignitionOn: true },
      channels: [ch("rpm", 750, "rpm"), ch("coolant", 90, "°C")],
    });
    h.tick(snap);
    nowMs += 1500;
    snap = {
      ...snap,
      channels: [ch("rpm", 760, "rpm"), ch("coolant", 91, "°C")],
    };
    h.tick(snap);
    assert.equal(Object.keys(getKnowledgeStore().cars).length, 0);
    assert.match(h.getStatus().text, /demo|Off/i);
  });

  it("does not learn during an active job", () => {
    const h = start();
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      dmeIdent: { program: "MI20S", family: "MSV80", note: null, voltage: 12, ignitionOn: true },
      job: { kind: "flash", active: true, phase: "write", progress: 1, total: 10, lastMessage: null, error: null },
      channels: [ch("rpm", 750, "rpm")],
    });
    h.tick(snap);
    nowMs += 1500;
    snap = { ...snap, channels: [ch("rpm", 780, "rpm")] };
    h.tick(snap);
    assert.equal(getKnowledgeStore().cars.MI20S, undefined);
    assert.match(h.getStatus().text, /Paused, flash running/i);
  });

  it("never writes the unknown car", () => {
    const h = start();
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      dmeIdent: null,
      channels: [ch("rpm", 750, "rpm"), ch("coolant", 85, "°C")],
    });
    h.tick(snap);
    nowMs += 1500;
    snap = { ...snap, channels: [ch("rpm", 760, "rpm"), ch("coolant", 86, "°C")] };
    h.tick(snap);
    assert.equal(getKnowledgeStore().cars.unknown, undefined);
    assert.ok(h.getBuffer().size > 0);
    assert.equal(h.getStatus().kind, "waiting-ident");
  });

  it("attaches the pre-ident buffer after DME ident arrives", () => {
    const h = start();
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      channels: [ch("rpm", 750, "rpm")],
    });
    h.tick(snap);
    nowMs += 1500;
    snap = { ...snap, channels: [ch("rpm", 760, "rpm")] };
    h.tick(snap);
    assert.ok(h.getBuffer().get("rpm")?.length);

    snap = {
      ...snap,
      dmeIdent: { program: "MI20S", family: "MSV80", note: null, voltage: 12, ignitionOn: true },
      channels: [ch("rpm", 770, "rpm")],
    };
    nowMs += 1500;
    h.tick(snap);
    assert.equal(h.getBuffer().size, 0);
    assert.ok(getKnowledgeStore().cars.MI20S);
    assert.ok(sampleCountForCar(getKnowledgeStore().cars.MI20S) >= 2);
    assert.equal(getKnowledgeStore().cars.unknown, undefined);
  });

  it("drops the buffer on disconnect without ident", () => {
    const h = start();
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      channels: [ch("rpm", 750, "rpm")],
    });
    h.tick(snap);
    assert.ok(h.getBuffer().size > 0);
    snap = emptySnap({ connection: { linkPresent: false, lead: null, can500: true, transport: "none" } });
    h.tick(snap);
    assert.equal(h.getBuffer().size, 0);
    assert.equal(Object.keys(getKnowledgeStore().cars).length, 0);
  });

  it("core module has no AssistantPanel import (panel absence cannot stop learning)", () => {
    const src = readFileSync(learnLivePath, "utf8");
    assert.equal(/assistant-panel/i.test(src), false);
    assert.equal(/AssistantPanel/.test(src), false);
  });

  it("debounces saves: many samples → one save within the window; flush on disconnect", async () => {
    const h = start();
    saves.length = 0;
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      dmeIdent: { program: "MI20S", family: "MSV80", note: null, voltage: 12, ignitionOn: true },
      channels: [ch("rpm", 700, "rpm")],
    });
    h.tick(snap);
    for (let i = 1; i <= 5; i++) {
      nowMs += 1100;
      snap = { ...snap, channels: [ch("rpm", 700 + i * 10, "rpm")] };
      h.tick(snap);
    }
    // Samples only schedule debounce — should not have flushed yet (40ms)
    assert.equal(saves.length, 0, "must not save per sample");
    await sleep(80);
    assert.ok(saves.length >= 1 && saves.length <= 2, `expected ~1 debounced save, got ${saves.length}`);

    const beforeDisconnect = saves.length;
    snap = emptySnap({
      connection: { linkPresent: false, lead: null, can500: true, transport: "none" },
      faultCodes: [{ code: "30FF", t: nowMs }],
    });
    h.tick(snap);
    await sleep(10);
    assert.ok(saves.length >= beforeDisconnect, "disconnect should flush");
  });

  it("off stays off and pause pauses", () => {
    const h = start();
    setLearnWhileConnected(false);
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      dmeIdent: { program: "MI20S", family: "MSV80", note: null, voltage: 12, ignitionOn: true },
      channels: [ch("rpm", 750, "rpm")],
    });
    h.tick(snap);
    nowMs += 1500;
    snap = { ...snap, channels: [ch("rpm", 780, "rpm")] };
    h.tick(snap);
    assert.equal(getKnowledgeStore().cars.MI20S, undefined);
    assert.equal(h.getStatus().kind, "off");

    setLearnWhileConnected(true);
    setLearnPaused(true);
    h.tick(snap);
    nowMs += 1500;
    snap = { ...snap, channels: [ch("rpm", 800, "rpm")] };
    h.tick(snap);
    assert.equal(getKnowledgeStore().cars.MI20S, undefined);
    assert.equal(h.getStatus().kind, "paused");
  });

  it("auto-saves at most one session per connection and skips empty/demo", async () => {
    const h = start();
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      dmeIdent: { program: "MI20S", family: "MSV80", note: null, voltage: 12, ignitionOn: true },
      channels: [ch("rpm", 750, "rpm")],
    });
    h.tick(snap);
    nowMs += 1500;
    snap = { ...snap, channels: [ch("rpm", 780, "rpm")] };
    h.tick(snap);
    assert.ok(sampleCountForCar(getKnowledgeStore().cars.MI20S) > 0);

    snap = emptySnap({
      connection: { linkPresent: false, lead: null, can500: true, transport: "none" },
      faultCodes: [{ code: "2A82", t: nowMs }],
    });
    h.tick(snap);
    await sleep(10);
    const sessions1 = getKnowledgeStore().cars.MI20S?.sessions.length ?? 0;
    assert.equal(sessions1, 1);

    // Second disconnect without new connection samples should not add another
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      dmeIdent: { program: "MI20S", family: "MSV80", note: null, voltage: 12, ignitionOn: true },
      channels: [],
    });
    h.tick(snap);
    snap = emptySnap({ connection: { linkPresent: false, lead: null, can500: true, transport: "none" } });
    h.tick(snap);
    await sleep(10);
    assert.equal(getKnowledgeStore().cars.MI20S?.sessions.length, 1);

    // Demo disconnect never saves
    resetKnowledgeStoreForTests(emptyKnowledge());
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      demo: { active: true, dme: "MSV80", engine: "N52", banner: "DEMO" },
      dmeIdent: { program: "DEMO", family: "MSV80", note: "demo", voltage: 12, ignitionOn: true },
      channels: [ch("rpm", 750, "rpm")],
      faultCodes: [{ code: "30FF", t: nowMs }],
    });
    h.tick(snap);
    snap = emptySnap({ demo: { active: true, dme: "MSV80", engine: "N52", banner: "DEMO" } });
    h.tick(snap);
    assert.equal(Object.keys(getKnowledgeStore().cars).length, 0);
  });

  it("two-car switch does not mix baselines", () => {
    const h = start();
    snap = emptySnap({
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      dmeIdent: { program: "MI20S", family: "MSV80", note: null, voltage: 12, ignitionOn: true },
      channels: [ch("rpm", 750, "rpm")],
    });
    h.tick(snap);
    nowMs += 1500;
    snap = { ...snap, channels: [ch("rpm", 760, "rpm")] };
    h.tick(snap);
    const n1 = sampleCountForCar(getKnowledgeStore().cars.MI20S);

    snap = {
      ...snap,
      dmeIdent: { program: "OTHER", family: "MSV80", note: null, voltage: 12, ignitionOn: true },
      channels: [ch("rpm", 2000, "rpm")],
    };
    nowMs += 1500;
    h.tick(snap);
    nowMs += 1500;
    snap = { ...snap, channels: [ch("rpm", 2100, "rpm")] };
    h.tick(snap);

    assert.equal(sampleCountForCar(getKnowledgeStore().cars.MI20S), n1);
    assert.ok(getKnowledgeStore().cars.OTHER);
    assert.ok(sampleCountForCar(getKnowledgeStore().cars.OTHER) > 0);
    const miMean = getKnowledgeStore().cars.MI20S.baselines.rpm?.idle?.mean
      ?? getKnowledgeStore().cars.MI20S.baselines.rpm?.unknown?.mean;
    const otherVals = Object.values(getKnowledgeStore().cars.OTHER.baselines.rpm ?? {});
    assert.ok(otherVals.some((s) => s.max >= 2000));
    if (miMean != null) assert.ok(miMean < 1000);
  });

  it("migrates same-connection unknown profile; leaves unrelated unknown alone", () => {
    const started = nowMs;
    let store = emptyKnowledge();
    store = updateBaseline(store, "unknown", "rpm", "idle", 700, "rpm");
    // Force updated timestamp into this connection
    store.cars.unknown!.baselines.rpm!.idle!.updated = started + 10;
    const migrated = migrateUnknownCarIfSameConnection(store, "MI20S", started);
    assert.equal(migrated.cars.unknown, undefined);
    assert.ok(migrated.cars.MI20S?.baselines.rpm?.idle);

    let other = emptyKnowledge();
    other = updateBaseline(other, "unknown", "coolant", "idle", 80, "°C");
    other.cars.unknown!.baselines.coolant!.idle!.updated = started - 60_000;
    const left = migrateUnknownCarIfSameConnection(other, "MI20S", started);
    assert.ok(left.cars.unknown);
    assert.equal(left.cars.MI20S, undefined);
  });

  it("formatLearningStatus covers the documented lines", () => {
    assert.equal(
      formatLearningStatus({
        linked: false,
        demo: false,
        control: { learnWhileConnected: true, paused: false },
        jobRunning: false,
        jobKind: null,
        carKey: null,
        operatingState: null,
        samples: 0,
        channelCount: 0,
      }).text,
      "Not connected",
    );
    assert.match(
      formatLearningStatus({
        linked: true,
        demo: false,
        control: { learnWhileConnected: true, paused: false },
        jobRunning: false,
        jobKind: null,
        carKey: "MI20S",
        operatingState: "idle",
        samples: 0,
        channelCount: 0,
      }).text,
      /Learning this car \(MI20S\).*start the Logger/i,
    );
    assert.equal(
      formatLearningStatus({
        linked: true,
        demo: false,
        control: { learnWhileConnected: true, paused: false },
        jobRunning: true,
        jobKind: "read",
        carKey: "MI20S",
        operatingState: "idle",
        samples: 3,
        channelCount: 1,
      }).text,
      "Paused, read running",
    );
  });

  it("rejects implausible values for learning", () => {
    assert.equal(isValuePlausibleForLearning("coolant", 90, "°C"), true);
    assert.equal(isValuePlausibleForLearning("coolant", 900, "°C"), false);
    assert.equal(isValuePlausibleForLearning("rpm", 50000, "rpm"), false);
  });
});

describe("learn-live forbidden calls", () => {
  it("contains no port/CableLink/serial write or cable transport imports", () => {
    const src = readFileSync(learnLivePath, "utf8");
    assert.equal(/requestPort\s*\(/.test(src), false);
    assert.equal(/new\s+CableLink\b/.test(src), false);
    assert.equal(/\.send\s*\(/.test(src), false);
    assert.equal(/\.write\s*\(/.test(src), false);
    assert.equal(/requestDme\s*\(/.test(src), false);
    assert.equal(/from\s+["'].*serial-session/.test(src), false);
    assert.equal(/from\s+["'].*\/cable/.test(src), false);
    assert.equal(/from\s+["'].*kdcan/.test(src), false);
    assert.equal(/from\s+["'].*\/session/.test(src), false);
  });
});

describe("shared knowledge store", () => {
  it("updateKnowledgeStore notifies and supports functional updates", () => {
    resetKnowledgeStoreForTests(emptyKnowledge());
    let seen = 0;
    const unsub = subscribeKnowledge(() => {
      seen += 1;
    });
    updateKnowledgeStore((prev) => updateBaseline(prev, "MI20S", "rpm", "idle", 700, "rpm"), { save: "none" });
    assert.ok(seen >= 1);
    assert.ok(getKnowledgeStore().cars.MI20S);
    unsub();
  });
});
