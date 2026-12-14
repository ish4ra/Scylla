import type { McpToolInfo } from "../types/scylla";

export const BUILTIN_AGENT_TOOLS: Array<Record<string, unknown>> = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List files and directories inside the active local workspace.",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read the UTF-8 contents of a file inside the active workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path inside the workspace." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_files",
      description: "Search for a text substring across workspace source files.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Case-insensitive substring to search for." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Create or overwrite a file in the active workspace. Always pauses for user approval with a diff preview.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path inside the workspace." },
          content: { type: "string", description: "Complete updated file content." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_shell",
      description:
        "Execute a shell command inside the workspace directory. Always pauses for user approval.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to run." },
        },
        required: ["command"],
      },
    },
  },
];

export function buildCombinedToolSchemas(mcpTools: McpToolInfo[]): Array<Record<string, unknown>> {
  const mcpSchemas = mcpTools.map((t) => ({
    type: "function",
    function: {
      name: t.qualified_name,
      description: `[MCP: ${t.server_name}] ${t.description}`,
      parameters:
        t.input_schema && typeof t.input_schema === "object"
          ? t.input_schema
          : { type: "object", properties: {} },
    },
  }));
  return [...BUILTIN_AGENT_TOOLS, ...mcpSchemas];
}

export function isReadOnlyWorkspaceTool(toolName: string): boolean {
  return toolName === "list_files" || toolName === "read_file" || toolName === "search_files";
}

export function parseToolArguments(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { raw: trimmed };
  }
}

export function aspectToDimensions(aspect: string): { width: number; height: number } {
  switch (aspect) {
    case "16:9":
      return { width: 1024, height: 576 };
    case "9:16":
      return { width: 576, height: 1024 };
    case "4:3":
      return { width: 1024, height: 768 };
    default:
      return { width: 1024, height: 1024 };
  }
}
