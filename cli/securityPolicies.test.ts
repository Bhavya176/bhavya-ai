import { describe, expect, it } from "vitest";
import { isAllowedGatewayOrigin } from "./gateway";
import { handleMcpServerRequest, type McpServerContext } from "./mcpServer";

describe("local server security policies", () => {
  it("gateway rejects other websites", () => {
    expect(isAllowedGatewayOrigin(undefined)).toBe(true);
    expect(isAllowedGatewayOrigin("http://localhost:3000")).toBe(true);
    expect(isAllowedGatewayOrigin("https://evil.example.com")).toBe(false);
  });

  it("run_command over MCP is blocked without --allow-exec", async () => {
    const ctx = {
      cwd: process.cwd(),
      config: {} as never,
      keyPools: {
        gemini: [],
        openrouter: [],
        groq: [],
        nvidia: [],
        orcarouter: [],
        mistral: [],
      },
    } as McpServerContext;
    const res = (await handleMcpServerRequest(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "run_command", arguments: { command: "echo hi" } },
      },
      ctx,
    )) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).toContain("--allow-exec");
  });
});
