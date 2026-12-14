import { describe, expect, it } from "vitest";
import {
  aspectToDimensions,
  buildCombinedToolSchemas,
  isReadOnlyWorkspaceTool,
  parseToolArguments,
} from "./agentLoop";

describe("Scylla agent loop helpers", () => {
  it("classifies read-only workspace tools separately from approval-gated tools", () => {
    expect(isReadOnlyWorkspaceTool("list_files")).toBe(true);
    expect(isReadOnlyWorkspaceTool("read_file")).toBe(true);
    expect(isReadOnlyWorkspaceTool("search_files")).toBe(true);
    expect(isReadOnlyWorkspaceTool("write_file")).toBe(false);
    expect(isReadOnlyWorkspaceTool("run_shell")).toBe(false);
    expect(isReadOnlyWorkspaceTool("mcp__github__create_issue")).toBe(false);
  });

  it("merges built-in workspace tools with discovered MCP server tools", () => {
    const combined = buildCombinedToolSchemas([
      {
        server_id: "sqlite",
        server_name: "SQLite Local",
        name: "query",
        qualified_name: "mcp__sqlite__query",
        description: "Run read-only SQL query",
        input_schema: { type: "object", properties: { sql: { type: "string" } } },
      },
    ]);
    expect(combined.length).toBe(6);
    const last = combined[combined.length - 1] as { function: { name: string } };
    expect(last.function.name).toBe("mcp__sqlite__query");
  });

  it("parses JSON tool arguments safely with fallback", () => {
    expect(parseToolArguments('{"path":"src/App.tsx"}')).toEqual({ path: "src/App.tsx" });
    expect(parseToolArguments("not-json")).toEqual({ raw: "not-json" });
    expect(parseToolArguments("")).toEqual({});
  });

  it("maps aspect ratios to valid diffusion dimensions", () => {
    expect(aspectToDimensions("16:9")).toEqual({ width: 1024, height: 576 });
    expect(aspectToDimensions("9:16")).toEqual({ width: 576, height: 1024 });
    expect(aspectToDimensions("1:1")).toEqual({ width: 1024, height: 1024 });
  });
});
