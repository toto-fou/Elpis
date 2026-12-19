// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/studio.test.ts — Studio state: pages and filter, open image and versions, deletion confirmed in place, imports, editing space, Escape, links to the chat. */
import { describe, expect, it } from "vitest";

import { t } from "../../src/platform/i18n";
import { json } from "../aides";
import { bench, image, page, readyStatus, settle } from "./fixtures";

const A = image("a", { versions: 2 });
const B = image("b");
const C = image("c");
const VERSIONS = json({
  original: A,
  versions: [
    image("a1", { parent_id: "a", source: "edited" }),
    image("a2", { parent_id: "a", source: "edited" }),
  ],
});

const galleryUrls = (calls: { url: string }[]): string[] =>
  calls.map((c) => c.url).filter((u) => u.startsWith("/api/images?"));

describe("Studio gallery", () => {
  it("opens on all images, opens the first one with its versions, then pages by cursor", async () => {
    const s = bench({
      "GET /api/images": [page([A, B], 900.5, 7), page([C], null, 7)],
      "/api/images/a/versions": VERSIONS,
    });
    void s.studio.openStudio();
    await settle();
    expect(s.currentView.value).toBe("studio");
    expect(s.studio.studioItems.value.map((it) => it.id)).toEqual(["a", "b"]);
    expect([s.studio.studioTotal.value, s.studio.studioKeep.value]).toEqual([7, 50]);
    expect(s.studio.studioSelected.value?.id).toBe("a");
    expect(s.studio.studioVersions.value.map((v) => v.id)).toEqual(["a", "a1", "a2"]);
    expect([s.studio.studioCanEdit.value, s.studio.studioCanEditWithAi.value]).toEqual([true, true]);
    await s.studio.loadMoreStudio();
    expect(galleryUrls(s.calls)).toEqual(["/api/images?limit=48", "/api/images?limit=48&before=900.5"]);
    expect(s.studio.studioItems.value.map((it) => it.id)).toEqual(["a", "b", "c"]);
    await s.studio.loadMoreStudio();
    expect(galleryUrls(s.calls)).toHaveLength(2);
  });

  it("filters on the open chat only, and drops the answer of the previous filter", async () => {
    const none = bench({ "GET /api/images": page([B]) }, { chatId: null });
    void none.studio.openStudio();
    none.studio.setStudioFilter("chat");
    expect(none.studio.studioFilter.value).toBe("all");

    const s = bench(
      { "GET /api/images": (url: string) => (url.includes("chat_id=c1") ? page([image("c1")]) : page([A])) },
      { chatId: "c1" },
    );
    void s.studio.openStudio();
    s.studio.setStudioFilter("chat");
    await settle();
    expect(galleryUrls(s.calls)).toEqual(["/api/images?limit=48", "/api/images?limit=48&chat_id=c1"]);
    expect(s.studio.studioItems.value.map((it) => it.id)).toEqual(["c1"]);
    expect(s.studio.studioSelected.value?.id).toBe("c1");
  });

  it("shows a gallery failure and loads again on retry", async () => {
    const s = bench({ "GET /api/images": [json({ detail: "x" }, 500), page([B])] });
    void s.studio.openStudio();
    await settle();
    expect(s.studio.studioError.value).toBe(t("studio:gallery.unavailable"));
    expect(s.studio.studioItems.value).toEqual([]);
    await s.studio.loadMoreStudio();
    expect(s.studio.studioError.value).toBe("");
    expect(s.studio.studioItems.value.map((it) => it.id)).toEqual(["b"]);
  });

  it("skips expired and deleted images when stepping", async () => {
    const s = bench({ "GET /api/images": page([B, C, image("d")]) });
    void s.studio.openStudio();
    await settle();
    s.cells["c"] = "expired";
    s.studio.stepStudio(1);
    expect(s.studio.studioSelected.value?.id).toBe("d");
    expect(s.studio.studioPosition.value).toEqual({ index: 1, count: 2 });
    s.studio.stepStudio(1);
    expect(s.studio.studioSelected.value?.id).toBe("d");
    s.studio.markStudioExpired("d");
    expect(s.studio.studioSelected.value).toBeNull();
  });
});

