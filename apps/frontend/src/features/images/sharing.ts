// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/images/sharing.ts — shared image actions and state, set by the chat module and read by tile and grid components. */
import type { ComputedRef } from "vue";

export interface DisplayedImage {
  id: string;
  url?: string;
  thumb_url?: string;
  width?: number;
  height?: number;
  seed?: number | null;
  mime?: string;
  model?: string;
  prompt?: string;
  [key: string]: unknown;
}

export interface ViewerInfo {
  prompt?: string;
  revised?: string;
  meta?: { model?: string; duration_s?: number } | null;
  /** Browser captures: no edit, copy or delete. */
  captures?: boolean;
}

interface SharedImagesApi {
  readonly state: Record<string, string>;
  readonly canEdit: ComputedRef<boolean>;
  openViewer(items: readonly DisplayedImage[], idx: number, info?: ViewerInfo): void;
  edit(ref: DisplayedImage): void;
  download(ref: DisplayedImage, prompt?: string): void;
  remove(ref: DisplayedImage): void;
  markExpired(id: string): void;
  copyText(text: string): void;
}

let current: SharedImagesApi | null = null;

export function setImagesApi(api: SharedImagesApi): void {
  current = api;
}

export function imagesApi(): SharedImagesApi | null {
  return current;
}
