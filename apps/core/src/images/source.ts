// SPDX-License-Identifier: MIT
/** apps/core/src/images/source.ts — the image a model names in a tool call: the latest of the conversation, a stored one by its id, a page capture by its address, or a file of the sandbox. */
import type { Dict } from "@elpis/common";
import type { Executeur } from "@elpis/db";
import { UPLOAD_MAX_BYTES } from "@elpis/images";
import { SandboxPathError, lexicalRel } from "@elpis/security";

import { contentParts, hasFlag, isImageUrlPart, roleOf } from "../llm/history-message";
import { fetchRelayedBytes } from "../relay/services";
import { dataUrlBytes, ImageError } from "./base";
import { lastImageId, readSource, validId } from "./magasin";

export const LAST_IMAGE = "last";
/** How a tool describes its `image` argument. */
export const IMAGE_ARGUMENT =
  'Sandbox path, screenshot_url, id of an image of the conversation, or "last" (default) for its latest one.';

const CAPTURES = "/api/playwright/screenshot/";
const FILES = "/api/sandbox/serve/";

interface NamedImage {
  readonly bytes: Uint8Array;
  /** Size and earlier requests of an image of the store; `null` for a file or an attachment, not decoded yet. */
  readonly stored: { readonly width: number; readonly height: number; readonly requests: string[] } | null;
}

/** Images the user attached, as data URLs: to the last question, and the latest one before it; `since`, when that question was read. */
interface AttachedImages {
  readonly current: string | null;
  readonly earlier: string | null;
  readonly since: number;
}

const invalid = (message: string): ImageError => new ImageError(message, { code: "invalid" });

function attachedTo(message: Dict | undefined): string | null {
  const part = contentParts(message)?.findLast(isImageUrlPart) as
    { image_url?: { url?: unknown } } | undefined;
  const url = part?.image_url?.url;
  return typeof url === "string" && url.startsWith("data:") ? url : null;
}

export function attachedImages(messages: readonly Dict[]): AttachedImages {
  const questions = messages.filter((m) => roleOf(m) === "user" && !hasFlag(m, "_ephemeral"));
  return {
    current: attachedTo(questions.at(-1)),
    earlier:
      questions
        .slice(0, -1)
        .map(attachedTo)
        .findLast((url) => url !== null) ?? null,
    since: Date.now() / 1000,
  };
}

/** Address the tool host serves a capture or a sandbox file at. */
function relayedPath(name: string): string {
  if (name.startsWith(CAPTURES)) return name;
  try {
    const rel = lexicalRel("/work", name, { allowRoot: false });
    return `${FILES}${rel.split("/").map(encodeURIComponent).join("/")}?assistant`;
  } catch (e) {
    if (e instanceof SandboxPathError) throw invalid(`Not a file of the sandbox: ${name}`);
    throw e;
  }
}

/** The image `name` stands for (the latest: one made since the question, else the one attached to it, else the conversation's); an `ImageError` the model can act on when there is none. */
export async function namedImage(
  o: { base: Executeur; userId: number; chatId: string | null; attached: AttachedImages },
  name: string,
): Promise<NamedImage> {
  const wanted = name.trim() || LAST_IMAGE;
  const { current, earlier, since } = o.attached;
  const id =
    wanted === LAST_IMAGE
      ? await lastImageId(o.base, o.userId, o.chatId, current === null ? 0 : since)
      : wanted;
  if (id === null) {
    const url = current ?? earlier;
    if (url === null) throw invalid("This conversation has no image yet: give the path of a file.");
    return { bytes: dataUrlBytes(url, UPLOAD_MAX_BYTES, "Image"), stored: null };
  }
  if (validId(id)) {
    const source = await readSource(o.base, o.userId, id);
    if (source === null) throw invalid("Image not found or expired.");
    const { bytes, ...stored } = source;
    return { bytes, stored };
  }
  const bytes = await fetchRelayedBytes(o.userId, relayedPath(id), { maxBytes: UPLOAD_MAX_BYTES });
  if (bytes === null) throw invalid(`File not found, unreadable or too large: ${id}`);
  return { bytes, stored: null };
}
