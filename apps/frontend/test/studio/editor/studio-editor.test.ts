// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/editor/studio-editor.test.ts — the editing space as mounted by the Studio page: tools per engine, leave and Escape, undo by keyboard, saved versions told to the page. */
import type { StoredImage } from "@elpis/contracts";
import { createApp, h } from "vue";
import type { App } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import StudioEditor from "../../../src/components/studio/editor/StudioEditor.vue";
import { provideImageEditorHost } from "../../../src/features/studio/editor/domain";
import type { EditorTool } from "../../../src/features/studio/editor/editor";
import type * as CropDom from "../../../src/features/common/crop-dom";
import { faireClient, json, vider } from "../../aides";
import {
  decodedImage,
  fakeHost,
  imageBytes,
  installCanvas,
  ndjson,
  readyStatus,
  storedImage,
} from "./fixtures";

vi.mock("../../../src/features/common/crop-dom", async (original) => ({
  ...(await original<typeof CropDom>()),
  decodeImage: (file: Blob) => decodedImage(file),
}));

let app: App | null = null;
let canvas: ReturnType<typeof installCanvas>;
beforeEach(() => {
  canvas = installCanvas();
});
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
  canvas.restore();
  vi.restoreAllMocks();
});

async function mount(
  opts: {
    edit?: boolean;
    mask?: boolean;
    tool?: EditorTool;
    confirm?: () => boolean;
    routes?: Parameters<typeof faireClient>[0];
  } = {},
) {
  const client = faireClient({
    "GET /api/images/img": imageBytes(),
    "POST /api/images": json(storedImage("v-new", { width: 20, height: 40, parent_id: "img" })),
    ...opts.routes,
  });
  const kit = fakeHost(client.http, opts.confirm);
  const closed = vi.fn();
  const saved: StoredImage[] = [];
  const el = document.createElement("div");
  document.body.appendChild(el);
  app = createApp({
    setup() {
      provideImageEditorHost(kit.host);
      return () =>
        h(StudioEditor, {
          image: storedImage("img"),
          status: readyStatus({ edit: opts.edit ?? false, mask: opts.mask ?? false }),
          initialTool: opts.tool,
          onClose: closed,
          onSaved: (i: StoredImage) => saved.push(i),
        });
    },
  });
  app.mount(el);
  await vider();
  return { el, closed, saved, calls: client.appels, ...kit };
}

const tools = (el: HTMLElement): (string | null)[] =>
  [...el.querySelectorAll("[data-editor-tool]")].map((b) => b.getAttribute("data-editor-tool"));

function click(el: HTMLElement, selector: string): void {
  const b = el.querySelector<HTMLElement>(selector);
  if (!b) throw new Error(`missing ${selector}`);
  b.click();
}

/** A pointer event at a screen position, on the first element matching the selector. */
function point(el: HTMLElement, selector: string, type: string, clientX: number, clientY: number): void {
  const target = el.querySelector(selector);
  if (!target) throw new Error(`missing ${selector}`);
  target.dispatchEvent(new PointerEvent(type, { clientX, clientY, button: 0, pointerId: 1, bubbles: true }));
}

/** The 40 × 20 image shown at 200 %: two screen pixels per image pixel. */
function showAtDouble(): void {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 80, 40));
}

/** Id of the picture last drawn in the scene; empty for the current image, rendered with its retouches. */
function onScene(el: HTMLElement): string | undefined {
  const shown = el.querySelector("[data-editor-stage] canvas");
  return canvas.record.drawn.filter((d) => d.canvas === shown).at(-1)?.name;
}

function stageSize(el: HTMLElement): (string | undefined)[] {
  const style = el.querySelector<HTMLElement>("[data-editor-stage]")?.style;
  return [style?.width, style?.height];
}

