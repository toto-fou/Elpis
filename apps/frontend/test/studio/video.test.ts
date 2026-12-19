// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/video.test.ts — videos of the Studio: the request of the bar, the job followed by polling and found again, its end, stop and failures, a video started from an image, the player and the actions of the panel. */
import { nextTick, proxyRefs, ref } from "vue";
import type { StoredImage } from "@elpis/contracts";
import type { InjectionKey } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import StudioPage from "../../src/components/studio/StudioPage.vue";
import { STUDIO_KEY } from "../../src/features/studio/domain";
import { clock, createVideoJob } from "../../src/features/studio/video";
import { json } from "../aides";
import { demonter, monter } from "../chat/page/montage";
import { bench, closedMenu, image, page, readyStatus } from "./fixtures";

const ENGINE = {
  ratios: ["1:1", "16:9", "9:16"],
  sides: [512, 768, 1024, 1280],
  default_side: 768,
  max_side: 1280,
  step: 64,
  max_seconds: 5,
  start_image: true,
};
const status = (video: object | null = ENGINE): Response =>
  json({ ...readyStatus(), enhance_enabled: true, video });
const PHOTO = image("photo", { prompt: "a red car", width: 1200, height: 800 });
const VIDEO = image("film", {
  prompt: "waves",
  mime: "video/webm",
  width: 768,
  height: 448,
  seconds: 2.04,
  chat_id: null,
});

const job = (state: object, elapsed_s = 3): Response => json({ job: { prompt: "waves", elapsed_s, state } });
const RUNNING = { event: "progress", status: "generating", pct: null };
const done = (...images: StoredImage[]): object => ({ event: "done", images });
const NONE = json({ job: null });

type Routes = Parameters<typeof bench>[0];
/** Lets pending answers through without moving the polling clock. */
const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
  await nextTick();
};
const tick = (ms = 2000): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

