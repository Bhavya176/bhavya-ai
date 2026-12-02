import { describe, expect, it } from "vitest";
import {
  buildOpenAiMcpToolName,
  formatMcpCallResult,
  mcpToolToOpenAiDef,
  parseMcpRpcResponses,
} from "./mcpTypes";

describe("mcpTypes", () => {
  it("normalizes MCP tool names into <= 64 char OpenAI-safe identifiers", () => {
    const name = buildOpenAiMcpToolName("GitHub Docs!", "search.issues/list");
    expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(name).toBe("mcp__github_docs__search_issues_list");

    const veryLong = buildOpenAiMcpToolName(
      "enterprise-connector-name-that-is-super-long",
      "execute_very_long_remote_procedure_call_operation_with_extra_suffix",
    );
    expect(veryLong.length).toBeLessThanOrEqual(64);
    expect(veryLong).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });

  it("converts MCP tool schemas into OpenAI function definitions and formats call output", () => {
    const { def, openAiName } = mcpToolToOpenAiDef(
      { id: "s1", name: "Postgres" },
      {
        name: "query",
        description: "Run read-only SQL query",
        inputSchema: {
          type: "object",
          properties: { sql: { type: "string" } },
          required: ["sql"],
        },
      },
    );
    expect(def.function.name).toBe(openAiName);
    expect(def.function.description).toContain("[MCP: Postgres]");
    expect(def.function.parameters.required).toEqual(["sql"]);

    const formatted = formatMcpCallResult({
      content: [{ type: "text", text: "rows: 12" }],
      isError: false,
    });
    expect(formatted).toEqual({ ok: true, output: "rows: 12" });

    const errored = formatMcpCallResult({
      content: [{ type: "text", text: "permission denied" }],
      isError: true,
    });
    expect(errored).toEqual({ ok: false, output: "permission denied" });
  });

  it("parses both plain JSON-RPC and SSE Streamable HTTP responses", () => {
    const plain = parseMcpRpcResponses(
      JSON.stringify({ jsonrpc: "2.0", id: 2, result: { tools: [] } }),
      2,
    );
    expect(plain).toHaveLength(1);
    expect(plain[0]?.id).toBe(2);

    const sse = parseMcpRpcResponses(
      'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n\n',
      1,
    );
    expect(sse).toHaveLength(1);
    expect(sse[0]?.result).toEqual({ ok: true });
  });
});
