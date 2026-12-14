import { describe, expect, it } from "vitest";
import { composeTurnSystemPrompt, formatRagSystemContext, ragHitsToCitations } from "./rag";
import type { PersonaPreset, RagSearchHit } from "../types/scylla";

const SAMPLE_HIT: RagSearchHit = {
  chunkId: "rag-ws-1:0",
  sourceId: "rag-ws-1",
  sourceName: "Workspace · scylla",
  filePath: "src-tauri/crates/scylla-core/src/updater.rs",
  startLine: 185,
  endLine: 210,
  content: "pub fn should_install_version(current: &str, candidate: &str, channel: UpdateChannel) -> bool",
  score: 0.87,
  vectorScore: 0.81,
  lexicalScore: 0.98,
};

const SAMPLE_PERSONA: PersonaPreset = {
  id: "persona-principal-architect",
  name: "Principal Systems Architect",
  description: "Strict Rust & TS architecture",
  systemPrompt: "You are a principal Rust & TypeScript systems architect.",
  temperature: 0.3,
  pinned: true,
  isBuiltin: true,
  createdAt: 1000,
  updatedAt: 1000,
};

describe("RAG & Persona prompt composition", () => {
  it("formats retrieved RAG chunks with file paths and line citations", () => {
    const block = formatRagSystemContext([SAMPLE_HIT]);
    expect(block).toContain("<local_knowledge_context>");
    expect(block).toContain("updater.rs:185-210");
    expect(block).toContain("should_install_version");
    expect(formatRagSystemContext([])).toBe("");
  });

  it("composes persona system prompt with workspace guidance and RAG context", () => {
    const prompt = composeTurnSystemPrompt({
      persona: SAMPLE_PERSONA,
      uncensoredMode: true,
      allowTools: true,
      workspacePath: "/home/dev/scylla",
      ragHits: [SAMPLE_HIT],
    });
    expect(prompt).toContain("principal Rust & TypeScript systems architect");
    expect(prompt).toContain("Active local workspace: /home/dev/scylla");
    expect(prompt).toContain("<local_knowledge_context>");
  });

  it("extracts compact citations for message badges", () => {
    const citations = ragHitsToCitations([SAMPLE_HIT]);
    expect(citations).toHaveLength(1);
    expect(citations[0]).toEqual({
      filePath: "src-tauri/crates/scylla-core/src/updater.rs",
      startLine: 185,
      endLine: 210,
      score: 0.87,
      sourceName: "Workspace · scylla",
    });
  });
});
