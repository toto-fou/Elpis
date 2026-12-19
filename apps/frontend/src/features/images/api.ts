// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/images/api.ts — REST access to images, responses checked against the contract schemas. */
import {
  galleryResponseSchema,
  imageStatusResponseSchema,
  imageVersionsResponseSchema,
  storedImageSchema,
} from "@elpis/contracts";
import type {
  GalleryResponse,
  ImageStatusResponse,
  ImageVersionsResponse,
  StoredImage,
  imageUploadBodySchema,
} from "@elpis/contracts";

import type { HttpClient } from "../../platform/http/client";
import type { ApiResult } from "../../platform/http/result";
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

type ImageUploadBody = (typeof imageUploadBodySchema)["_input"];

type DeleteResult = "ok" | "absente" | "echec";

export interface ApiImages {
  /** `known`: what the server already knows of the engines, at once, instead of asking them (up to 3 s). */
  status(known?: boolean): Promise<ImageStatusResponse | null>;
  /** One page of originals, newest first; `before` is the previous page's `next_before`. */
  gallery(params: {
    limit: number;
    before?: number | null;
    chat?: string | null;
  }): Promise<ApiResult<GalleryResponse>>;
  /** An original and its saved versions. */
  versions(id: string): Promise<ApiResult<ImageVersionsResponse>>;
  /** Stores an image sent from the browser: an import, or a version of `parent_id`. */
  upload(body: ImageUploadBody): Promise<ApiResult<StoredImage>>;
  delete(id: string): Promise<DeleteResult>;
  savePreferences(prefs: ImagePreferences): Promise<void>;
}

export function createImagesApi(http: HttpClient): ApiImages {
  return {
    async status(known = false) {
      const url = known ? "/api/image/status?known=true" : "/api/image/status";
      const r = await http.request(url, {}, { schema: imageStatusResponseSchema });
      return r.type === "ok" ? r.value : null;
    },
    gallery({ limit, before, chat }) {
      const qs = new URLSearchParams({ limit: String(limit) });
      if (before !== null && before !== undefined) qs.set("before", String(before));
      if (chat) qs.set("chat_id", chat);
      return http.request(`/api/images?${qs.toString()}`, {}, { schema: galleryResponseSchema });
    },
    versions(id) {
      return http.request(
        `/api/images/${encodeURIComponent(id)}/versions`,
        {},
        { schema: imageVersionsResponseSchema },
      );
    },
    upload(body) {
      return http.request("/api/images", { method: "POST" }, { schema: storedImageSchema, json: body });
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
