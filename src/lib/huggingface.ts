import type { CatalogModel, ModelCategory } from "../types/scylla";

interface HfApiModel {
  id: string;
  likes?: number;
  downloads?: number;
  pipeline_tag?: string;
  tags?: string[];
  siblings?: Array<{ rfilename: string; size?: number }>;
}

const UNCENSORED_KEYWORDS = [
  "abliterated",
  "uncensored",
  "heretic",
  "lorablated",
  "dolphin",
  "hermes",
  "unfiltered",
  "no-refusal",
  "obliterated",
];

const CODING_KEYWORDS = ["coder", "code", "starcoder", "deepseek-coder", "devstral", "codestral"];
const AGENTIC_KEYWORDS = ["hermes", "qwen3", "qwen2.5", "llama-3", "mistral", "tool", "agent", "function"];
const IMAGE_KEYWORDS = ["flux", "sdxl", "stable-diffusion", "diffusion", "z-image", "juggernaut", "qwen-image"];
const VIDEO_KEYWORDS = ["wan2", "wan-2", "hunyuanvideo", "ltx-video", "animatediff", "framepack", "text-to-video", "image-to-video"];
const VISION_KEYWORDS = ["vision", "-vl", "llava", "pixtral", "multimodal"];

export function detectUncensored(id: string, tags: string[] = []): boolean {
  const hay = `${id} ${tags.join(" ")}`.toLowerCase();
  return UNCENSORED_KEYWORDS.some((kw) => hay.includes(kw));
}

export function detectCategory(id: string, pipelineTag?: string, tags: string[] = []): ModelCategory {
  const hay = `${id} ${pipelineTag ?? ""} ${tags.join(" ")}`.toLowerCase();
  if (pipelineTag === "text-to-video" || pipelineTag === "image-to-video" || VIDEO_KEYWORDS.some((k) => hay.includes(k))) {
    return "video";
  }
  if (pipelineTag === "text-to-image" || IMAGE_KEYWORDS.some((k) => hay.includes(k))) {
    return "image";
  }
  if (pipelineTag === "text-to-audio" || pipelineTag === "text-to-speech") {
    return "audio";
  }
  if (pipelineTag === "image-text-to-text" || VISION_KEYWORDS.some((k) => hay.includes(k))) {
    return "vision";
  }
  if (CODING_KEYWORDS.some((k) => hay.includes(k))) {
    return "coding";
  }
  if (AGENTIC_KEYWORDS.some((k) => hay.includes(k))) {
    return "agentic";
  }
  return "chat";
}

export function extractParamsB(id: string): number | undefined {
  const m = id.match(/(\d+(?:\.\d+)?)\s*[bB](?:\b|[-_])/);
  if (!m) return undefined;
  const parsed = Number.parseFloat(m[1]);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Live search HuggingFace Hub for any open-source GGUF / MLX / Diffusion model
 * and auto-convert into Scylla CatalogModel entries ready for hardware scoring.
 */
export async function searchHuggingFaceModels(
  query: string,
  options: { uncensoredOnly?: boolean; category?: ModelCategory | "all"; limit?: number } = {}
): Promise<CatalogModel[]> {
  const limit = options.limit ?? 16;
  const trimmed = query.trim();

  // Build smart HuggingFace query so users get downloadable local weights directly
  const parts: string[] = [];
  if (trimmed) parts.push(trimmed);
  if (options.uncensoredOnly && !trimmed.toLowerCase().includes("abliterated") && !trimmed.toLowerCase().includes("uncensored")) {
    parts.push("abliterated");
  }
  if (options.category === "coding" && !trimmed.toLowerCase().includes("coder")) {
    parts.push("coder");
  } else if (options.category === "image" && !trimmed) {
    parts.push("flux gguf");
  } else if (options.category === "video" && !trimmed) {
    parts.push("wan video");
  } else if (!trimmed.toLowerCase().includes("gguf") && options.category !== "image" && options.category !== "video") {
    parts.push("gguf");
  }

  const searchParam = encodeURIComponent(parts.join(" ").trim() || "gguf");
  const url = `https://huggingface.co/api/models?search=${searchParam}&sort=downloads&direction=-1&limit=${limit}&full=true`;

  const resp = await fetch(url, {
    headers: { Accept: "application/json" },
  });
  if (!resp.ok) {
    throw new Error(`HuggingFace API HTTP ${resp.status}`);
  }
  const items = (await resp.json()) as HfApiModel[];

  const mapped: CatalogModel[] = [];
  for (const item of items) {
    const siblings = item.siblings ?? [];
    const ggufFiles = siblings.filter((s) => s.rfilename.toLowerCase().endsWith(".gguf"));
    const safeFiles = siblings.filter((s) => s.rfilename.toLowerCase().endsWith(".safetensors"));

    // Pick best default quantization file (prefer Q4_K_M -> Q4_K_S -> Q5_K_M -> first GGUF)
    const chosenFile =
      ggufFiles.find((f) => /q4_k_m/i.test(f.rfilename)) ??
      ggufFiles.find((f) => /q4_k_s/i.test(f.rfilename)) ??
      ggufFiles.find((f) => /q5_k_m/i.test(f.rfilename)) ??
      ggufFiles[0] ??
      safeFiles[0];

    const paramsB = extractParamsB(item.id);
    const inferredSizeGb = chosenFile?.size
      ? Math.round((chosenFile.size / 1_073_741_824) * 100) / 100
      : paramsB
        ? Math.round(paramsB * 0.62 * 100) / 100
        : 4.8;

    const category = detectCategory(item.id, item.pipeline_tag, item.tags);
    const uncensored = detectUncensored(item.id, item.tags);
    const [provider, repoName] = item.id.includes("/") ? item.id.split("/") : ["HuggingFace", item.id];
    const filename = chosenFile?.rfilename ?? `${repoName}.gguf`;
    const quantMatch = filename.match(/(Q\d_[A-Z0-9_]+|FP8|FP16|BF16|4bit|8bit)/i);

    mapped.push({
      id: `hf:${item.id}`,
      name: repoName.replace(/-GGUF$/i, "").replace(/_/g, " "),
      provider,
      hfRepo: item.id,
      filename,
      downloadUrl: `https://huggingface.co/${item.id}/resolve/main/${encodeURIComponent(filename)}`,
      category,
      uncensored,
      abliteratedMethod: uncensored ? "Community Uncensored / Abliterated" : undefined,
      sizeGb: Math.max(inferredSizeGb, 0.5),
      paramsB,
      quant: quantMatch ? quantMatch[1].toUpperCase() : ggufFiles.length > 0 ? "GGUF Q4_K_M" : "Safetensors",
      contextLength: 16384,
      supportsTools: category === "agentic" || category === "coding",
      supportsThinking: /r1|think|qwen3/i.test(item.id),
      description: `Live HuggingFace FOSS model (${item.downloads?.toLocaleString() ?? "0"} downloads, ${item.likes ?? 0} likes). Auto-scored for your device specs.`,
      tags: (item.tags ?? []).slice(0, 5),
      source: "huggingface",
      downloads: item.downloads,
      likes: item.likes,
    });
  }

  return mapped;
}
