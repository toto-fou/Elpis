// SPDX-License-Identifier: MIT
/** apps/frontend/test/images/images.test.ts — chat images: availability, engine status, preference helpers of Settings, Edit in the Studio, viewer, undoable deletion. */
import { createApp, h, nextTick, ref } from "vue";
import type { App, Ref } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ImageGrid from "../../src/components/images/ImageGrid.vue";
import type { ImageEngineStatus } from "../../src/features/images/api";
import { createImages } from "../../src/features/images/images";
import type { ImageSettings, ToastOptions } from "../../src/features/images/images";
import { t } from "../../src/platform/i18n";
import { STATUT } from "./fixtures";

function status(extra: Partial<ImageEngineStatus> = {}): ImageEngineStatus {
  return { ...(STATUT as unknown as ImageEngineStatus), ...extra };
}

interface Mounted {
  api: ReturnType<typeof createImages>;
  settings: Ref<ImageSettings>;
  toasts: Array<[string, string | undefined, ToastOptions | undefined]>;
  opened: string[];
  /** The `known` argument of each status call. */
  asked: (boolean | undefined)[];
}

function mountImages(
  st: ImageEngineStatus | null = status(),
  settings: ImageSettings = { image_ready: true, image_enabled: true },
): Mounted {
  const model = ref<ImageSettings>(settings);
  const toasts: Mounted["toasts"] = [];
  const opened: string[] = [];
  const asked: Mounted["asked"] = [];
  const fake: Parameters<typeof createImages>[0] = {
    status: (known) => {
      asked.push(known);
      return Promise.resolve(st);
    },
    delete: () => Promise.resolve("ok"),
  };
  const api = createImages(
    fake,
    { settings: model },
    {
      showToast: (m, k, o) => void toasts.push([m, k, o]),
      openInStudio: (id) => {
        opened.push(id);
        return Promise.resolve();
      },
    },
  );
  return { api, settings: model, toasts, opened, asked };
}

/** Turns the images on once the watcher has seen them off, so that the engine status is read. */
async function readStatus(m: Mounted): Promise<void> {
  m.settings.value = { ...m.settings.value, image_ready: false };
  await nextTick();
  m.settings.value = { ...m.settings.value, image_ready: true };
  await nextTick();
  await Promise.resolve();
}

let host: App | null = null;
afterEach(() => {
  host?.unmount();
  host = null;
  document.body.innerHTML = "";
});

describe("availability", () => {
  it("follows the Settings switch live, and Edit follows it", () => {
    const { api, settings } = mountImages();
    expect(api.imageAvailable.value).toBe(true);
    expect(api.imageCanEdit.value).toBe(true);
    settings.value = { ...settings.value, image_enabled: false };
    expect(api.imageAvailable.value).toBe(false);
    expect(api.imageCanEdit.value).toBe(false);
    settings.value = { image_ready: false, image_enabled: true };
    expect(api.imageAvailable.value).toBe(false);
  });
});

describe("engine status read by Settings", () => {
  it("is read when the images become ready, and bounds the choices offered", async () => {
    const m = mountImages(status({ max_side: 1536 }));
    expect(m.api.imageStatus.value).toBeNull();
    await readStatus(m);
    expect(m.asked).toEqual([true]);
    expect(m.api.imageStatus.value?.max_n).toBe(3);
    expect(m.api.imageMaxN.value).toBe(3);
    expect(m.api.imageSides.value).toEqual([512, 768, 1024, 1536]);
    expect(m.api.imageBaseRatios.value).toEqual(["1:1", "4:3", "3:2", "16:9"]);
    expect(m.api.imageFixedSizes.value).toEqual([]);
  });

  it("lists the fixed sizes only under the fixed policy", async () => {
    const m = mountImages(status({ size_policy: "fixed", sizes: ["1024x1024", "1536x1024"] }));
    await readStatus(m);
    expect(m.api.imageFixedSizes.value).toEqual(["1024x1024", "1536x1024"]);
  });
});