async function open(routes: Routes = {}) {
  const s = bench({
    "/api/image/status": status(),
    "GET /api/images": page([PHOTO]),
    "GET /api/images/video": NONE,
    ...routes,
  });
  await s.studio.openStudio();
  await flush();
  return { ...s, bar: s.studio.studioCreation };
}
const sent = (s: Awaited<ReturnType<typeof open>>, method: string): unknown[] =>
  s.calls
    .filter((c) => c.url === "/api/images/video" && (c.init?.method ?? "GET") === method)
    .map((c) => (c.init?.body ? (JSON.parse(String(c.init.body)) as unknown) : null));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  demonter();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a video from the bar", () => {
  it("its format is its own: the images' one and the account's preference stay", async () => {
    const s = await open();
    s.bar.chooseRatio("1:1");
    await tick(700);
    const before = s.settings.value.image_prefs;
    s.bar.chooseKind("video");
    expect(s.bar.ratio).toBe("1:1");
    s.bar.chooseRatio("16:9");
    s.bar.flip();
    expect(s.bar.ratio).toBe("9:16");
    expect(s.settings.value.image_prefs).toBe(before);
    s.bar.chooseKind("image");
    expect(s.bar.ratio).toBe("1:1");
  });

  it("the page opened twice before the first answer follows the job once", async () => {
    const s = await open({
      "GET /api/images/video": [NONE, job(RUNNING), job(RUNNING), job(done(VIDEO)), NONE],
    });
    const { videoJob } = s.studio.studioCreation;
    await Promise.all([videoJob.resume(), videoJob.resume()]);
    const asked = sent(s, "GET").length;
    await tick();
    expect(sent(s, "GET")).toHaveLength(asked + 1);
    await tick(6000);
    expect([sent(s, "GET").length, s.bar.error]).toEqual([asked + 1, ""]);
    expect(s.studio.studioItems.value.filter((it) => it.id === "film")).toHaveLength(1);
  });

  it("sent with its own size and duration, followed until it lands first in the gallery", async () => {
    const s = await open({
      "POST /api/images/video": job({ event: "queued", position: 1 }, 0),
      "GET /api/images/video": [NONE, job(RUNNING, 62), job(done(VIDEO))],
    });
    s.bar.chooseKind("video");
    s.bar.chooseRatio("16:9");
    s.bar.seconds = 3;
    s.bar.text = "waves";
    await s.bar.start();
    expect(sent(s, "POST")).toEqual([{ prompt: "waves", size: "768x448", seconds: 3 }]);
    expect(s.bar.videoJob.phase).toEqual({ phase: "queued", position: 1 });
    await tick();
    expect([s.bar.videoJob.phase, s.bar.videoJob.elapsed]).toEqual([{ phase: "running", percent: null }, 62]);
    await tick();
    expect(s.bar.videoJob.phase).toBeNull();
    expect(s.studio.studioItems.value.map((i) => i.id)).toEqual(["film", "photo"]);
    expect([s.studio.studioSelected.value?.id, s.bar.text]).toEqual(["film", ""]);
    const polls = sent(s, "GET").length;
    await tick(10_000);
    expect(sent(s, "GET")).toHaveLength(polls);
  });

  it("seed, steps and what to avoid are the video engine's, whatever the image engine takes", async () => {
    const none = { seed: false, negative: false, steps: false, strength: false, edit: true, mask: true };
    const s = await open({
      "/api/image/status": json({ ...readyStatus(), features: none, video: ENGINE }),
      "POST /api/images/video": job(RUNNING),
    });
    s.bar.seed = 7;
    s.bar.steps = 20;
    s.bar.negative = "blur";
    s.bar.chooseKind("video");
    s.bar.text = "waves";
    await s.bar.start();
    expect(sent(s, "POST")).toMatchObject([{ seed: 7, steps: 20, negative_prompt: "blur" }]);
  });

  it("images can be created while it runs, and its side does not become the preference of images", async () => {
    const s = await open({
      "POST /api/images/video": job(RUNNING),
      "GET /api/images/video": job(RUNNING),
    });
    s.bar.chooseKind("video");
    s.bar.chooseSide(512);
    s.bar.text = "waves";
    await s.bar.start();
    expect(s.bar.running).toBe(true);
    s.bar.chooseKind("image");
    s.bar.text = "a fox";
    expect([s.bar.running, s.bar.canStart, s.bar.side]).toEqual([false, true, 1024]);
    await tick(700);
    expect(s.calls.some((c) => c.url === "/api/settings" && String(c.init?.body).includes("512"))).toBe(
      false,
    );
  });

  it("found again when the page opens; a failed poll is tried again", async () => {
    const s = await open({
      "GET /api/images/video": [job(RUNNING, 40), json({ detail: "x" }, 502), job(done(VIDEO))],
    });
    expect(s.bar.videoJob.phase).toEqual({ phase: "running", percent: null });
    await tick();
    expect(s.bar.videoJob.phase).not.toBeNull();
    s.studio.closeStudio();
    await tick();
    expect(s.toasts.map(([m]) => m)).toEqual(["Vidéo créée dans le Studio"]);
  });

  it("stop asks the server and gives the text back; nothing is polled afterwards", async () => {
    const s = await open({
      "POST /api/images/video": job(RUNNING),
      "DELETE /api/images/video": NONE,
    });
    s.bar.chooseKind("video");
    s.bar.text = "waves";
    await s.bar.start();
    expect(s.bar.text).toBe("");
    s.bar.stop("video");
    await flush();
    expect([sent(s, "DELETE").length, s.bar.running, s.bar.text, s.bar.error]).toEqual([
      1,
      false,
      "waves",
      "",
    ]);
    const polls = sent(s, "GET").length;
    await tick(10_000);
    expect(sent(s, "GET")).toHaveLength(polls);
  });

  it("stopped before the server answered the start: the stop waits for it, and a new start waits for the stop", async () => {
    const order: string[] = [];
    let answer = (): void => undefined;
    const held = new Promise<void>((r) => (answer = r));
    const http = {
      request: async (_url: string, init: { method: string }) => {
        order.push(init.method);
        if (order.length === 1) await held;
        return { type: "ok", value: { job: null } };
      },
    } as unknown as Parameters<typeof createVideoJob>[0]["http"];
    const video = createVideoJob({ http, onDone: () => undefined, onFailed: () => undefined });
    const body = { prompt: "waves", size: "512x512", seconds: 2 };
    void video.start(body);
    void video.stop();
    void video.start(body);
    await flush();
    expect(order).toEqual(["POST"]);
    answer();
    await flush();
    expect(order).toEqual(["POST", "DELETE", "POST"]);
  });

  it("a refusal, an engine failure and a server restart are told, the text given back", async () => {
    const s = await open({
      "POST /api/images/video": [
        json({ detail: { code: "busy", message: "Already one." } }, 409),
        job({ event: "error", message: "The engine could not generate the video." }),
        job(RUNNING),
      ],
      "GET /api/images/video": NONE,
    });
    s.bar.chooseKind("video");
    s.bar.text = "waves";
    await s.bar.start();
    expect(s.bar.error).toContain("Already one.");
    await s.bar.start();
    expect(s.bar.error).toBe("The engine could not generate the video.");
    await s.bar.start();
    await tick();
    expect([s.bar.error, s.bar.text]).toEqual(["Vidéo interrompue : le serveur a redémarré.", "waves"]);
  });

  it("signing out stops following it, not the job", async () => {
    const s = await open({ "POST /api/images/video": job(RUNNING), "GET /api/images/video": job(RUNNING) });
    s.bar.chooseKind("video");
    s.bar.text = "waves";
    await s.bar.start();
    s.studio.resetStudioOnLogout();
    const polls = sent(s, "GET").length;
    await tick(10_000);
    expect([sent(s, "GET").length, sent(s, "DELETE").length, s.bar.kind, s.bar.text]).toEqual([
      polls,
      0,
      "image",
      "",
    ]);
  });
});

