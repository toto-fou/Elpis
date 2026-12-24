// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/studio-page.test.ts — Studio page on the real module: gallery states, side panel, tile menu in the root's shared menu, deletion, imports, editing seam, Escape from the root keyboard. */
import { effectScope, h, nextTick, proxyRefs, reactive, ref } from "vue";
import type { EffectScope, InjectionKey } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createContextMenu } from "../../src/app/root/chrome";
import { CHROME_KEY } from "../../src/app/root/domain";
import { createKeyboard } from "../../src/app/root/keyboard";
import type { KeyboardState } from "../../src/app/root/keyboard";
import AppChrome from "../../src/components/root/AppChrome.vue";
import StudioPage from "../../src/components/studio/StudioPage.vue";
import type * as CropDom from "../../src/features/common/crop-dom";
import { STUDIO_KEY } from "../../src/features/studio/domain";
import type { StudioDomain } from "../../src/features/studio/domain";
import { json } from "../aides";
import { demonter, monter } from "../chat/page/montage";
import { decodedImage, imageBytes, installCanvas } from "./editor/fixtures";
import { bench, image, page, readyStatus, settle } from "./fixtures";

vi.mock("../../src/features/common/crop-dom", async (original) => ({
  ...(await original<typeof CropDom>()),
  decodeImage: (file: Blob) => decodedImage(file),
}));

let canvas: ReturnType<typeof installCanvas>;
let scope: EffectScope;
beforeEach(() => {
  canvas = installCanvas();
  scope = effectScope();
});
afterEach(() => {
  demonter();
  scope.stop();
  canvas.restore();
});

const A = image("a", { versions: 2 });
const B = image("b", { chat_id: null });
const C = image("c");
const VERSIONS = json({
  original: A,
  versions: [image("a1", { parent_id: "a" }), image("a2", { parent_id: "a" })],
});

/** Mounts the page on the module of `s` and the root keys it reads, with the root's shared menu; the page is shown. */
async function mount(s: ReturnType<typeof bench>, chatTitle = "Affiche du village") {
  const menu = scope.run(createContextMenu)!;
  const handleContextAction = (): void => menu.closeContextMenu();
  const d = proxyRefs({
    ...s.studio,
    currentView: s.currentView,
    currentChatId: s.currentChatId,
    currentChatTitle: ref(chatTitle),
    chats: ref([{ id: "c1", title: "Affiche du village" }]),
    imgZoom: ref<string | null>(null),
    contextMenu: menu.contextMenu,
    openContextMenu: menu.openContextMenu,
    handleContextAction,
  }) as unknown as StudioDomain;
  const chrome = reactive({
    systemAlert: "",
    announcerText: "",
    announcerAssertive: false,
    toasts: [],
    modalState: { isOpen: false },
    contextMenu: menu.contextMenu,
    onContextMenuKeydown: menu.onContextMenuKeydown,
    handleContextAction,
  });
  void s.studio.openStudio();
  const host = monter({ render: () => [h(StudioPage), h(AppChrome)] }, [
    [STUDIO_KEY as InjectionKey<object>, d],
    [CHROME_KEY as InjectionKey<object>, chrome],
  ]);
  await settle();
  await nextTick();
  return { host, d, menu };
}

const text = (el: Element | null | undefined): string => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const deletes = (s: ReturnType<typeof bench>): string[] =>
  s.calls.filter((c) => c.init?.method === "DELETE").map((c) => c.url);

