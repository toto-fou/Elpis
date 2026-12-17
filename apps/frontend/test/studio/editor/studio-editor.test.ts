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
import { decodedImage, fakeHost, imageBytes, installCanvas, readyStatus, storedImage } from "./fixtures";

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
  opts: { edit?: boolean; mask?: boolean; tool?: EditorTool; confirm?: () => boolean } = {},
) {
  const client = faireClient({
    "GET /api/images/img": imageBytes(),
    "POST /api/images": json(storedImage("v-new", { width: 20, height: 40, parent_id: "img" })),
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
  return { el, closed, saved, ...kit };
}

const tools = (el: HTMLElement): (string | null)[] =>
  [...el.querySelectorAll("[data-editor-tool]")].map((b) => b.getAttribute("data-editor-tool"));

function click(el: HTMLElement, selector: string): void {
  const b = el.querySelector<HTMLElement>(selector);
  if (!b) throw new Error(`missing ${selector}`);
  b.click();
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
});
