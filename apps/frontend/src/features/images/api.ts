// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/images/api.ts — REST access to images, responses checked against the contract schemas. */
import { schemaReponseEtatImages, schemaReponseGalerieImages } from "@elpis/contracts";
import type { ImageGeneree } from "@elpis/contracts";

import type { HttpClient } from "../../platform/http/client";
import type { ImagePreferences } from "./formats";

/** Engine status, all fields optional except `ready` and `available`. */
export interface ImageEngineStatus {
  ready: boolean;
  available: boolean;
  tool_enabled?: boolean;
  provider?: string;
  model?: string;
  ratios?: string[];
  sides?: number[];
  default_side?: number;
  max_side?: number;
  step?: number;
  max_n?: number;
  size_policy?: string;
  sizes?: unknown[];
  features?: { seed?: boolean; negative?: boolean; steps?: boolean; strength?: boolean; edit?: boolean };
  enhance_enabled?: boolean;
  keep_per_user?: number;
  prefs?: ImagePreferences;
  stored?: number;
}

export interface GalleryPage {
  items: ImageGeneree[];
  next_before: number | null;
  total: number;
  keep: number;
}

type DeleteResult = "ok" | "absente" | "echec";

export interface ApiImages {
  status(): Promise<ImageEngineStatus | null>;
  gallery(params: {
    limit: number;
    before?: number | null;
    chat?: string | null;
  }): Promise<GalleryPage | null>;
  delete(id: string): Promise<DeleteResult>;
  savePreferences(prefs: ImagePreferences): Promise<void>;
}

export function createImagesApi(http: HttpClient): ApiImages {
  return {
    async status() {
      const r = await http.request("/api/image/status", {}, { schema: schemaReponseEtatImages });
      return r.type === "ok" ? (r.value as ImageEngineStatus) : null;
    },
    async gallery({ limit, before, chat }) {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (before !== null && before !== undefined) qs.set("before", String(before));
      if (chat) qs.set("chat_id", chat);
      const r = await http.request(
        `/api/images?${qs.toString()}`,
        {},
        { schema: schemaReponseGalerieImages },
      );
      return r.type === "ok" ? r.value : null;
    },
    async delete(id) {
      const r = await http.request(`/api/images/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (r.type === "ok") return "ok";
      return r.type === "rejected" && r.status === 404 ? "absente" : "echec";
    },
    async savePreferences(prefs) {
      const r = await http.request("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image_prefs: prefs }),
      });
      if (r.type !== "ok" && r.type !== "stale" && r.type !== "aborted" && r.type !== "expired")
        throw new Error(`[images] preferences not saved (${r.type})`);
    },
  };
}
