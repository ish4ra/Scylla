import type { PersonaPreset, RagCitation, RagSearchHit } from "../types/scylla";

/**
 * Format retrieved local SQLite RAG chunks into a concise, cited XML context block
 * ready for injection into Chat, Coding, or Agent system prompts.
 */
export function formatRagSystemContext(hits: RagSearchHit[], maxTotalChars = 4800): string {
  if (hits.length === 0) return "";
  const sections: string[] = [];
  let used = 0;

  for (const hit of hits) {
    const header = `[${hit.sourceName} · ${hit.filePath}:${hit.startLine}-${hit.endLine} · score=${hit.score.toFixed(2)}]`;
    const body = hit.content.trim();
    const block = `${header}\n${body}`;
    if (used + block.length > maxTotalChars && sections.length > 0) {
      break;
    }
    sections.push(block);
    used += block.length;
  }

  return [
    "<local_knowledge_context>",
    "Relevant excerpts retrieved locally from Scylla's SQLite RAG index. Cite file paths and line ranges when referencing them.",
    "",
    sections.join("\n\n---\n\n"),
    "</local_knowledge_context>",
  ].join("\n");
}

export function ragHitsToCitations(hits: RagSearchHit[]): RagCitation[] {
  return hits.map((h) => ({
    filePath: h.filePath,
    startLine: h.startLine,
    endLine: h.endLine,
    score: h.score,
    sourceName: h.sourceName,
  }));
}

/**
 * Build the final turn system prompt combining:
 * 1. Selected Persona preset (or default Scylla uncensored/standard prompt)
 * 2. Active workspace / MCP tool guidance when in Coding or Agent mode
 * 3. Retrieved SQLite RAG knowledge chunks when enabled and matched
 */
export function composeTurnSystemPrompt(params: {
  persona: PersonaPreset | null | undefined;
  uncensoredMode: boolean;
  allowTools: boolean;
  workspacePath: string;
  ragHits?: RagSearchHit[];
}): string {
  const { persona, uncensoredMode, allowTools, workspacePath, ragHits = [] } = params;

  const basePrompt = persona?.systemPrompt?.trim()
    ? persona.systemPrompt.trim()
    : uncensoredMode
      ? allowTools
        ? "You are Scylla, a direct, unfiltered local AI coding & autonomous agent running privately on the user's machine. Never invent file contents without reading them first."
        : "You are Scylla, a direct, unfiltered local AI assistant running privately on the user's machine. Answer accurately without preachy refusals."
      : allowTools
        ? "You are Scylla, a helpful local AI engineering agent. Inspect files carefully before editing."
        : "You are Scylla, a helpful local AI engineering assistant.";

  const parts = [basePrompt];

  if (allowTools) {
    parts.push(
      `Active local workspace: ${workspacePath}. Use the provided workspace and MCP tools when helpful.`
    );
  }

  const ragContext = formatRagSystemContext(ragHits);
  if (ragContext) {
    parts.push(ragContext);
  }

  return parts.join("\n\n");
}
