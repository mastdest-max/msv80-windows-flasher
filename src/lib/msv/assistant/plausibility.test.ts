import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyKnowledge, updateBaseline } from "./knowledge.ts";
import { checkPlausibility } from "./plausibility.ts";

describe("plausibility", () => {
  it("flags out-of-range values", () => {
    const flags = checkPlausibility({
      channels: [
        { id: "coolant", label: "Coolant", unit: "°C", value: 200, t: 1 },
        { id: "voltage", label: "Voltage", unit: "V", value: 5, t: 1 },
      ],
    });
    assert.ok(flags.some((f) => f.channelId === "coolant" && f.kind === "range"));
    assert.ok(flags.some((f) => f.channelId === "voltage" && f.kind === "range"));
  });

  it("flags likely unit/scaling mistakes", () => {
    const flags = checkPlausibility({
      channels: [
        { id: "coolant", value: 360, unit: "°C", t: 1 },
        { id: "voltage", value: 126, unit: "V", t: 1 },
        { id: "rpm", value: 12000, unit: "rpm", t: 1 },
      ],
    });
    assert.ok(flags.some((f) => f.channelId === "coolant" && f.kind === "scaling"));
    assert.ok(flags.some((f) => f.channelId === "voltage" && f.kind === "scaling"));
    assert.ok(flags.some((f) => f.channelId === "rpm" && f.kind === "scaling"));
  });

  it("flags frozen channels while engine running", () => {
    const history = Array.from({ length: 10 }, (_, i) => [
      { id: "rpm", value: 800, t: i * 1000 },
      { id: "coolant", value: 90, t: i * 1000 },
    ]);
    const flags = checkPlausibility({
      channels: [
        { id: "rpm", value: 800, t: 9000 },
        { id: "coolant", value: 90, t: 9000 },
      ],
      history,
    });
    assert.ok(flags.some((f) => f.kind === "frozen" && f.channelId === "coolant"));
  });

  it("flags baseline z-score deviations", () => {
    let knowledge = emptyKnowledge();
    for (const v of [90, 91, 89, 90, 92, 88, 90, 91, 89, 90]) {
      knowledge = updateBaseline(knowledge, "car1", "coolant", "idle", v, "°C");
    }
    const flags = checkPlausibility({
      channels: [
        { id: "coolant", label: "Coolant", value: 40, unit: "°C", t: 1 },
        { id: "rpm", value: 750, t: 1 },
      ],
      knowledge,
      carKey: "car1",
      state: "idle",
    });
    assert.ok(flags.some((f) => f.kind === "baseline" && f.channelId === "coolant"));
  });
});
