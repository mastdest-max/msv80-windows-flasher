import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildReport, issueUrl, redactForIssue, redactSecrets } from "./report.ts";

describe("report", () => {
  it("builds title and body fields", () => {
    const report = buildReport({
      appVersion: "1.2.1",
      platform: "win32",
      dmeIdent: { program: "MI20S", family: "MSV80", note: "ok", voltage: 126, ignitionOn: true },
      connection: { linkPresent: true, lead: "COM3", can500: true, transport: "kdcan" },
      logExcerpt: "RX timeout",
      error: "RX timeout",
      flags: [{ channelId: "coolant", kind: "range", severity: "warn", message: "hot" }],
      userNote: "Cable fails after wake",
      knowledgeEntries: null,
    });
    assert.match(report.title, /MI20S/);
    assert.match(report.body, /1\.2\.1/);
    assert.match(report.body, /Cable fails after wake/);
    assert.match(report.body, /RX timeout/);
    assert.match(report.body, /coolant/);
  });

  it("includes fingerprint marker and filing metadata", () => {
    const report = buildReport({
      appVersion: "1.2.1",
      platform: "win32",
      userNote: "model note",
      fingerprint: "abcdef0123456789",
      initiatedBy: "assistant",
      category: "connection",
      severity: "high",
    });
    assert.match(report.body, /<!-- msv-fp:abcdef0123456789 -->/);
    assert.match(report.body, /Initiated by: assistant/);
    assert.match(report.body, /Category: connection/);
    assert.match(report.body, /Severity: high/);
  });

  it("redacts API keys, Windows user paths, VIN, and model-written secrets", () => {
    const text = redactSecrets(
      "key=xai-abcdefghijklmnopqrstuvwxyz012345 path=C:\\Users\\George\\AppData\\msv sk-abcdefghijklmnopqrstuvwxyz012345 VIN WBA3A5C50EF123456",
    );
    assert.doesNotMatch(text, /xai-[a-z]/);
    assert.doesNotMatch(text, /sk-[a-z]/);
    assert.match(text, /C:\\Users\\<user>\\/);
    assert.match(text, /WBA\*{10}3456/);

    const model = redactForIssue(
      "Assistant wrote: token=github_pat_abcdefghijklmnopqrst and VIN WBA3A5C50EF123456",
    );
    assert.doesNotMatch(model, /github_pat_/);
    assert.match(model, /WBA\*{10}3456/);
  });

  it("issue URL uses app-report label and stays under length cap", () => {
    const huge = "x".repeat(20000);
    const report = buildReport({
      appVersion: "1.2.1",
      platform: "win32",
      userNote: huge,
      logExcerpt: huge,
      connection: { linkPresent: false, lead: null, can500: true, transport: "none" },
    });
    const url = issueUrl(report);
    assert.ok(url.startsWith("https://github.com/mastdest-max/msv80-windows-flasher/issues/new?"));
    assert.match(url, /labels=app-report/);
    assert.ok(url.length <= 7500);
    assert.match(decodeURIComponent(url), /truncated/i);
  });
});