describe("from an image, and back in the bar", () => {
  it("the video takes the image's format, at the side chosen", async () => {
    const s = await open({ "POST /api/images/video": job(done(VIDEO)) });
    s.bar.animate(PHOTO);
    expect([s.bar.kind, s.bar.size]).toEqual(["video", { w: 768, h: 512 }]);
    s.bar.chooseSide(512);
    s.bar.text = "it drives off";
    s.bar.toggleEnhance();
    const run = s.bar.start();
    expect([s.bar.text, s.bar.startImage]).toEqual(["", null]);
    await run;
    expect(sent(s, "POST")).toEqual([
      {
        prompt: "it drives off",
        size: "512x320",
        seconds: 2,
        start_image: "photo",
        enhance: { model: "qwen", connector_id: "7" },
      },
    ]);
  });

  it("a refused video gives back its movement and its start image", async () => {
    const s = await open({ "POST /api/images/video": json({ detail: "x" }, 500) });
    s.bar.animate(PHOTO);
    s.bar.text = "it drives off";
    await s.bar.start();
    expect([s.bar.text, s.bar.startImage?.id, s.bar.kind]).toEqual(["it drives off", "photo", "video"]);
  });

  it("a session that ends at the launch gives the text back without a message", async () => {
    const s = await open({ "POST /api/images/video": json({ detail: "Session expired" }, 401) });
    s.bar.chooseKind("video");
    s.bar.text = "waves";
    await s.bar.start();
    expect([s.bar.text, s.bar.error, s.bar.running]).toEqual(["waves", "", false]);
  });

  it("Reuse brings a video back with its duration, its size and its start image", async () => {
    const s = await open();
    s.bar.reuse({ ...VIDEO, seconds: 4.04, start_image: "photo" });
    expect([s.bar.kind, s.bar.text, s.bar.seconds, s.bar.startImage?.id]).toEqual([
      "video",
      "waves",
      4,
      "photo",
    ]);
    s.bar.reuse(VIDEO);
    expect([s.bar.startImage, s.bar.size]).toEqual([null, { w: 768, h: 448 }]);
    s.bar.reuse(PHOTO);
    expect(s.bar.kind).toBe("image");
  });
});

describe("videos on the page", () => {
  async function show(routes: Routes) {
    const s = await open(routes);
    const d = proxyRefs({
      ...s.studio,
      currentView: s.currentView,
      currentChatId: s.currentChatId,
      currentChatTitle: ref(""),
      chats: ref([]),
      imgZoom: ref<string | null>(null),
      ...closedMenu(),
    });
    const host = monter(StudioPage, [[STUDIO_KEY as InjectionKey<object>, d]]);
    await flush();
    return { s, host };
  }
  const click = async (host: HTMLElement, selector: string): Promise<void> => {
    host.querySelector<HTMLButtonElement>(selector)?.click();
    await flush();
  };

  it("a video: its first image and duration in the gallery, a player in the panel, no edit", async () => {
    const { host } = await show({ "GET /api/images": page([{ ...VIDEO, start_image: "photo" }, PHOTO]) });
    const cell = host.querySelector('[data-studio-cell="film"]');
    expect(cell?.querySelector("video")?.getAttribute("src")).toBe("/api/images/film#t=0.1");
    expect(cell?.querySelector("[data-studio-video-badge]")?.textContent?.trim()).toBe("0:02");
    expect(host.querySelector("[data-studio-player]")?.getAttribute("src")).toBe("/api/images/film");
    expect(host.querySelector("[data-studio-edit]")).toBeNull();
    expect(host.querySelector("[data-studio-animate]")).toBeNull();
    await click(host, "[data-studio-start-image]");
    expect(host.querySelector("[data-studio-shown]")?.getAttribute("data-studio-shown")).toBe("photo");
  });

  it("Animate puts the image in the bar, which then asks for the movement; the panel tells the time taken", async () => {
    const { host } = await show({
      "POST /api/images/video": job(RUNNING, 75),
      "GET /api/images/video": [NONE, job(RUNNING, 77)],
    });
    expect(host.querySelector("[data-studio-create-seconds]")).toBeNull();
    await click(host, "[data-studio-animate]");
    const field = host.querySelector<HTMLTextAreaElement>("[data-studio-create-text]");
    expect([field?.placeholder, document.activeElement === field]).toEqual(["Décrivez le mouvement", true]);
    expect(host.querySelector("[data-studio-create-start-image]")).not.toBeNull();
    expect(host.querySelector("[data-studio-create-format]")).toBeNull();
    if (!field) throw new Error("no description field");
    field.value = "it drives off";
    field.dispatchEvent(new Event("input"));
    await flush();
    await click(host, "[data-studio-create-start]");
    expect(host.querySelector("[data-studio-creating-time]")?.textContent).toBe("1:15");
    expect(host.querySelector("[data-studio-create-start-image]")).toBeNull();
    expect(host.querySelector("[data-studio-create-format]")).not.toBeNull();
  });

  it("no video engine: neither the choice nor Animate", async () => {
    const { host } = await show({ "/api/image/status": status(null) });
    expect(host.querySelector("[data-studio-create-kind]")).toBeNull();
    expect(host.querySelector("[data-studio-animate]")).toBeNull();
  });

  it("durations read as minutes and seconds", () => {
    expect([clock(2.04), clock(75), clock(-1)]).toEqual(["0:02", "1:15", "0:00"]);
  });
});
