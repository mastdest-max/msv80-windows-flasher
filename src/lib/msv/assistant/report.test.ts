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
    assert.match(text, /\*{14}456/);

    const model = redactForIssue(
      "Assistant wrote: token=github_pat_abcdefghijklmnopqrst and VIN WBA3A5C50EF123456",
    );
    assert.doesNotMatch(model, /github_pat_/);
    assert.match(model, /\*{14}456/);
  });

  it("UNC redacts only the username segment; split VINs across [source]/RX lines", () => {
    const unc = redactSecrets(String.raw`log \\PC\share\George\file.txt end`);
    assert.match(unc, /\\\\PC\\share\\<user>\\file\.txt/);
    assert.doesNotMatch(unc, /George/);
    // Bare 3rd segment filename (no further path) is not treated as a username
    const bare = redactSecrets(String.raw`\\host\share\readme.txt`);
    assert.match(bare, /readme\.txt/);
    // Bare UNC \\srv\share\user (no trailing path) masks username
    const bareUser = redactSecrets(String.raw`path \\srv\share\user end`);
    assert.match(bareUser, /\\\\srv\\share\\<user>/);
    assert.doesNotMatch(bareUser, /\\\\srv\\share\\user(?:\s|$)/);

    const split = redactSecrets("[kdcan] RX WBAPN135\n[xhp] TX 06PT12345");
    assert.match(split, /\*{14}345/);
    assert.doesNotMatch(split, /WBAPN/);

    const three = redactSecrets("WBAPN1\nRX 3506P\nTX T12345");
    assert.match(three, /\*{14}345/);
  });

  it("redacts VIN hex split across consecutive [source] RX/TX frames", () => {
    // WBAPN13506PT12345 as hex across two kdcan RX frames
    const before = [
      "[kdcan] RX 57 42 41 50 4E 31 33 35",
      "[kdcan] RX 30 36 50 54 31 32 33 34 35",
      "[kdcan] RX 82 F1 F1 FE 12 34 56",
    ].join("\n");
    const after = redactSecrets(before);
    assert.match(after, /\*{14}345/);
    assert.doesNotMatch(after, /57 42 41 50 4E/);
    assert.doesNotMatch(after, /WBAPN/);
    // Ordinary short ident frame kept
    assert.match(after, /82 F1 F1 FE 12 34 56/);
  });

  it("masks ≥17 printable ASCII hex runs (VIN/serial) but keeps short framed hex", () => {
    // WBA3A5C50EF123456 as spaced hex
    const vin = "WBA3A5C50EF123456";
    const vinHex = [...vin].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join(" ");
    const masked = redactSecrets(`ID ${vinHex}`);
    assert.doesNotMatch(masked, /57 42 41/);
    assert.match(masked, /\*{14}456/);

    const serialHex = [..."PARTNUMBER1234567"].map((c) => c.charCodeAt(0).toString(16)).join(" ");
    const serialMasked = redactSecrets(`SN ${serialHex}`);
    assert.match(serialMasked, /redacted-ascii-hex|PART|SN/);
    assert.ok(!serialMasked.includes("50 41 52 54") || serialMasked.includes("redacted"));

    const short = redactSecrets("RX 82 F1 F1 FE 12 34 56");
    assert.match(short, /RX 82 F1 F1 FE 12 34 56/);
  });

  it("issue URL uses app-report label and stays under length cap", () => {
    // Use spaced text so long-b64 redaction does not collapse the body.
    const huge = Array.from({ length: 4000 }, (_, i) => `line ${i} diagnostic detail`).join("\n");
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
