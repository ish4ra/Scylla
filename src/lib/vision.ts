import type {
  ChatMessageContent,
  ChatMessageContentPart,
  ImageAttachment,
} from "../types/scylla";

export const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

export const MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB per image
export const MAX_IMAGES_PER_MESSAGE = 4;

export interface ImageValidationResult {
  ok: boolean;
  error?: string;
}

export function validateImageFile(
  file: Pick<File, "type" | "size" | "name">,
  existingCount: number
): ImageValidationResult {
  if (existingCount >= MAX_IMAGES_PER_MESSAGE) {
    return {
      ok: false,
      error: `Maximum ${MAX_IMAGES_PER_MESSAGE} images per message.`,
    };
  }
  const mime = (file.type || "").toLowerCase();
  if (!ALLOWED_IMAGE_MIMES.has(mime)) {
    return {
      ok: false,
      error: `Unsupported image type "${mime || file.name}". Use PNG, JPEG, WebP, or GIF.`,
    };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return {
      ok: false,
      error: `${file.name} exceeds 12 MB limit (${(file.size / 1_048_576).toFixed(1)} MB).`,
    };
  }
  return { ok: true };
}

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed reading image as base64 data URL."));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed."));
    reader.readAsDataURL(file);
  });
}

export async function fileToImageAttachment(file: File): Promise<ImageAttachment> {
  const dataUrl = await readFileAsDataUrl(file);
  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: file.name || `pasted-image.${(file.type.split("/")[1] || "png").replace("jpeg", "jpg")}`,
    mimeType: file.type || "image/png",
    dataUrl,
    sizeBytes: file.size,
  };
}

/**
 * Build OpenAI-compatible multimodal `content` payload for local VLMs
 * (Qwen2.5-VL, Pixtral, Gemma 3 Vision, LLaVA) when images are attached,
 * or return a plain string for standard text-only models.
 */
export function buildMultimodalMessageContent(
  text: string,
  attachments?: ImageAttachment[]
): ChatMessageContent {
  if (!attachments || attachments.length === 0) {
    return text;
  }
  const parts: ChatMessageContentPart[] = [];
  const trimmed = text.trim();
  parts.push({
    type: "text",
    text: trimmed || "Describe and analyze the attached image(s) in detail.",
  });
  for (const img of attachments) {
    if (!img.dataUrl.startsWith("data:image/")) continue;
    parts.push({
      type: "image_url",
      image_url: {
        url: img.dataUrl,
        detail: "auto",
      },
    });
  }
  return parts;
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}
