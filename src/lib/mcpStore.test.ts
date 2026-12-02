import { beforeEach, describe, expect, it } from "vitest";
import { buildWebMcpToolBundle, useMcpStore } from "./mcpStore";

describe("mcpStore", () => {
  beforeEach(() => {
    useMcpStore.setState({ servers: [] });
  });

  it("manages MCP server CRUD and filters tools by agent bindings", () => {
    const githubId = useMcpStore.getState().addServer({
      name: "GitHub",
      transport: "http",
      url: "https://mcp.example.com/github",
      enabled: true,
    });
    const pgId = useMcpStore.getState().addServer({
      name: "Postgres",
      transport: "http",
      url: "https://mcp.example.com/pg",
      enabled: true,
    });

    useMcpStore.getState().updateServer(githubId, {
      tools: [{ name: "list_prs", description: "List pull requests" }],
    });
    useMcpStore.getState().updateServer(pgId, {
      tools: [{ name: "query", description: "Run read SQL" }],
    });

    const allBundle = buildWebMcpToolBundle(useMcpStore.getState().servers);
    expect(allBundle.toolDefs).toHaveLength(2);
    expect(allBundle.hasMcpTool("mcp__github__list_prs")).toBe(true);
    expect(allBundle.hasMcpTool("mcp__postgres__query")).toBe(true);

    // Scope explicitly to Postgres server (as when bound to an Agent)
    const scopedBundle = buildWebMcpToolBundle(useMcpStore.getState().servers, [pgId]);
    expect(scopedBundle.toolDefs).toHaveLength(1);
    expect(scopedBundle.hasMcpTool("mcp__postgres__query")).toBe(true);
    expect(scopedBundle.hasMcpTool("mcp__github__list_prs")).toBe(false);
  });
});