function typeInstruction(el: HTMLElement, value: string): void {
  const field = el.querySelector<HTMLTextAreaElement>("[data-editor-ai-text]");
  if (!field) throw new Error("missing text field");
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

const doneWith = (...ids: string[]): Response =>
  ndjson([JSON.stringify({ event: "done", variants: ids.map((id) => storedImage(id)) })]);

/** An instruction run to its results, shown as thumbnails. */
async function results(ids: string[], routes: Parameters<typeof faireClient>[0]) {
  const deletions = Object.fromEntries(ids.map((id) => [`DELETE /api/images/${id}`, json({ ok: true })]));
  const m = await mount({
    edit: true,
    tool: "instruction",
    routes: { "POST /api/images/img/edit": doneWith(...ids), ...deletions, ...routes },
  });
  typeInstruction(m.el, "add lanterns");
  await vider();
  click(m.el, "[data-editor-ai-create]");
  await vi.waitFor(() => expect(m.el.querySelectorAll("[data-variant]")).toHaveLength(ids.length));
  const asked = (id: string): number =>
    m.calls.filter((c) => !c.init?.method && c.url === `/api/images/${id}`).length;
  return { ...m, asked };
}

describe("StudioEditor", () => {
  it("shows the retouches only when the engine announces no AI edit, without an empty AI group", async () => {
    const { el } = await mount();
    expect(tools(el)).toEqual(["crop", "rotate", "adjust", "resize"]);
    expect(el.textContent).not.toContain("IA");
  });

  it("shows Instruction with edit, Zone with mask", async () => {
    expect(tools((await mount({ edit: true })).el)).toEqual([
      "crop",
      "rotate",
      "adjust",
      "resize",
      "instruction",
    ]);
    app?.unmount();
    const { el } = await mount({ edit: true, mask: true, tool: "zone" });
    expect(tools(el)).toEqual(["crop", "rotate", "adjust", "resize", "instruction", "zone"]);
    expect(el.querySelector("[data-editor-tool='zone']")?.getAttribute("aria-pressed")).toBe("true");
    expect(
      el.querySelector("[data-editor-options='zone'] [data-editor-ai-create]")?.hasAttribute("disabled"),
    ).toBe(true);
    expect(el.querySelector("[data-zone-needed]")?.textContent).toContain("Sélectionnez d’abord une zone.");
  });

  it("back without changes closes; with changes, asks before closing", async () => {
    const first = await mount();
    click(first.el, "[data-editor-back]");
    await vider();
    expect(first.closed).toHaveBeenCalledTimes(1);
    expect(first.confirmations).toEqual([]);
    app?.unmount();

    const second = await mount({ tool: "rotate", confirm: () => false });
    click(second.el, "[data-rotate='1']");
    await vider();
    click(second.el, "[data-editor-back]");
    await vider();
    expect(second.confirmations).toEqual(["Quitter sans enregistrer ?"]);
    expect(second.closed).not.toHaveBeenCalled();
  });

  it("takes Escape from the root's cascade while mounted, and gives it back", async () => {
    const { closed, pressEscape, hasEscape } = await mount();
    expect(pressEscape()).toBe(true);
    await vider();
    expect(closed).toHaveBeenCalledTimes(1);
    app?.unmount();
    app = null;
    expect(hasEscape()).toBe(false);
  });

  it("Ctrl+Z undoes, Ctrl+Shift+Z redoes, and Save tells the page", async () => {
    const { el, saved } = await mount({ tool: "rotate" });
    const save = el.querySelector<HTMLButtonElement>("[data-editor-save]");
    expect(save?.disabled).toBe(true);
    click(el, "[data-rotate='1']");
    await vider();
    expect(el.querySelector("[data-editor-changes]")?.textContent).toContain("Pivotée à droite");
    const section = el.querySelector("[data-studio-editor]");
    section?.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    await vider();
    expect(el.querySelector("[data-editor-changes]")).toBeNull();
    section?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true, bubbles: true }),
    );
    await vider();
    expect(save?.disabled).toBe(false);
    save?.click();
    await vider();
    expect(saved.map((i) => i.id)).toEqual(["v-new"]);
    expect(el.querySelector("[data-editor-notice]")?.textContent).toContain("Version enregistrée");
  });

  it("Ctrl+Z still undoes when the pressed button left the focus on the body, not from a window above", async () => {
    const { el } = await mount({ tool: "rotate" });
    const changes = (): Element | null => el.querySelector("[data-editor-changes]");
    const undo = (target: Element): boolean =>
      target.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    const above = document.body.appendChild(document.createElement("button"));
    click(el, "[data-rotate='1']");
    await vider();
    undo(above);
    await vider();
    expect(changes()).not.toBeNull();
    undo(document.body);
    await vider();
    expect(changes()).toBeNull();
    click(el, "[data-rotate='1']");
    await vider();
    app?.unmount();
    app = null;
    expect(undo(document.body)).toBe(true);
  });

  it("dragging a crop corner frames the image in its own pixels", async () => {
    showAtDouble();
    const { el } = await mount();
    point(el, "[data-crop-handle='se']", "pointerdown", 80, 40);
    point(el, "[data-editor-stage]", "pointermove", 40, 20);
    point(el, "[data-editor-stage]", "pointerup", 40, 20);
    point(el, "[data-editor-stage]", "pointermove", 10, 10);
    await vider();
    expect(el.querySelector<HTMLInputElement>("#editor-crop-width")?.value).toBe("20");
    click(el, "[data-editor-apply]");
    await vider();
    expect(el.querySelector("[data-editor-changes]")?.textContent).toContain("Recadrée en 20 × 10");
  });

  it("a drawn zone and a text enable Create, which sends the mask drawn", async () => {
    showAtDouble();
    const { el, calls } = await mount({
      mask: true,
      tool: "zone",
      routes: {
        "POST /api/images/img/edit": doneWith("v1"),
        "GET /api/images/v1": imageBytes("v1"),
        "DELETE /api/images/v1": json({ ok: true }),
      },
    });
    click(el, "[data-zone-mode='rectangle']");
    point(el, "[data-zone-layer]", "pointerdown", 20, 10);
    point(el, "[data-zone-layer]", "pointermove", 40, 30);
    point(el, "[data-zone-layer]", "pointerup", 40, 30);
    typeInstruction(el, "a fountain");
    await vider();
    expect(el.querySelector("[data-zone-needed]")).toBeNull();
    click(el, "[data-editor-ai-create]");
    await vider();
    expect(calls.some((c) => c.url === "/api/images/img/edit")).toBe(true);
    const mask = canvas.record.written.at(-1);
    // Drawn from (10, 5) to (20, 15) in image pixels, one pixel of margin.
    expect([mask?.[(10 * 40 + 15) * 4], mask?.[(10 * 40 + 21) * 4]]).toEqual([255, 0]);
    await vi.waitFor(() => expect(el.querySelectorAll("[data-variant]")).toHaveLength(1));
    expect(el.querySelector<HTMLButtonElement>("[data-editor-ai-retry]")?.disabled).toBe(false);
    await vi.waitFor(() => expect(onScene(el)).toBe("v1"));
    expect(el.querySelector("[data-zone-layer]")).toBeNull();
    // A zone tool brings the current image back to redraw the zone; a thumbnail brings the variant back.
    click(el, "[data-zone-mode='brush']");
    await vi.waitFor(() => expect(onScene(el)).toBe(""));
    expect(el.querySelector("[data-zone-layer]")).not.toBeNull();
    click(el, "[data-variant='0']");
    await vi.waitFor(() => expect(onScene(el)).toBe("v1"));
  });
});

