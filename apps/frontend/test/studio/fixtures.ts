// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/fixtures.ts — Studio test bench: stored images, a ready engine, the module over a fake HTTP client and a fake chat. */
import { reactive, ref } from "vue";
import type { ImageStatusResponse, StoredImage } from "@elpis/contracts";

import { createImagesApi } from "../../src/features/images/api";
import { createStudio } from "../../src/features/studio/studio";
import type { StudioChat } from "../../src/features/studio/studio";
import { faireClient, json } from "../aides";

export function image(id: string, extra: Partial<StoredImage> = {}): StoredImage {
  return {
    id,
    url: `/api/images/${id}`,
    thumb_url: `/api/images/${id}/thumb`,
    width: 1024,
    height: 768,
    mime: "image/png",
    seed: 42,
    chat_id: "c1",
    prompt: `Prompt ${id}`,
    model: "flux-klein",
    created_at: 1765000000,
    source: "generated",
    parent_id: null,
    versions: 0,
    ...extra,
  };
}

export function readyStatus(edit = true): ImageStatusResponse {
  return {
    ready: true,
    available: true,
    tool_enabled: true,
    provider: "sdcpp",
    model: "flux-klein",
    ratios: ["1:1"],
    sides: [1024],
    default_side: 1024,
    max_side: 1024,
    step: 64,
    max_n: 4,
    size_policy: "free",
    sizes: [],
    features: { seed: true, negative: false, steps: true, strength: true, edit, mask: edit },
    enhance_enabled: false,
    video: null,
    keep_per_user: 50,
    prefs: { ratio: "1:1", side: 1024, n: 1, enhance: false },
    stored: 3,
  };
}

export const page = (items: StoredImage[], next: number | null = null, total = items.length) =>
  json({ items, next_before: next, total, keep: 50 });

/** The root's shared menu, closed, for the pages whose test does not open it. */
export const closedMenu = () => ({
  contextMenu: ref({ isOpen: false, type: "", item: null }),
  openContextMenu: () => undefined,
  handleContextAction: () => undefined,
});

type Routes = Parameters<typeof faireClient>[0];

/** The Studio module over `routes`; the fake chat records its calls and holds the shared cell states. */
export function bench(routes: Routes, options: { chatId?: string | null; confirm?: boolean } = {}) {
  const client = faireClient({
    "/api/image/status": json(readyStatus()),
    "PUT /api/settings": json({ ok: true }),
    ...routes,
  });
  const currentView = ref("chat");
  const currentChatId = ref<string | null>(options.chatId ?? null);
  const settings = ref<{ image_prefs?: unknown }>({});
  const toasts: Array<[string, string | undefined]> = [];
  const confirmations: string[] = [];
  const calls: unknown[][] = [];
  const cells = reactive<Record<string, string>>({});
  const chat: StudioChat = {
    selectedModel: ref("qwen"),
    selectedModelLabel: ref("Qwen 4"),
    selectedConnector: ref("7"),
    loadChat: (id) => {
      calls.push(["loadChat", id]);
      return Promise.resolve();
    },
    copyImageText: (value) => {
      calls.push(["copyImageText", value]);
      return Promise.resolve();
    },
    downloadImage: (img, prompt) => void calls.push(["downloadImage", img.id, prompt]),
    imageCellState: (id) => cells[id] ?? "",
    markImageExpired: (id) => {
      cells[id] = "expired";
    },
  };
  const studio = createStudio(
    createImagesApi(client.http),
    { currentView, currentChatId, settings },
    {
      http: client.http,
      openConfirm: (title) => {
        confirmations.push(title);
        return Promise.resolve(options.confirm ?? true);
      },
      showToast: (message, type) => void toasts.push([message, type]),
      chat: () => chat,
    },
  );
  return {
    studio,
    settings,
    calls: client.appels,
    chatCalls: calls,
    currentView,
    currentChatId,
    toasts,
    confirmations,
    cells,
  };
}

/** Lets the pending fetches and their reads settle. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
