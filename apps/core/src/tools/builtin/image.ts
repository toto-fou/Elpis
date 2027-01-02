// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/image.ts — the turn's `generate_image` and `edit_image` tools: the model creates square images or modifies an existing one in its own format, bounded per turn, stored in the conversation. */
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import { normalizeUpload } from "@elpis/images";
import { parseToolArguments } from "@elpis/mcp-tools";

import type { SurEvenement } from "../../loop/evenements";
import { journal } from "../../journal";
import { ImageError } from "../../images/base";
import { effectiveMaxN, getImageConfig, imageReady, sizeForSource } from "../../images/config";
import { readEngineLimits } from "../../images/engine-reply-schema";
import type { RefImage } from "../../images/magasin";
import { attachedImages, IMAGE_ARGUMENT, namedImage } from "../../images/source";
import { buildRequest, capabilities, generateAndStore, ProgressTracker } from "../../images/service";
import type { OutilIntegre } from "../catalogue";
import { editImageArgumentsSchema, generateImageArgumentsSchema } from "./image-arguments-schema";
import { checkBuiltinArguments } from "./published-arguments";

const log = journal("image");

const GENERATE = "generate_image";
const EDIT = "edit_image";

const definition = (name: string, description: string, properties: Dict): Dict => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required: ["prompt"] } },
});

export function imageToolDefinition(maxN: number): Dict {
  return definition(
    GENERATE,
    "Create images from a description. They appear under your message by themselves: no link, no " +
      "description of them. Always square; the user makes other formats in the Studio page.",
    {
      prompt: {
        type: "string",
        description:
          "In English: subject, setting, style, lighting, composition. Text to render verbatim in double quotes.",
      },
      n: { type: "integer", minimum: 1, maximum: maxN, description: "Number of images (default 1)." },
    },
  );
}

export const EDIT_DEFINITION = definition(
  EDIT,
  "Modify an existing image, whatever made it: the engine works from the image itself. The result " +
    "appears under your message, in the same format.",
  {
    prompt: { type: "string", description: "In English: the change, then what must stay as it is." },
    image: { type: "string", description: IMAGE_ARGUMENT },
  },
);

checkBuiltinArguments(imageToolDefinition(1), generateImageArgumentsSchema);
checkBuiltinArguments(EDIT_DEFINITION, editImageArgumentsSchema);

interface ImageToolOptions {
  readonly base: Base;
  readonly userId: number;
  readonly chatId: string;
  readonly onEvent: SurEvenement;
  readonly signal?: AbortSignal;
  readonly sink: Dict;
  /** Messages sent to the model: the images the user attached to them. */
  readonly messages: readonly Dict[];
}

/** What a call asks of the engine: `image`, the one to modify, or `null` for a new one. */
interface ImageCall {
  readonly prompt: string;
  readonly n: number;
  readonly image: string | null;
}

/** Refusal the model reads, with the structured code the tool call metrics classify. */
const refusal = (error: string, code: string): string => JSON.stringify({ ok: false, error, code });

/** `generate_image` and `edit_image` built for a turn, none when the engine is not ready; calls and new images are counted BEFORE the wait (parallel calls included). */
export function buildImageBuiltinTools(o: ImageToolOptions): Record<string, OutilIntegre> {
  const cfg = getImageConfig();
  if (!imageReady(cfg)) return {};
  const used = { calls: 0, images: 0 };
  const attached = attachedImages(o.messages);
  const emit = async (ev: Dict): Promise<void> => void (await o.onEvent?.(ev));

  const sourceOf = async (name: string) => {
    const { bytes, stored } = await namedImage({ ...o, attached }, name);
    if (stored !== null) return { bytes, ...stored };
    const { data, width, height } = await normalizeUpload(bytes);
    return { bytes: data, width, height, requests: [] };
  };

  const run = async (call: ImageCall): Promise<string> => {
    const prompt = call.prompt.trim();
    const live = getImageConfig();
    if (!imageReady(live)) return refusal("Image engine disabled.", "image_engine_unavailable");
    used.calls += 1;
    if (used.calls > live.tool_max_calls)
      return refusal(
        `Limit reached: at most ${live.tool_max_calls} image calls per turn. Show the user what you have.`,
        "image_call_limit",
      );
    const left = effectiveMaxN(live) - used.images;
    if (call.image === null && left <= 0)
      return refusal(
        `Limit reached: at most ${effectiveMaxN(live)} new images per turn. Show the user what you have.`,
        "image_count_limit",
      );
    const n = Math.max(1, Math.min(call.n, left));
    if (call.image === null) used.images += n;
    const t0 = performance.now();
    let refs: RefImage[];
    let meta: Dict;
    try {
      const source = call.image === null ? null : await sourceOf(call.image);
      const caps = await capabilities(live, o.signal);
      const { width, height } = source ?? { width: live.default_side, height: live.default_side };
      const size = sizeForSource(live, readEngineLimits(caps), width, height).join("x");
      const req = await buildRequest(live, prompt, { size, n }, caps, source?.bytes ?? null);
      const tracker = new ProgressTracker(req);
      await emit(tracker.event("tool"));
      ({ refs, meta } = await generateAndStore(live, req, {
        userId: o.userId,
        chatId: o.chatId,
        prompt,
        caps,
        onProgress: () => emit(tracker.event("tool")),
        ...(o.signal ? { signal: o.signal } : {}),
        tracker,
        extra: { source: "tool" },
        earlier: source?.requests ?? null,
        base: o.base,
      }));
    } catch (e) {
      if (!(e instanceof ImageError)) throw e;
      if (call.image === null) used.images -= n;
      if (e.detail) log.warn(`tool: ${e.message} (${e.detail})`);
      await emit({ type: "image_error", source: "tool", ...e.payload() });
      return refusal(e.message, `image_${e.code}`);
    }
    const images = (
      Array.isArray(o.sink["images"]) ? o.sink["images"] : (o.sink["images"] = [])
    ) as unknown[];
    images.push(...refs);
    if (Object.keys(meta).length) o.sink["meta"] = meta;
    await emit({ type: "image", source: "tool", items: refs, prompt });
    log.info(
      `tool: user=${o.userId} chat=${Array.from(o.chatId ?? "")
        .slice(0, 12)
        .join("")}: ${refs.length} image(s) in ${((performance.now() - t0) / 1000).toFixed(1)} s`,
    );
    return JSON.stringify({
      ok: true,
      images: refs.map((r) => ({ id: r.id, width: r.width ?? null, height: r.height ?? null })),
      note: "Displayed to the user under your message.",
    });
  };

  return {
    [GENERATE]: {
      definition: imageToolDefinition(effectiveMaxN(cfg)),
      handler: (raw) => {
        const parsed = parseToolArguments(GENERATE, generateImageArgumentsSchema, raw);
        return parsed.ok ? run({ ...parsed.value, image: null }) : JSON.stringify(parsed.refusal);
      },
    },
    [EDIT]: {
      definition: EDIT_DEFINITION,
      handler: (raw) => {
        const parsed = parseToolArguments(EDIT, editImageArgumentsSchema, raw);
        return parsed.ok ? run({ ...parsed.value, n: 1 }) : JSON.stringify(parsed.refusal);
      },
    },
  };
}
