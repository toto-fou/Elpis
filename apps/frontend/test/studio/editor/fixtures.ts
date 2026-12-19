// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/editor/fixtures.ts — editor test kit: engine status, stored images, NDJSON answers, a host, a decoded image, and a recording 2D canvas (happy-dom has none). */
import type { StoredImage } from "@elpis/contracts";
import { vi } from "vitest";

import { CropError } from "../../../src/features/common/crop-dom";
import type { DecodedImage } from "../../../src/features/common/crop-dom";
import type { ImageEditorHost, OpenEditor } from "../../../src/features/studio/editor/domain";
import type { ReadyImageStatus } from "../../../src/features/studio/editor/editor";
import type { HttpClient } from "../../../src/platform/http/client";

export function readyStatus(
  features: { edit?: boolean; mask?: boolean } = {},
  maxN = 4,
  preferred = 2,
): ReadyImageStatus {
  return {
    ready: true,
    available: true,
    tool_enabled: true,
    provider: "sdcpp",
    model: "flux",
    ratios: ["1:1"],
    sides: [1024],
    default_side: 1024,
    max_side: 2048,
    step: 64,
    max_n: maxN,
    size_policy: "free",
    sizes: [],
    features: {
      seed: true,
      negative: false,
      steps: true,
      strength: true,
      edit: features.edit ?? false,
      mask: features.mask ?? false,
    },
    enhance_enabled: false,
    video: null,
    keep_per_user: 50,
    prefs: { ratio: "1:1", side: 1024, n: preferred, enhance: false },
    stored: 3,
  };
}

export function storedImage(id: string, over: Partial<StoredImage> = {}): StoredImage {
  return {
    id,
    url: `/api/images/${id}`,
    thumb_url: `/api/images/${id}?thumb=1`,
    width: 40,
    height: 20,
    mime: "image/png",
    chat_id: null,
    prompt: "a lantern square",
    model: "flux",
    created_at: 1_700_000_000,
    source: "generated",
    parent_id: null,
    versions: 0,
    ...over,
  };
}

/** The bytes of an image as the stubbed decoder reads them: its name and size; the name `broken` does not decode. */
export function imageBytes(name = "img", width = 40, height = 20): Response {
  return new Response(new Blob([`${name} ${width} ${height}`], { type: "image/png" }), { status: 200 });
}

/** The stubbed decoder: a picture whose `id` is the name in the bytes. */
export async function decodedImage(file: Blob): Promise<DecodedImage> {
  const [name = "", width, height] = (await file.text()).split(" ");
  if (name === "broken") throw new CropError("Image illisible.");
  const source = document.createElement("canvas");
  source.id = name;
  return { source, dimensions: { width: Number(width), height: Number(height) } };
}

/** An NDJSON answer, line by line; `open` keeps it waiting after the last line, an abort errors it as fetch does. */
export function ndjson(lines: readonly string[], signal?: AbortSignal | null, open = false): Response {
  let i = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      start(ctl) {
        signal?.addEventListener("abort", () => ctl.error(new DOMException("Aborted", "AbortError")));
      },
      pull(ctl) {
        if (i < lines.length) ctl.enqueue(new TextEncoder().encode(`${lines[i++] ?? ""}\n`));
        else if (!open) ctl.close();
        else return new Promise<void>(() => undefined);
        return undefined;
      },
    }),
    { status: 200, headers: { "content-type": "application/x-ndjson" } },
  );
}

export function fakeHost(
  http: HttpClient,
  confirm: (title: string) => boolean | Promise<boolean> = () => true,
) {
  const confirmations: string[] = [];
  let editor: OpenEditor | null = null;
  const page = { shown: true };
  const host: ImageEditorHost = {
    http,
    mainModel: () => ({ model: "qwen", connector_id: "7" }),
    openConfirm: vi.fn(async (title: string) => {
      confirmations.push(title);
      return confirm(title);
    }),
    isShown: () => page.shown,
    attach(open) {
      editor = open;
      return () => {
        editor = null;
      };
    },
  };
  return {
    host,
    confirmations,
    page,
    pressEscape: (): boolean => editor?.escape() ?? false,
    attached: (): boolean => editor !== null,
  };
}

interface CanvasRecord {
  /** Pixels written by `putImageData`, per canvas. */
  readonly written: Uint8ClampedArray[];
  /** `drawImage` calls: the canvas, and the `id` of the picture (empty for a rendered result). */
  readonly drawn: { readonly canvas: HTMLCanvasElement; readonly name: string }[];
}

/** A recording 2D context on every canvas and `toDataURL` returning a marker. */
export function installCanvas(): { record: CanvasRecord; restore: () => void } {
  const record: CanvasRecord = { written: [], drawn: [] };
  const proto = HTMLCanvasElement.prototype;
  const saved = {
    getContext: Object.getOwnPropertyDescriptor(proto, "getContext"),
    toDataURL: Object.getOwnPropertyDescriptor(proto, "toDataURL"),
  };
  const noop = (): void => undefined;
  Object.defineProperty(proto, "getContext", {
    configurable: true,
    value(this: HTMLCanvasElement) {
      return {
        canvas: this,
        setTransform: noop,
        transform: noop,
        clearRect: noop,
        fillRect: noop,
        beginPath: noop,
        moveTo: noop,
        lineTo: noop,
        closePath: noop,
        fill: noop,
        stroke: noop,
        arc: noop,
        drawImage: (source: CanvasImageSource) => {
          record.drawn.push({ canvas: this, name: source instanceof Element ? source.id : "" });
        },
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
          width: w,
          height: h,
        }),
        putImageData: (img: { data: Uint8ClampedArray }) => {
          record.written.push(img.data);
        },
      };
    },
  });
  Object.defineProperty(proto, "toDataURL", {
    configurable: true,
    value(this: HTMLCanvasElement) {
      return `data:image/png;base64,${this.width}x${this.height}`;
    },
  });
  if (typeof globalThis.ImageData === "undefined")
    vi.stubGlobal(
      "ImageData",
      class {
        readonly data: Uint8ClampedArray;
        readonly width: number;
        readonly height: number;
        constructor(data: Uint8ClampedArray, width: number, height: number) {
          this.data = data;
          this.width = width;
          this.height = height;
        }
      },
    );
  return {
    record,
    restore: () => {
      for (const [k, d] of Object.entries(saved)) {
        if (d) Object.defineProperty(proto, k, d);
        else Reflect.deleteProperty(proto, k);
      }
      vi.unstubAllGlobals();
    },
  };
}