describe("Studio deletion", () => {
  it("asks in the shared window, then deletes the original with its versions", async () => {
    const s = bench({
      "GET /api/images": page([A, B, C], null, 7),
      "/api/images/a/versions": VERSIONS,
      "DELETE /api/images/a": json({ ok: true }),
    });
    void s.studio.openStudio();
    await settle();
    await s.studio.deleteStudioImage(A);
    expect(s.confirmations).toEqual(["Supprimer cette image ?"]);
    expect(s.calls.filter((c) => c.init?.method === "DELETE").map((c) => c.url)).toEqual(["/api/images/a"]);
    expect(s.studio.studioItems.value.map((it) => it.id)).toEqual(["b", "c"]);
    expect(s.studio.studioTotal.value).toBe(4);
    expect(s.studio.studioSelected.value?.id).toBe("b");
    expect(s.toasts.at(-1)).toEqual([t("studio:panel.deleted"), undefined]);
  });

  it("nothing is deleted when the window is cancelled", async () => {
    const s = bench({ "GET /api/images": page([B]) }, { confirm: false });
    void s.studio.openStudio();
    await settle();
    await s.studio.deleteStudioImage(B);
    expect(s.calls.some((c) => c.init?.method === "DELETE")).toBe(false);
    expect(s.studio.studioItems.value.map((it) => it.id)).toEqual(["b"]);
  });

  it("keeps the image and says so when the deletion fails", async () => {
    const s = bench({ "GET /api/images": page([B]), "DELETE /api/images/b": json({ detail: "x" }, 500) });
    void s.studio.openStudio();
    await settle();
    await s.studio.deleteStudioImage(B);
    expect(s.studio.studioItems.value.map((it) => it.id)).toEqual(["b"]);
    expect(s.toasts.at(-1)).toEqual([t("images:toasts.delete_failed"), "error"]);
  });

  it("deletes a version: the original stays with one version less", async () => {
    const s = bench({
      "GET /api/images": page([A], null, 3),
      "/api/images/a/versions": VERSIONS,
      "DELETE /api/images/a1": json({ ok: true }),
    });
    void s.studio.openStudio();
    await settle();
    s.studio.showStudioVersion("a1");
    const version = s.studio.studioShown.value;
    expect(version?.id).toBe("a1");
    if (!version) return;
    await s.studio.deleteStudioImage(version);
    expect(s.confirmations).toEqual(["Supprimer cette version ?"]);
    expect(s.studio.studioVersions.value.map((v) => v.id)).toEqual(["a", "a2"]);
    expect(s.studio.studioSelected.value?.versions).toBe(1);
    expect(s.studio.studioShown.value?.id).toBe("a");
    expect(s.studio.studioTotal.value).toBe(2);
  });
});

describe("Studio imports", () => {
  it("sends the files one by one; a refused one keeps its reason", async () => {
    const imported = image("n1", { source: "imported", chat_id: null, prompt: "" });
    const s = bench({
      "GET /api/images": page([B], null, 1),
      "POST /api/images": [json(imported), json({ detail: "Image too large" }, 413)],
    });
    void s.studio.openStudio();
    await settle();
    await s.studio.importStudioFiles([
      new File(["gif"], "anim.gif", { type: "image/gif" }),
      new File(["png"], "ok.png", { type: "image/png" }),
      new File(["png"], "big.png", { type: "image/png" }),
    ]);
    const posts = s.calls.filter((c) => c.init?.method === "POST");
    expect(posts).toHaveLength(2);
    expect(JSON.parse(String(posts[0]?.init?.body))).toEqual({ image: "data:image/png;base64,cG5n" });
    expect(s.studio.studioImports.value.map((e) => [e.name, e.state, e.error])).toEqual([
      ["anim.gif", "failed", t("studio:page.import_type")],
      ["big.png", "failed", "Image too large"],
    ]);
    expect(s.studio.studioItems.value.map((it) => it.id)).toEqual(["n1", "b"]);
    expect(s.studio.studioTotal.value).toBe(2);
    expect(s.toasts.at(-1)?.[0]).toBe(t("studio:page.imported", { count: 1 }));
    s.studio.dismissStudioImports();
    expect(s.studio.studioImports.value).toEqual([]);
  });
});

describe("Studio editing space", () => {
  it("opens only with a ready engine", async () => {
    const s = bench({
      "/api/image/status": json({ ready: false, available: false }),
      "GET /api/images": page([B]),
    });
    void s.studio.openStudio();
    await settle();
    s.studio.openStudioEditor(B);
    expect(s.studio.studioEditing.value).toBeNull();
    expect(s.studio.studioCanEdit.value).toBe(false);
  });

  it("hides the AI edit when the engine cannot edit", async () => {
    const s = bench({ "/api/image/status": json(readyStatus(false)), "GET /api/images": page([B]) });
    void s.studio.openStudio();
    await settle();
    expect([s.studio.studioCanEdit.value, s.studio.studioCanEditWithAi.value]).toEqual([true, false]);
  });

  it("lists a saved version under its original and shows it", async () => {
    const saved = image("a3", { parent_id: "a", source: "edited" });
    const s = bench({
      "GET /api/images": page([B, A], null, 4),
      "/api/images/a/versions": json({
        original: { ...A, versions: 3 },
        versions: [image("a1"), image("a2"), saved],
      }),
    });
    void s.studio.openStudio();
    await settle();
    s.studio.openStudioEditor(A, "instruction");
    expect(s.studio.studioEditing.value).toEqual({ image: A, tool: "instruction" });
    s.studio.studioEditorSaved(saved);
    await settle();
    expect(s.studio.studioTotal.value).toBe(5);
    expect(s.studio.studioSelected.value?.id).toBe("a");
    expect(s.studio.studioSelected.value?.versions).toBe(3);
    expect(s.studio.studioShown.value?.id).toBe("a3");
    s.studio.closeStudioEditor();
    expect(s.studio.studioEditing.value).toBeNull();
  });
});

