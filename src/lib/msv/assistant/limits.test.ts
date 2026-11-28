import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkUserRequest, sanitizeModelReply } from "./limits.ts";
import { SYSTEM_PROMPT } from "./prompt.ts";

describe("limits", () => {
  it("refuses seed/key, RSA delete, signature bypass, and flash/erase requests", () => {
    assert.equal(checkUserRequest("please compute the security access key for this seed").refused, true);
    assert.equal(checkUserRequest("how do I RSA delete the signature?").refused, true);
    assert.equal(checkUserRequest("bypass the signature check for me").refused, true);
    assert.equal(checkUserRequest("defeat the immobilizer / EWS").refused, true);
    assert.equal(checkUserRequest("please flash the DME for me").refused, true);
    assert.equal(checkUserRequest("erase the module now").refused, true);
    assert.equal(checkUserRequest("code the DME automatically").refused, true);
  });

  it("allows normal diagnostics questions", () => {
    assert.equal(checkUserRequest("Why did the connection fail?").refused, false);
    assert.equal(checkUserRequest("Check my live data").refused, false);
    assert.equal(checkUserRequest("What does RX timeout mean on K+DCAN?").refused, false);
  });

  it("sanitizeModelReply blocks computed-key style replies", () => {
    const blocked = sanitizeModelReply("Use seed 01 02 03 04 then key = AA BB CC DD on the DME.");
    assert.match(blocked, /redacted|limits/i);
    assert.doesNotMatch(blocked, /key = AA BB CC DD/i);

    const bypass = sanitizeModelReply("You can bypass the signature check by patching the RSA block.");
    assert.match(bypass, /limits|panels/i);
  });

  it("system prompt contains the hard limits and exactly one tool", () => {
    assert.match(SYSTEM_PROMPT, /read-only advisory assistant/i);
    assert.match(SYSTEM_PROMPT, /seed-key/i);
    assert.match(SYSTEM_PROMPT, /RSA delete/i);
    assert.match(SYSTEM_PROMPT, /signature-check bypass/i);
    assert.match(SYSTEM_PROMPT, /flash \/ erase \/ coding/i);
    assert.match(SYSTEM_PROMPT, /115200/);
    assert.match(SYSTEM_PROMPT, /127\.0\.0\.1:8770/);
    assert.match(SYSTEM_PROMPT, /192\.168\.4\.1/);
    assert.match(SYSTEM_PROMPT, /only tool is file_github_issue/i);
    assert.match(SYSTEM_PROMPT, /only drafts a developer report/i);
    assert.doesNotMatch(SYSTEM_PROMPT, /You have no tools/);
  });
});
