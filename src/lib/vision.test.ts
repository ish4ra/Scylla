import { describe, expect, it } from "vitest";
import {
  buildMultimodalMessageContent,
  formatBytesCompact,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_MESSAGE,
  validateImageFile,
} from "./vision";

describe("Scylla multimodal vision helpers", () => {
  it("returns plain string content when no images are attached", () => {
    expect(buildMultimodalMessageContent("Hello world")).toBe("Hello world");
    expect(buildMultimodalMessageContent("Hello world", [])).toBe("Hello world");
  });

  it("builds OpenAI multimodal image_url payload when images are attached", () => {
    const payload = buildMultimodalMessageContent("Explain this architecture diagram", [
      {
        id: "img-1",
        name: "arch.png",
        mimeType: "image/png",
        dataUrl: "data:image/png;base64,iVBORw0KGgo=",
        sizeBytes: 2048,
      },
    ]);
    expect(Array.isArray(payload)).toBe(true);
    if (Array.isArray(payload)) {
      expect(payload).toHaveLength(2);
      expect(payload[0]).toEqual({
        type: "text",
        text: "Explain this architecture diagram",
      });
      expect(payload[1]).toEqual({
        type: "image_url",
        image_url: {
          url: "data:image/png;base64,iVBORw0KGgo=",
          detail: "auto",
        },
      });
    }
  });

  it("injects default vision prompt when user sends image without text", () => {
    const payload = buildMultimodalMessageContent("   ", [
      {
        id: "img-2",
        name: "shot.webp",
        mimeType: "image/webp",
        dataUrl: "data:image/webp;base64,UklGRg==",
        sizeBytes: 1024,
      },
    ]);
    expect(Array.isArray(payload)).toBe(true);
    if (Array.isArray(payload) && payload[0].type === "text") {
      expect(payload[0].text).toContain("attached image");
    }
  });

  it("validates allowed image MIME types, size limits, and count caps", () => {
    expect(
      validateImageFile({ name: "a.png", type: "image/png", size: 500_000 }, 0).ok
    ).toBe(true);
    expect(
      validateImageFile({ name: "doc.pdf", type: "application/pdf", size: 500 }, 0).ok
    ).toBe(false);
    expect(
      validateImageFile({ name: "huge.png", type: "image/png", size: MAX_IMAGE_BYTES + 1 }, 0).ok
    ).toBe(false);
    expect(
      validateImageFile({ name: "extra.png", type: "image/png", size: 100 }, MAX_IMAGES_PER_MESSAGE)
        .ok
    ).toBe(false);
  });

  it("formats byte sizes cleanly", () => {
    expect(formatBytesCompact(512)).toBe("512 B");
    expect(formatBytesCompact(2048)).toBe("2.0 KB");
    expect(formatBytesCompact(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});