describe("preferences of the account in Settings", () => {
  it("setPrefRatio keeps the orientation, flipPrefRatio turns it", () => {
    const { api, settings } = mountImages(null, {
      image_ready: true,
      image_prefs: { ratio: "9:16", side: 1024, n: 2, enhance: true },
    });
    api.setPrefRatio("4:3");
    expect(settings.value.image_prefs).toEqual({ ratio: "3:4", side: 1024, n: 2, enhance: true });
    api.flipPrefRatio();
    expect(settings.value.image_prefs).toMatchObject({ ratio: "4:3" });
    api.setPrefRatio("1:1");
    api.flipPrefRatio();
    expect(settings.value.image_prefs).toMatchObject({ ratio: "1:1" });
  });

  it("starts from the engine's defaults when the account has no preferences yet", () => {
    const { api, settings } = mountImages(null);
    api.setPrefRatio("16:9");
    expect(settings.value.image_prefs).toEqual({ ratio: "16:9", side: 1024, n: 1, enhance: false });
  });
});

describe("Edit opens the Studio", () => {
  const items = [{ id: "ab12", url: "/api/images/ab12", thumb_url: "/api/images/ab12?thumb=1" }];

  function mountGrid(): HTMLElement {
    const el = document.createElement("div");
    document.body.appendChild(el);
    host = createApp({ render: () => h(ImageGrid, { items }) });
    host.mount(el);
    return el;
  }

  it("the Edit button of a grid image opens it in the Studio's editor", () => {
    const { opened } = mountImages();
    const el = mountGrid();
    el.querySelector<HTMLButtonElement>(`button[aria-label="${t("images:grid.edit_image")}"]`)?.click();
    expect(opened).toEqual(["ab12"]);
  });

  it("the grid offers Edit while images are available, whatever the chat is doing", async () => {
    const { settings } = mountImages();
    const el = mountGrid();
    const edit = `button[aria-label="${t("images:grid.edit_image")}"]`;
    expect(el.querySelector(edit)).not.toBeNull();
    settings.value = { ...settings.value, image_enabled: false };
    await nextTick();
    expect(el.querySelector(edit)).toBeNull();
  });

  it("the viewer's current image opens in the Studio's editor", () => {
    const { api, opened } = mountImages();
    api.openImageViewer([{ id: "v1" }, { id: "v2" }], 1);
    api.openImageInStudio(api.imageViewerCurrent.value);
    expect(opened).toEqual(["v2"]);
  });
});

describe("viewer and deletion", () => {
  it("the viewer finds the clicked image by id, even when an earlier one was removed", () => {
    const { api } = mountImages();
    const items = [
      { id: "a1", url: "/api/images/a1" },
      { id: "a2", url: "/api/images/a2" },
      { id: "a3", url: "/api/images/a3" },
    ];
    api.removeImage(items[0]);
    api.openImageViewer(items, 1);
    expect(api.imageViewerCurrent.value?.id).toBe("a2");
    api.closeImageViewer();
    api.openImageViewer(items, 2);
    expect(api.imageViewerCurrent.value?.id).toBe("a3");
  });

  it("file name uses the user's description, not the enriched one", () => {
    const { api } = mountImages();
    api.openImageViewer([{ id: "b1", seed: 7 }], 0, { prompt: "Un phare", revised: "A lighthouse at night" });
    expect(api.imageViewerNamePrompt.value).toBe("Un phare");
    expect(api.imageViewerPrompt.value).toBe("A lighthouse at night");
  });

  it("a pending deletion is shared for the unload send, and Cancel removes it", () => {
    const { api, toasts } = mountImages();
    api.removeImage({ id: "d1" });
    const pending = (window as unknown as { __elpisImageDeletes: Set<string> }).__elpisImageDeletes;
    expect(pending.has("d1")).toBe(true);
    expect(api.imageCellState("d1")).toBe("pending");
    toasts[toasts.length - 1]?.[2]?.onAction?.();
    expect(pending.has("d1")).toBe(false);
    expect(api.imageCellState("d1")).toBe("");
  });

  it("when the toast expires the deletion is sent, then the image is marked deleted", async () => {
    const { api, toasts } = mountImages();
    api.removeImage({ id: "d2" });
    await toasts[toasts.length - 1]?.[2]?.onExpire?.();
    expect(api.imageCellState("d2")).toBe("deleted");
  });
});