describe("the picked variant in the scene", () => {
  it("the first result is shown large, another pick replaces it, each at its own size and fetched once", async () => {
    const { el, asked } = await results(["v1", "v2"], {
      "GET /api/images/v1": imageBytes("v1", 60, 30),
      "GET /api/images/v2": imageBytes("v2", 20, 50),
    });
    await vi.waitFor(() => expect(onScene(el)).toBe("v1"));
    expect(stageSize(el)).toEqual(["60px", "30px"]);
    expect(el.querySelector("[data-editor-stage] canvas")?.getAttribute("aria-label")).toBe("Variante 1");
    click(el, "[data-variant='1']");
    await vi.waitFor(() => expect(onScene(el)).toBe("v2"));
    expect(stageSize(el)).toEqual(["20px", "50px"]);
    click(el, "[data-variant='0']");
    await vi.waitFor(() => expect(onScene(el)).toBe("v1"));
    expect([asked("v1"), asked("v2")]).toEqual([1, 1]);
  });

  it("Compare shows the starting image, then the variant again", async () => {
    const { el } = await results(["v1"], { "GET /api/images/v1": imageBytes("v1", 60, 30) });
    await vi.waitFor(() => expect(onScene(el)).toBe("v1"));
    click(el, "[data-editor-compare]");
    await vi.waitFor(() => expect(onScene(el)).toBe("img"));
    expect(el.querySelector("[data-editor-stage] canvas")?.getAttribute("aria-label")).toBe(
      "a lantern square",
    );
    expect(stageSize(el)).toEqual(["40px", "20px"]);
    click(el, "[data-editor-compare]");
    await vi.waitFor(() => expect(onScene(el)).toBe("v1"));
  });

  it("a retouch tool shows the current image with its crop frame; the AI tool brings the variant back", async () => {
    const { el, asked } = await results(["v1"], { "GET /api/images/v1": imageBytes("v1", 60, 30) });
    await vi.waitFor(() => expect(onScene(el)).toBe("v1"));
    expect(el.querySelector("[data-crop-frame]")).toBeNull();
    click(el, "[data-editor-tool='crop']");
    await vi.waitFor(() => expect(onScene(el)).toBe(""));
    expect(el.querySelector("[data-crop-frame]")).not.toBeNull();
    expect(stageSize(el)).toEqual(["40px", "20px"]);
    click(el, "[data-editor-tool='instruction']");
    await vi.waitFor(() => expect(onScene(el)).toBe("v1"));
    expect(asked("v1")).toBe(1);
  });

  it("Keep makes the variant seen the edited image, without fetching it again", async () => {
    const kept = storedImage("v2", { width: 20, height: 50, parent_id: "img" });
    const { el, asked, saved } = await results(["v1", "v2"], {
      "GET /api/images/v1": imageBytes("v1", 60, 30),
      "GET /api/images/v2": imageBytes("v2", 20, 50),
      "POST /api/images/v2/keep": json(kept),
    });
    click(el, "[data-variant='1']");
    await vi.waitFor(() => expect(onScene(el)).toBe("v2"));
    click(el, "[data-editor-ai-keep]");
    await vi.waitFor(() => expect(saved.map((i) => i.id)).toEqual(["v2"]));
    await vi.waitFor(() => expect(onScene(el)).toBe(""));
    expect(stageSize(el)).toEqual(["20px", "50px"]);
    click(el, "[data-editor-compare]");
    await vi.waitFor(() => expect(onScene(el)).toBe("v2"));
    expect(asked("v2")).toBe(1);
  });

  it("a variant that cannot be read says so and leaves the current image; the next pick is shown", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { el } = await results(["v1", "v2", "v3"], {
      "GET /api/images/v1": imageBytes("broken"),
      "GET /api/images/v2": imageBytes("v2", 20, 50),
      "GET /api/images/v3": json({ detail: "gone" }, 404),
    });
    const error = (): string | undefined => el.querySelector("[data-variant-error]")?.textContent?.trim();
    await vi.waitFor(() => expect(error()).toBe("Image impossible à ouvrir"));
    expect(onScene(el)).toBe("");
    click(el, "[data-variant='1']");
    await vi.waitFor(() => expect(onScene(el)).toBe("v2"));
    expect(error()).toBeUndefined();
    click(el, "[data-variant='2']");
    await vi.waitFor(() => expect(error()).toBe("Image impossible à ouvrir"));
    await vi.waitFor(() => expect(onScene(el)).toBe(""));
  });
});