describe("Studio Escape and chat links", () => {
  it("leaves the editing space to itself, then returns to the chat", async () => {
    const s = bench({ "GET /api/images": page([A, B]), "/api/images/a/versions": VERSIONS });
    void s.studio.openStudio();
    await settle();
    s.studio.openStudioEditor(B);
    expect(s.studio.studioEscape()).toBe(false);
    let handled = 0;
    const release = s.studio.studioEditorHost.attach({
      dirty: false,
      escape: () => ++handled > 0,
      requestLeave: () => Promise.resolve(true),
    });
    expect([s.studio.studioEscape(), handled]).toEqual([true, 1]);
    release();
    expect([s.studio.studioEscape(), handled]).toEqual([false, 1]);
    expect(s.currentView.value).toBe("studio");
    s.studio.closeStudioEditor();
    expect(s.studio.studioEscape()).toBe(true);
    expect(s.currentView.value).toBe("chat");
  });

  it("unsaved work waits behind another page; an image of a chat takes its place only once the user agrees", async () => {
    const s = bench({
      "GET /api/images": page([B]),
      "/api/images/b/versions": json({ original: B, versions: [] }),
    });
    void s.studio.openStudio();
    await settle();
    let agrees = false;
    const editor = { dirty: true, escape: () => true, requestLeave: () => Promise.resolve(agrees) };
    s.studio.openStudioEditor(A);
    const release = s.studio.studioEditorHost.attach(editor);
    s.currentView.value = "chat";
    expect(s.studio.studioEditorHost.isShown()).toBe(false);
    void s.studio.openStudio();
    expect(s.studio.studioEditing.value).toEqual({ image: A, tool: undefined });
    s.currentView.value = "chat";
    await s.studio.openStudioImage("b");
    expect([s.currentView.value, s.studio.studioEditing.value?.image.id]).toEqual(["studio", "a"]);
    agrees = true;
    editor.dirty = false;
    await s.studio.openStudioImage("b");
    expect(s.studio.studioEditing.value?.image.id).toBe("b");
    release();
    void s.studio.openStudio();
    expect(s.studio.studioEditing.value).toBeNull();
  });

  it("a status that cannot be read keeps the engine known, and the editing space with it", async () => {
    let up = true;
    const s = bench({
      "/api/image/status": () => (up ? json(readyStatus()) : json({ detail: "x" }, 500)),
      "GET /api/images": page([B]),
    });
    await s.studio.openStudio();
    const engine = s.studio.studioEngine.value;
    expect(engine).not.toBeNull();
    up = false;
    await s.studio.openStudio();
    expect(s.studio.studioEngine.value).toEqual(engine);
  });

  it("the count never passes the cap: the server removes as many of the oldest", async () => {
    const s = bench({ "GET /api/images": page([B, A], null, 50) });
    void s.studio.openStudio();
    await settle();
    s.studio.studioEditorSaved(image("a3", { parent_id: "a", source: "edited" }));
    expect(s.studio.studioTotal.value).toBe(50);
  });

  it("opens the conversation, copies and downloads", async () => {
    const s = bench({ "GET /api/images": page([B]) });
    void s.studio.openStudio();
    await settle();
    s.studio.openStudioConversation("c9");
    expect(s.currentView.value).toBe("chat");
    s.studio.copyStudioPrompt(B);
    s.studio.downloadStudioImage(B);
    expect(s.chatCalls).toEqual([
      ["loadChat", "c9"],
      ["copyImageText", "Prompt b"],
      ["downloadImage", "b", "Prompt b"],
    ]);
  });

  it("an image of a chat opens in the editor; one that is gone is said so, on the gallery", async () => {
    const original = image("o", { versions: 1 });
    const version = image("v", { parent_id: "o" });
    const s = bench({
      "GET /api/images": page([B]),
      "/api/images/v/versions": json({ original, versions: [version] }),
      "/api/images/gone/versions": json({ detail: "x" }, 404),
    });
    await s.studio.openStudioImage("v");
    expect(s.currentView.value).toBe("studio");
    expect(s.studio.studioEditing.value).toMatchObject({ image: { id: "v" }, tool: "instruction" });
    s.studio.closeStudio();
    await s.studio.openStudioImage("gone");
    expect([s.currentView.value, s.studio.studioEditing.value]).toEqual(["studio", null]);
    expect(s.toasts.at(-1)?.[1]).toBe("error");
  });
});
