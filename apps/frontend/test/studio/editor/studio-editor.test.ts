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
  decodeImage: () => decodedImage(),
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
    const done = JSON.stringify({ event: "done", variants: [storedImage("v1")] });
    const { el, calls } = await mount({
      mask: true,
      tool: "zone",
      routes: {
        "POST /api/images/img/edit": ndjson([done]),
        "DELETE /api/images/v1": json({ ok: true }),
      },
    });
    click(el, "[data-zone-mode='rectangle']");
    point(el, "[data-zone-layer]", "pointerdown", 20, 10);
    point(el, "[data-zone-layer]", "pointermove", 40, 30);
    point(el, "[data-zone-layer]", "pointerup", 40, 30);
    const text = el.querySelector<HTMLTextAreaElement>("[data-editor-ai-text]");
    if (!text) throw new Error("missing text field");
    text.value = "a fountain";
    text.dispatchEvent(new Event("input", { bubbles: true }));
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
  });
});
