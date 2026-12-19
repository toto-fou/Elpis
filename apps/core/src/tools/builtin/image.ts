// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/image.ts — the turn's `generate_image` tool: the model creates square images or modifies an earlier one in its own format, bounded per turn, stored in the conversation. */
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import { parseToolArguments } from "@elpis/mcp-tools";

import type { SurEvenement } from "../../loop/evenements";
import { journal } from "../../journal";
import { ImageError } from "../../images/base";
import { effectiveMaxN, getImageConfig, imageReady, sizeForSource } from "../../images/config";
import { readEngineLimits } from "../../images/engine-reply-schema";
import { readSource, validId } from "../../images/magasin";
import type { RefImage } from "../../images/magasin";
import { buildRequest, capabilities, generateAndStore, ProgressTracker } from "../../images/service";
import type { OutilIntegre } from "../catalogue";
import { generateImageArgumentsSchema } from "./image-arguments-schema";
import { checkBuiltinArguments } from "./published-arguments";

const log = journal("image");

const TOOL_NAME = "generate_image";

export function imageToolDefinition(maxN: number): Dict {
  return {
    type: "function",
    function: {
      name: TOOL_NAME,
      description:
        "Generate images from a text description with the image engine and show " +
        "them to the user in the chat. Use it when the user asks for a picture, an " +
        "illustration, a logo, a mock-up or any visual. The images appear under your " +
        "message automatically: do not describe links or paste URLs. New images are " +
        "always square: when the user wants another format, tell them to create it in " +
        "the Studio page. To modify an image generated earlier, pass its id as " +
        "ref_image_id; it keeps its format.",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description:
              "Detailed visual description in English: subject, setting, " +
              "style, lighting, composition. Text to render goes in double " +
              "quotes, verbatim.",
          },
          n: { type: "integer", minimum: 1, maximum: maxN, description: "Number of images (default 1)." },
          ref_image_id: { type: "string", description: "Id of an image generated earlier, to modify it." },
        },
        required: ["prompt"],
      },
    },
  };
}

checkBuiltinArguments(imageToolDefinition(1), generateImageArgumentsSchema);

interface ImageToolOptions {
  readonly base: Base;
  readonly userId: number;
  readonly chatId: string;
  readonly onEvent: SurEvenement;
  readonly signal?: AbortSignal;
  readonly sink: Dict;
}

const refusal = (error: string): string => JSON.stringify({ ok: false, error });

/** `{generate_image}` built for a turn, or `{}` when the engine is not ready; calls and images are counted BEFORE the wait (parallel calls included). */
export function buildImageBuiltinTool(o: ImageToolOptions): Record<string, OutilIntegre> {
  const cfg = getImageConfig();
  if (!imageReady(cfg)) return {};
  const used = { calls: 0, images: 0 };
  const emit = async (ev: Dict): Promise<void> => void (await o.onEvent?.(ev));

  const run = async (raw: Dict): Promise<string> => {
    const parsed = parseToolArguments(TOOL_NAME, generateImageArgumentsSchema, raw);
    if (!parsed.ok) return JSON.stringify(parsed.refusal);
    const ref = parsed.value.ref_image_id;
    const prompt = parsed.value.prompt.trim();
    const live = getImageConfig();
    if (!imageReady(live)) return refusal("Image engine disabled.");
    used.calls += 1;
    if (used.calls > live.tool_max_calls)
      return refusal(
        `Limit reached: at most ${live.tool_max_calls} image generations per turn. Show the user what you have.`,
      );
    const left = effectiveMaxN(live) - used.images;
    if (left <= 0)
      return refusal(
        `Limit reached: at most ${effectiveMaxN(live)} images per turn. Show the user what you have.`,
      );
    const n = Math.max(1, Math.min(parsed.value.n, left));
    used.images += n;
    const t0 = performance.now();
    let refs: RefImage[];
    let meta: Dict;
    try {
      let source: Awaited<ReturnType<typeof readSource>> = null;
      if (ref) {
        if (!validId(ref)) throw new ImageError("Unknown ref_image_id.", { code: "invalid" });
        source = await readSource(o.base, o.userId, ref);
        if (source === null)
          throw new ImageError("Image to modify not found or expired.", { code: "invalid" });
      }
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
      used.images -= n;
      if (e.detail) log.warn(`tool: ${e.message} (${e.detail})`);
      await emit({ type: "image_error", source: "tool", ...e.payload() });
      return refusal(e.message);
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
    [TOOL_NAME]: { definition: imageToolDefinition(effectiveMaxN(cfg)), handler: (args) => run(args) },
  };
}
