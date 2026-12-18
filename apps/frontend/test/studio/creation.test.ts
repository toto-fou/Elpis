// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/creation.test.ts — creation bar: the request sent, waiting cells and phases, images put in the gallery, failures and stop, account preferences, reuse of an image, recent prompts. */
import { nextTick, proxyRefs, ref } from "vue";
import type { ImageStatusResponse, StoredImage } from "@elpis/contracts";
import type { InjectionKey } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import StudioPage from "../../src/components/studio/StudioPage.vue";
import { STUDIO_KEY } from "../../src/features/studio/domain";
import { json } from "../aides";
import { demonter, monter } from "../chat/page/montage";
import { ndjson } from "./editor/fixtures";
import { bench, image, page, readyStatus, settle } from "./fixtures";

const OLD = image("old", { prompt: "a red car" });
const made = (id: string, extra: Partial<StoredImage> = {}): StoredImage =>
  image(id, { chat_id: null, prompt: "a lighthouse", ...extra });
const line = (event: object): string => JSON.stringify(event);
const DONE = (...images: StoredImage[]): string => line({ event: "done", images });

const status = (extra: object = {}): Response =>
  json({
    ...(readyStatus() as Extract<ImageStatusResponse, { ready: true }>),
    ratios: ["1:1", "4:3", "3:4", "16:9", "9:16"],
    sides: [512, 1024],
    enhance_enabled: true,
    prefs: { ratio: "16:9", side: 1024, n: 2, enhance: true },
    ...extra,
  });

type Routes = Parameters<typeof bench>[0];

async function open(routes: Routes = {}, options: Parameters<typeof bench>[1] = {}) {
  const s = bench({ "/api/image/status": status(), "GET /api/images": page([OLD]), ...routes }, options);
  await s.studio.openStudio();
  await settle();
  return { ...s, bar: s.studio.studioCreation };
}

const sent = (s: { calls: { url: string; init?: RequestInit | undefined }[] }): unknown[] =>
  s.calls.filter((c) => c.url === "/api/images/generate").map((c) => JSON.parse(String(c.init?.body)));
