// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/variant-view.ts — the picked AI variant seen at full size in the scene: each one fetched once while the results last, only the shown one kept decoded. */
import type { StoredImage } from "@elpis/contracts";
import { computed, ref, shallowRef, watch } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../../platform/http/client";
import type { ApiResult } from "../../../platform/http/result";
import type { DecodedImage } from "../../common/crop-dom";
import type { AiTool, createAiEdits } from "./ai";
import { fetchImageBytes } from "./api";
import { loadPicture } from "./picture";
import type { LoadedPicture } from "./picture";
import type { RetouchTool } from "./retouch";

interface ViewDeps {
  readonly http: HttpClient;
  readonly ai: ReturnType<typeof createAiEdits>;
  readonly tool: Readonly<Ref<RetouchTool | AiTool>>;
}

interface ShownVariant {
  readonly id: string;
  /** Rank among the results, from 0. */
  readonly index: number;
  readonly picture: DecodedImage;
}

export function createVariantView({ http, ai, tool }: ViewDeps) {
  const shown = shallowRef<ShownVariant | null>(null);
  /** The picked variant could not be read: the scene keeps the current image. */
  const error = ref("");
  /** Results left aside to draw the zone on the current image; a pick brings them back. */
  const aside = ref(false);
  const bytes = new Map<string, Promise<ApiResult<Blob>>>();

  const picked = computed(() => {
    const r = ai.run.value;
    return r.phase === "done" && r.tool === tool.value && !aside.value
      ? (r.variants[r.selected] ?? null)
      : null;
  });

  /** The variant's bytes, asked once while the results last. */
  function fetched(variant: StoredImage): Promise<ApiResult<Blob>> {
    const asked = bytes.get(variant.id) ?? fetchImageBytes(http, variant);
    bytes.set(variant.id, asked);
    return asked;
  }

  async function load(variant: StoredImage): Promise<LoadedPicture> {
    const loaded = await loadPicture(variant, fetched(variant));
    if (loaded.type !== "ok") bytes.delete(variant.id);
    return loaded;
  }

  // The previous variant stays until the next one is ready; a pick made meanwhile wins.
  watch(picked, async (variant) => {
    error.value = "";
    if (!variant) {
      shown.value = null;
      return;
    }
    const loaded = await load(variant);
    const r = ai.run.value;
    if (picked.value !== variant || r.phase !== "done") return;
    shown.value =
      loaded.type === "ok"
        ? { id: variant.id, index: r.variants.indexOf(variant), picture: loaded.picture }
        : null;
    if (loaded.type === "failed") error.value = loaded.message;
  });
  watch(ai.hasVariants, (has) => {
    if (has) return;
    bytes.clear();
    aside.value = false;
  });

  function pick(index: number): void {
    aside.value = false;
    ai.pick(index);
  }

  function setAside(): void {
    aside.value = ai.hasVariants.value;
  }

  return { shown, error, fetched, pick, setAside };
}