describe("Studio page: gallery", () => {
  it("says how to create an image when there is none, above the creation bar", async () => {
    const s = bench({ "GET /api/images": page([]) });
    const { host } = await mount(s);
    expect(text(host.querySelector("[data-studio-empty] h3"))).toBe("Aucune image");
    expect(host.querySelector("[data-studio-panel-empty]")).not.toBeNull();
    const bar = host.querySelector("[data-studio-create]");
    const empty = host.querySelector("[data-studio-empty]");
    expect(bar && empty?.compareDocumentPosition(bar)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("shows the creation bar before the engine answers, then what it can do", async () => {
    let answer: (status: Response) => void = () => undefined;
    const late = new Promise<Response>((resolve) => (answer = resolve));
    const s = bench({
      "GET /api/images": page([C]),
      "GET /api/image/status?known=true": json(readyStatus(false)),
      "GET /api/image/status": () => ({ clone: () => late }) as unknown as Response,
    });
    const { host } = await mount(s);
    expect(host.querySelector("[data-studio-create]")).not.toBeNull();
    expect(s.studio.studioCanEditWithAi.value).toBe(false);
    s.studio.studioCreation.text = "a red car";
    answer(json(readyStatus()));
    await settle();
    expect(s.studio.studioCanEditWithAi.value).toBe(true);
    expect(s.studio.studioCreation.text).toBe("a red car");
  });

  it("keeps the bar when the engine's answer fails, and ignores one that comes after the sign-out", async () => {
    const s = bench({
      "GET /api/images": page([C]),
      "GET /api/image/status?known=true": json(readyStatus()),
      "GET /api/image/status": json({ detail: "x" }, 500),
    });
    const { host } = await mount(s);
    expect(host.querySelector("[data-studio-create]")).not.toBeNull();
    const reopened = s.studio.openStudio();
    s.studio.resetStudioOnLogout();
    expect(await reopened).toBeNull();
    expect(s.studio.studioEngine.value).toBeNull();
  });

  it("no creation bar without an engine open to the account", async () => {
    const closed = json({ ...readyStatus(), available: false });
    const s = bench({ "GET /api/images": page([B]), "/api/image/status": closed });
    const { host } = await mount(s);
    expect(host.querySelector("[data-studio-create]")).toBeNull();
    expect(host.querySelector("[data-studio-reuse]")).toBeNull();
  });

  it("shows the count, the versions badge, and the expired or deleted cells", async () => {
    const s = bench({ "GET /api/images": page([A, B, C], null, 7), "/api/images/a/versions": VERSIONS });
    s.cells["c"] = "deleted";
    const { host } = await mount(s);
    expect(text(host.querySelector("[data-studio-count]"))).toBe("7 / 50");
    const badge = host.querySelector<HTMLElement>('[data-studio-cell="a"] [data-studio-versions-badge]');
    expect([text(badge), badge?.title]).toEqual(["3", "Originale et 2 versions"]);
    expect(host.querySelector('[data-studio-cell="b"] [data-studio-versions-badge]')).toBeNull();
    expect(text(host.querySelector('[data-studio-cell="c"] [data-studio-cell-state]'))).toBe("Supprimée");
    host.querySelector('[data-studio-cell="b"] img')?.dispatchEvent(new Event("error"));
    await nextTick();
    expect(text(host.querySelector('[data-studio-cell="b"] [data-studio-cell-state]'))).toBe("Image expirée");
    expect(host.querySelector('[data-studio-cell="b"] [data-studio-open]')).toBeNull();
  });

  it("shows a load failure with a retry", async () => {
    const s = bench({ "GET /api/images": [json({ detail: "x" }, 500), page([B])] });
    const { host } = await mount(s);
    const error = host.querySelector("[data-studio-error]");
    expect(error?.getAttribute("role")).toBe("alert");
    expect(text(error)).toContain("Galerie indisponible.");
    error?.querySelector("button")?.click();
    await settle();
    expect(host.querySelector("[data-studio-error]")).toBeNull();
    expect(host.querySelectorAll("[data-studio-cell]")).toHaveLength(1);
  });

  it("filters on this chat only when one is open, and goes back to the chat", async () => {
    const s = bench({ "GET /api/images": page([B]) }, { chatId: null });
    const { host } = await mount(s);
    const chatFilter = host.querySelectorAll<HTMLButtonElement>("[data-studio-filter] button")[1];
    expect([chatFilter?.disabled, chatFilter?.title]).toEqual([true, "Aucune conversation ouverte"]);
    host.querySelector<HTMLButtonElement>("[data-studio-back]")?.click();
    expect(s.currentView.value).toBe("chat");
  });
});

describe("Studio page: side panel", () => {
  it("shows the details, the conversation, the versions and the full screen", async () => {
    const s = bench({ "GET /api/images": page([A, B]), "/api/images/a/versions": VERSIONS });
    const { host, d } = await mount(s);
    expect(text(host.querySelector("[data-studio-position]"))).toBe("1 / 2");
    expect(text(host.querySelector("[data-studio-prompt]"))).toBe("Prompt a");
    const details = text(host.querySelector("[data-studio-details]"));
    expect(details).toContain("1024 × 768");
    expect(details).toContain("flux-klein");
    expect(details).toContain("42");
    expect(text(host.querySelector("[data-studio-conversation]"))).toBe("Affiche du village");
    const versions = [...host.querySelectorAll<HTMLButtonElement>("[data-studio-version]")];
    expect(versions.map(text)).toEqual(["Originale", "Version 1", "Version 2"]);
    versions[1]?.click();
    await settle();
    expect(host.querySelector("[data-studio-shown]")?.getAttribute("data-studio-shown")).toBe("a1");
    expect(host.querySelector('[data-studio-version="a1"]')?.getAttribute("aria-pressed")).toBe("true");
    host.querySelector<HTMLButtonElement>("[data-studio-preview]")?.click();
    expect(d.imgZoom).toBe("/api/images/a1");
    host.querySelector<HTMLButtonElement>("[data-studio-next]")?.click();
    await settle();
    expect(host.querySelector("[data-studio-shown]")?.getAttribute("data-studio-shown")).toBe("b");
    expect(host.querySelector("[data-studio-conversation]")).toBeNull();
    expect(host.querySelector<HTMLButtonElement>("[data-studio-next]")?.disabled).toBe(true);
    host.querySelector<HTMLButtonElement>("[data-studio-reuse]")?.click();
    await settle();
    const field = host.querySelector<HTMLTextAreaElement>("[data-studio-create-text]");
    expect([field?.value, field === document.activeElement]).toEqual(["Prompt b", true]);
    expect(s.currentView.value).toBe("studio");
  });

  it("deletes once confirmed in the shared window", async () => {
    const s = bench({
      "GET /api/images": page([A, B]),
      "/api/images/a/versions": VERSIONS,
      "DELETE /api/images/a": json({ ok: true }),
    });
    const { host } = await mount(s);
    host.querySelector<HTMLButtonElement>("[data-studio-delete]")?.click();
    await settle();
    expect(s.confirmations).toEqual(["Supprimer cette image ?"]);
    expect(deletes(s)).toEqual(["/api/images/a"]);
    expect(host.querySelector('[data-studio-cell="a"]')).toBeNull();
  });
});

describe("Studio page: tile menu", () => {
  it("lists the actions the engine allows, without enlarge, and opens the editing space on the instruction tool", async () => {
    const s = bench({
      "GET /api/images": page([A, C]),
      "/api/images/a/versions": VERSIONS,
      "GET /api/images/c": imageBytes(),
    });
    const { host } = await mount(s);
    host.querySelector<HTMLButtonElement>('[data-studio-menu-button="c"]')?.click();
    await settle();
    const menu = host.querySelector("[data-studio-menu]");
    expect(
      [...(menu?.querySelectorAll("[data-menu-action]") ?? [])].map((e) =>
        e.getAttribute("data-menu-action"),
      ),
    ).toEqual(["open", "edit", "edit-ai", "reuse", "download", "copy-prompt", "open-chat", "delete"]);
    expect(text(menu)).not.toContain("Agrandir");
    expect(host.querySelector('[data-studio-menu-button="c"]')?.getAttribute("aria-expanded")).toBe("true");
    menu?.querySelector<HTMLButtonElement>('[data-menu-action="edit-ai"]')?.click();
    await settle();
    expect(s.studio.studioEditing.value?.tool).toBe("instruction");
    expect(host.querySelector("[data-studio-editor]")).not.toBeNull();
    expect(host.querySelector("[data-studio-gallery]")).toBeNull();
    expect(
      host.querySelector('[data-editor-tool][aria-pressed="true"]')?.getAttribute("data-editor-tool"),
    ).toBe("instruction");
    host.querySelector<HTMLButtonElement>("[data-editor-back]")?.click();
    await settle();
    expect(host.querySelector("[data-studio-gallery]")).not.toBeNull();
  });

  it("drops the AI edit when the engine cannot edit", async () => {
    const s = bench({ "/api/image/status": json(readyStatus(false)), "GET /api/images": page([C]) });
    const { host } = await mount(s);
    host.querySelector<HTMLButtonElement>('[data-studio-menu-button="c"]')?.click();
    await settle();
    expect(host.querySelector('[data-menu-action="edit-ai"]')).toBeNull();
    expect(host.querySelector('[data-menu-action="edit"]')).not.toBeNull();
  });

  it("opens the shared menu on its image, closes it from the same button, and deletes after the window", async () => {
    const s = bench({
      "GET /api/images": page([A, C]),
      "/api/images/a/versions": VERSIONS,
      "DELETE /api/images/c": json({ ok: true }),
    });
    const { host, menu } = await mount(s);
    const button = host.querySelector<HTMLButtonElement>('[data-studio-menu-button="c"]');
    button?.focus();
    button?.click();
    await settle();
    expect([menu.contextMenu.value.isOpen, menu.contextMenu.value.type]).toEqual([true, "image"]);
    expect(document.activeElement?.getAttribute("data-menu-action")).toBe("open");
    button?.click();
    await settle();
    expect([menu.contextMenu.value.isOpen, button?.getAttribute("aria-expanded")]).toEqual([false, "false"]);
    button?.click();
    await settle();
    host.querySelector<HTMLButtonElement>('[data-menu-action="delete"]')?.click();
    await settle();
    expect(menu.contextMenu.value.isOpen).toBe(false);
    expect(s.confirmations).toEqual(["Supprimer cette image ?"]);
    expect(deletes(s)).toEqual(["/api/images/c"]);
    expect(document.activeElement).toBe(host.querySelector('[data-studio-cell="a"] [data-studio-open]'));
  });
});

describe("Studio page: imports", () => {
  it("imports picked or dropped files and lists each failure with its reason", async () => {
    const s = bench({
      "GET /api/images": page([B]),
      "POST /api/images": json(image("n1", { source: "imported", chat_id: null })),
    });
    const { host } = await mount(s);
    const picker = host.querySelector<HTMLInputElement>("[data-studio-picker]");
    if (!picker) throw new Error("no picker");
    Object.defineProperty(picker, "files", { value: [new File(["gif"], "anim.gif", { type: "image/gif" })] });
    picker.dispatchEvent(new Event("change"));
    await settle();
    expect(text(host.querySelector("[data-studio-import-error]"))).toBe(
      "anim.gif — Format non pris en charge (PNG, JPEG ou WebP).",
    );
    host.querySelector<HTMLButtonElement>("[data-studio-import-dismiss]")?.click();
    await settle();
    expect(host.querySelector("[data-studio-import-error]")).toBeNull();

    const zone = host.querySelector("[data-studio-gallery]");
    const dragged = (type: string) =>
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        dataTransfer: { types: ["Files"], files: [new File(["png"], "drop.png", { type: "image/png" })] },
      });
    zone?.dispatchEvent(dragged("dragover"));
    await nextTick();
    expect(host.querySelector("[data-studio-drop]")).not.toBeNull();
    zone?.dispatchEvent(dragged("drop"));
    await settle();
    await nextTick();
    expect(host.querySelector("[data-studio-drop]")).toBeNull();
    expect(s.calls.filter((c) => c.init?.method === "POST")).toHaveLength(1);
    expect(host.querySelector('[data-studio-cell="n1"]')).not.toBeNull();
  });
});

describe("Studio page: import progress", () => {
  it("names the file being sent and counts the ones waiting", async () => {
    const s = bench({
      "GET /api/images": page([B]),
      "POST /api/images": ["n1", "n2", "n3"].map((id) => json(image(id, { source: "imported" }))),
    });
    const { host } = await mount(s);
    const files = ["one.png", "two.png", "three.png"].map((n) => new File(["png"], n, { type: "image/png" }));
    const running = s.studio.importStudioFiles(files);
    await nextTick();
    const parts = [...host.querySelectorAll("[data-studio-import-sending] span")].map(text);
    expect(parts).toEqual(["Import de one.png…", "2 en attente"]);
    await running;
    await settle();
    expect(host.querySelector("[data-studio-import-sending]")).toBeNull();
    expect(host.querySelectorAll("[data-studio-cell]")).toHaveLength(4);
  });
});

/** The root's Escape cascade over the Studio module of `s`, nothing else open. */
function rootKeyboard(s: ReturnType<typeof bench>, menu: ReturnType<typeof createContextMenu>) {
  return createKeyboard({
    modules: { studio: s.studio } as unknown as KeyboardState["modules"],
    modalState: ref({ isOpen: false }),
    contextMenu: menu.contextMenu,
    showInfoModal: ref(false),
    imgZoom: ref(null),
    showNotifPanel: ref(false),
    currentView: s.currentView,
    inputMessage: ref(""),
    inputRef: ref(null),
    handleModalCancel: () => undefined,
  } as unknown as KeyboardState);
}

describe("Studio page: root keyboard", () => {
  it("Escape on the Studio closes its menu first, then goes back to the chat", async () => {
    const s = bench({ "GET /api/images": page([C]) });
    const { host, menu } = await mount(s);
    host.querySelector<HTMLButtonElement>('[data-studio-menu-button="c"]')?.click();
    await settle();
    const { onGlobalKeydown } = rootKeyboard(s, menu);
    onGlobalKeydown(new KeyboardEvent("keydown", { key: "Escape" }));
    expect([menu.contextMenu.value.isOpen, s.currentView.value]).toEqual([false, "studio"]);
    onGlobalKeydown(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(s.currentView.value).toBe("chat");
  });

  it("a retouch not saved is found again after a visit to the chat; an untouched image is not", async () => {
    const s = bench({ "GET /api/images": page([C]), "GET /api/images/c": imageBytes() });
    const { host } = await mount(s);
    const editing = (): HTMLElement | null => host.querySelector("[data-studio-editor]");
    s.studio.openStudioEditor(C, "rotate");
    await settle();
    host.querySelector<HTMLButtonElement>('[data-rotate="1"]')?.click();
    await settle();
    const before = editing();
    s.currentView.value = "chat";
    await settle();
    expect(editing()).toBe(before);
    expect(host.querySelector<HTMLElement>("[data-studio]")?.style.display).toBe("none");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    void s.studio.openStudio();
    await settle();
    expect(editing()).toBe(before);
    expect(host.querySelector<HTMLElement>("[data-studio]")?.style.display).toBe("");
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
    s.currentView.value = "chat";
    await settle();
    void s.studio.openStudio();
    await settle();
    expect(editing()).toBeNull();
  });

  it("Escape in the editing space goes back to the gallery, not to the chat", async () => {
    const s = bench({ "GET /api/images": page([C]), "GET /api/images/c": imageBytes() });
    const { host, menu } = await mount(s);
    const { onGlobalKeydown } = rootKeyboard(s, menu);
    s.studio.openStudioEditor(C);
    await settle();
    expect(host.querySelector("[data-studio-editor]")).not.toBeNull();
    onGlobalKeydown(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();
    expect([s.studio.studioEditing.value, s.currentView.value]).toEqual([null, "studio"]);
    expect(host.querySelector("[data-studio-gallery]")).not.toBeNull();
  });
});
