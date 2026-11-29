import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ASSISTANT_TOOLS, FILE_GITHUB_ISSUE_TOOL, extractToolCalls, validateToolCall } from "./tools.ts";
import { SYSTEM_PROMPT } from "./prompt.ts";

describe("tool-call validator", () => {
  it("exposes exactly one tool: file_github_issue", () => {
    assert.equal(ASSISTANT_TOOLS.length, 1);
    assert.equal(ASSISTANT_TOOLS[0].function.name, FILE_GITHUB_ISSUE_TOOL);
    assert.equal(ASSISTANT_TOOLS[0].function.parameters.additionalProperties, false);
  });

  it("accepts valid file_github_issue args and rejects bad ones", () => {
    const ok = validateToolCall({
      name: FILE_GITHUB_ISSUE_TOOL,
      arguments: {
        title: "Repeated connect failure",
        summary: "Three failures in ten minutes on K+DCAN.",
        severity: "high",
        category: "connection",
      },
    });
    assert.equal(ok.ok, true);

    assert.equal(validateToolCall({ name: "send_dme_bytes", arguments: {} }).ok, false);
    assert.equal(
      validateToolCall({
        name: FILE_GITHUB_ISSUE_TOOL,
        arguments: { title: "x", summary: "y", severity: "nope", category: "connection" },
      }).ok,
      false,
    );
    assert.equal(
      validateToolCall({
        name: FILE_GITHUB_ISSUE_TOOL,
        arguments: {
          title: "compute the security access key",
          summary: "please derive the key",
          severity: "low",
          category: "other",
        },
      }).ok,
      false,
    );
    assert.equal(
      validateToolCall({
        name: FILE_GITHUB_ISSUE_TOOL,
        arguments: {
          title: "Flash of DME fails at block 3",
          summary: "Transfer stalls.",
          severity: "high",
          category: "flash",
        },
      }).ok,
      true,
    );
  });

  it("extractToolCalls reads OpenAI-style tool_calls", () => {
    const calls = extractToolCalls({
      content: null,
      tool_calls: [
        {
          id: "1",
          function: {
            name: FILE_GITHUB_ISSUE_TOOL,
            arguments: JSON.stringify({
              title: "Frozen coolant",
              summary: "stuck for 40s",
              severity: "medium",
              category: "data-point",
            }),
          },
        },
      ],
    });
    assert.equal(calls.length, 1);
    assert.equal(validateToolCall(calls[0]).ok, true);
  });

  it("system prompt documents the single tool and hard limits", () => {
    assert.match(SYSTEM_PROMPT, /file_github_issue/);
    assert.match(SYSTEM_PROMPT, /only drafts a developer report/i);
    assert.match(SYSTEM_PROMPT, /seed-key/i);
    assert.match(SYSTEM_PROMPT, /RSA delete/i);
  });
});
