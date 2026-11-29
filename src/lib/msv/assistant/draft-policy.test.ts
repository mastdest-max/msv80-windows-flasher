import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  countDeclined,
  decideDraftAction,
  filePayloadFlags,
  getFingerprintState,
  mayAutoOpenReportUrl,
  nextFingerprintState,
  requiresUserConfirmed,
  type FingerprintDecision,
} from "./draft-policy.ts";

describe("decideDraftAction", () => {
  it("mode off → drop", () => {
    assert.equal(
      decideDraftAction({
        mode: "off",
        desktop: true,
        hasToken: true,
        state: "unknown",
        initiatedBy: "assistant",
      }),
      "drop",
    );
  });

  it("ask + unknown → show-draft", () => {
    assert.equal(
      decideDraftAction({
        mode: "ask",
        desktop: true,
        hasToken: true,
        state: "unknown",
        initiatedBy: "assistant",
      }),
      "show-draft",
    );
  });

  it("Discard then repeat → dropped (not submitted)", () => {
    const state = nextFingerprintState("pending", "discard");
    assert.equal(state, "declined");
    assert.equal(
      decideDraftAction({
        mode: "ask",
        desktop: true,
        hasToken: true,
        state,
        initiatedBy: "assistant",
      }),
      "drop",
    );
  });

  it("File then repeat → submit-comment-only with userConfirmed + commentOnly", () => {
    const state = nextFingerprintState("pending", "file");
    assert.equal(state, "approved");
    const action = decideDraftAction({
      mode: "ask",
      desktop: true,
      hasToken: true,
      state,
      initiatedBy: "assistant",
    });
    assert.equal(action, "submit-comment-only");
    assert.equal(requiresUserConfirmed(action), true);
    assert.deepEqual(filePayloadFlags(action), { userConfirmed: true, commentOnly: true });
  });

  it("auto + desktop+token → submit (no userConfirmed / commentOnly)", () => {
    const action = decideDraftAction({
      mode: "auto",
      desktop: true,
      hasToken: true,
      state: "unknown",
      initiatedBy: "assistant",
    });
    assert.equal(action, "submit");
    assert.equal(requiresUserConfirmed(action), false);
    assert.deepEqual(filePayloadFlags(action), {});
  });

  it("filePayloadFlags: explicit File is not commentOnly", () => {
    // Explicit File click bypasses filePayloadFlags and sends { userConfirmed:true } only.
    assert.deepEqual(filePayloadFlags("show-draft"), {});
    assert.deepEqual(filePayloadFlags("drop"), {});
  });

  it("auto without token / web → show-draft (never auto-open)", () => {
    assert.equal(
      decideDraftAction({
        mode: "auto",
        desktop: true,
        hasToken: false,
        state: "unknown",
        initiatedBy: "assistant",
      }),
      "show-draft",
    );
    assert.equal(
      decideDraftAction({
        mode: "auto",
        desktop: false,
        hasToken: false,
        state: "unknown",
        initiatedBy: "assistant",
      }),
      "show-draft",
    );
    assert.equal(
      mayAutoOpenReportUrl({ initiatedBy: "assistant", explicitUserClick: false }),
      false,
    );
  });

  it("pending → aggregate-into-pending-draft", () => {
    assert.equal(
      decideDraftAction({
        mode: "ask",
        desktop: true,
        hasToken: true,
        state: "pending",
        initiatedBy: "assistant",
      }),
      "aggregate-into-pending-draft",
    );
  });

  it("explicit user click may open report URL", () => {
    assert.equal(mayAutoOpenReportUrl({ initiatedBy: "assistant", explicitUserClick: true }), true);
    assert.equal(mayAutoOpenReportUrl({ initiatedBy: "user", explicitUserClick: true }), true);
  });

  it("fingerprint state helpers", () => {
    const map: Record<string, FingerprintDecision> = {};
    assert.equal(getFingerprintState(map, "abc"), "unknown");
    map.abc = nextFingerprintState("unknown", "show");
    assert.equal(map.abc, "pending");
    map.abc = nextFingerprintState(map.abc, "discard");
    assert.equal(map.abc, "declined");
    assert.equal(countDeclined(map), 1);
    map.abc = nextFingerprintState(map.abc, "undo-decline");
    assert.equal(map.abc, "unknown");
  });
});