const saved = (s: { calls: { url: string; init?: RequestInit | undefined }[] }): unknown[] =>
  s.calls.filter((c) => c.url === "/api/settings").map((c) => JSON.parse(String(c.init?.body)));

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(() => {
  demonter();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("creation", () => {
  it("sends the description with the account's preferences and the chat's model; the images open the gallery", async () => {
    const s = await open({
      "POST /api/images/generate": ndjson([
        line({ event: "progress", status: "enhancing", pct: null }),
        line({ event: "progress", status: "generating", pct: 40 }),
        DONE(made("n1", { revised_prompt: "A lighthouse in a storm" }), made("n2")),
      ]),
    });
    s.bar.text = "  a lighthouse ";
    expect([s.bar.formatLabel, s.bar.size]).toEqual(["16:9", { w: 1024, h: 576 }]);
    await s.bar.start();
    expect(sent(s)).toEqual([
      {
        prompt: "a lighthouse",
        size: "1024x576",
        n: 2,
        enhance: { model: "qwen", connector_id: "7" },
      },
    ]);
    expect(s.studio.studioItems.value.map((i) => i.id)).toEqual(["n1", "n2", "old"]);
    expect([s.studio.studioSelected.value?.id, s.studio.studioTotal.value]).toEqual(["n1", 3]);
    expect([s.bar.text, s.bar.running, s.bar.error, s.toasts]).toEqual(["", false, "", []]);
  });

  it("options: seed, steps and free dimensions only when typed and offered", async () => {
    const s = await open({ "POST /api/images/generate": ndjson([DONE(made("n1"))]) });
    s.bar.toggleEnhance();
    s.bar.chooseCount(1);
    s.bar.toggleCustom();
    s.bar.custom = { w: 700, h: 5000 };
    s.bar.seed = 42;
    s.bar.negative = "blur";
    s.bar.text = "a fox";
    await s.bar.start();
    expect(sent(s)).toEqual([{ prompt: "a fox", size: "704x1024", n: 1, seed: 42 }]);
  });

  it("a failure is shown and keeps the text; the main model not answering is said", async () => {
    const s = await open({
      "POST /api/images/generate": [
        ndjson([line({ event: "error", message: "Engine busy." })]),
        ndjson([DONE(made("n1"))]),
      ],
    });
    s.bar.text = "a fox";
    await s.bar.start();
    expect([s.bar.error, s.bar.text, s.bar.running]).toEqual(["Engine busy.", "a fox", false]);
    await s.bar.start();
    expect([s.bar.error, s.bar.text]).toEqual(["", ""]);
    expect(s.toasts.map(([m]) => m)).toEqual(["Description non enrichie : envoyée telle quelle."]);
  });

  it("stop ends quietly; a creation finished with the page closed is said by a toast", async () => {
    const s = await open({
      "POST /api/images/generate": [
        (_url: string, init?: RequestInit) =>
          ndjson([line({ event: "queued", position: 2 })], init?.signal, true),
        ndjson([DONE(made("n1", { revised_prompt: "x" }))]),
      ],
    });
    s.bar.text = "a fox";
    const run = s.bar.start();
    await settle();
    expect(s.bar.phase).toEqual({ phase: "queued", position: 2 });
    s.bar.stop();
    await run;
    expect([s.bar.running, s.bar.error, s.bar.text]).toEqual([false, "", "a fox"]);
    const second = s.bar.start();
    s.studio.closeStudio();
    await second;
    expect(s.toasts.map(([m]) => m)).toEqual(["1 image créée dans le Studio"]);
  });

  it("filtered on this chat, the gallery goes back to all the images, where the new ones land", async () => {
    const s = await open(
      { "POST /api/images/generate": ndjson([DONE(made("n1", { revised_prompt: "x" }))]) },
      { chatId: "c1" },
    );
    s.studio.setStudioFilter("chat");
    await settle();
    s.bar.text = "a fox";
    await s.bar.start();
    expect(s.studio.studioFilter.value).toBe("all");
    expect(s.studio.studioItems.value[0]?.id).toBe("n1");
  });

  it("signing out stops the creation and leaves nothing to the next account", async () => {
    const s = await open({
      "POST /api/images/generate": (_url: string, init?: RequestInit) =>
        ndjson([line({ event: "queued", position: 1 })], init?.signal, true),
    });
    s.bar.text = "a private idea";
    s.bar.negative = "blur";
    s.bar.chooseSide(512);
    const run = s.bar.start();
    await settle();
    s.studio.resetStudioOnLogout();
    await run;
    expect([s.bar.text, s.bar.negative, s.bar.running, s.studio.studioItems.value]).toEqual([
      "",
      "",
      false,
      [],
    ]);
    expect(s.studio.studioRecentPrompts.value).toEqual([]);
  });
});

describe("options of the bar", () => {
  it("changes become the account's preferences, saved once; reopening the page does not undo one on its way", async () => {
    const s = await open();
    vi.useFakeTimers();
    s.bar.chooseRatio("4:3");
    s.bar.flip();
    s.bar.chooseSide(512);
    const prefs = { ratio: "3:4", side: 512, n: 2, enhance: true };
    expect(s.settings.value.image_prefs).toEqual(prefs);
    s.bar.applyPreferences();
    expect(s.bar.ratio).toBe("3:4");
    await vi.advanceTimersByTimeAsync(700);
    expect(saved(s)).toEqual([{ image_prefs: prefs }]);
  });

  it("an engine with fixed sizes offers them alone", async () => {
    const s = await open({
      "/api/image/status": status({ size_policy: "fixed", sizes: ["1024x1024", "1536x1024"] }),
      "POST /api/images/generate": ndjson([DONE(made("n1", { revised_prompt: "x" }))]),
    });
    expect([s.bar.fixedSizes, s.bar.fixedSize]).toEqual([["1024x1024", "1536x1024"], "1536x1024"]);
    s.bar.chooseFixedSize("1024x1024");
    expect([s.bar.ratio, s.bar.side]).toEqual(["1:1", 1024]);
    s.bar.text = "a fox";
    await s.bar.start();
    expect(sent(s)).toMatchObject([{ size: "1024x1024" }]);
  });

  it("reuse puts back the prompt and the format, or the exact size when no format gives it", async () => {
    const s = await open();
    s.bar.reuse(made("x", { width: 576, height: 1024 }));
    expect([s.bar.text, s.bar.ratio, s.bar.side, s.bar.custom]).toEqual(["a lighthouse", "9:16", 1024, null]);
    s.bar.reuse(made("y", { width: 700, height: 300 }));
    expect(s.bar.custom).toEqual({ w: 700, h: 300 });
  });

  it("recent prompts: those of the gallery, each once, the latest first", async () => {
    const s = await open({
      "GET /api/images": page([
        image("a", { prompt: "two" }),
        image("b", { prompt: "one" }),
        image("c", { prompt: "two" }),
        image("d", { prompt: "" }),
      ]),
    });
    expect(s.studio.studioRecentPrompts.value).toEqual(["two", "one"]);
  });
});

describe("the bar on the page", () => {
  it("typed and sent with Enter: one waiting cell per image, then the images", async () => {
    let finish = (): void => undefined;
    const ready = new Promise<void>((r) => (finish = r));
    const s = bench({
      "/api/image/status": status(),
      "GET /api/images": page([OLD]),
      "POST /api/images/generate": () =>
        new Response(
          new ReadableStream<Uint8Array>({
            async start(ctl) {
              const write = (l: string): void => ctl.enqueue(new TextEncoder().encode(`${l}\n`));
              write(line({ event: "progress", status: "generating", pct: 40 }));
              await ready;
              write(DONE(made("n1", { revised_prompt: "A lighthouse in a storm" }), made("n2")));
              ctl.close();
            },
          }),
          { status: 200, headers: { "content-type": "application/x-ndjson" } },
        ),
    });
    const d = proxyRefs({
      ...s.studio,
      currentView: s.currentView,
      currentChatId: s.currentChatId,
      currentChatTitle: ref(""),
      chats: ref([]),
      imgZoom: ref<string | null>(null),
    });
    await s.studio.openStudio();
    const host = monter(StudioPage, [[STUDIO_KEY as InjectionKey<object>, d]]);
    await settle();
    const enhance = host.querySelector("[data-studio-create-enhance]");
    expect([enhance?.textContent?.trim(), enhance?.getAttribute("aria-pressed")]).toEqual([
      "Enrichir · Qwen 4",
      "true",
    ]);
    const start = host.querySelector<HTMLButtonElement>("[data-studio-create-start]");
    expect(start?.disabled).toBe(true);
    const field = host.querySelector<HTMLTextAreaElement>("[data-studio-create-text]");
    if (!field) throw new Error("no description field");
    field.value = "a lighthouse";
    field.dispatchEvent(new Event("input"));
    await nextTick();
    expect(start?.disabled).toBe(false);
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, cancelable: true }));
    expect(sent(s)).toHaveLength(0);
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
    await settle();
    expect(host.querySelectorAll("[data-studio-creating]")).toHaveLength(2);
    expect(host.querySelector("[data-studio-creating]")?.textContent).toContain("Création en cours");
    expect(host.querySelector("[data-studio-create-stop]")).not.toBeNull();
    finish();
    await settle();
    expect(host.querySelectorAll("[data-studio-creating]")).toHaveLength(0);
    expect(host.querySelector("[data-studio-shown]")?.getAttribute("data-studio-shown")).toBe("n1");
    expect(host.querySelector("[data-studio-sent-prompt]")?.textContent).toContain("A lighthouse in a storm");
  });

  it("one popover at a time; Escape closes it before anything else, a press outside too", async () => {
    const s = await open();
    const d = proxyRefs({
      ...s.studio,
      currentView: s.currentView,
      currentChatId: s.currentChatId,
      currentChatTitle: ref(""),
      chats: ref([]),
      imgZoom: ref<string | null>(null),
    });
    const host = monter(StudioPage, [[STUDIO_KEY as InjectionKey<object>, d]]);
    await settle();
    const press = async (name: string): Promise<void> => {
      host.querySelector<HTMLButtonElement>(`[data-studio-create-${name}]`)?.click();
      await nextTick();
    };
    await press("format");
    expect(s.bar.menu).toBe("format");
    await press("recent");
    expect(s.bar.menu).toBe("recent");
    expect(s.studio.studioEscape()).toBe(true);
    expect([s.bar.menu, s.currentView.value]).toEqual(["", "studio"]);
    await press("advanced");
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(s.bar.menu).toBe("");
    await press("recent");
    host.querySelector<HTMLButtonElement>("[data-studio-recent-prompt]")?.click();
    expect([s.bar.text, s.bar.menu]).toEqual(["a red car", ""]);
  });
});
