// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/drafts.ts — inputs of a page that belong to no block of settings (key, password, remote backup): the save bar counts them, and leaving the page does not lose them silently. */
import { reactive } from "vue";

import type { PageId } from "./registry";

export interface Draft {
  readonly id: string;
  readonly page: PageId;
  readonly label: string;
  inProgress(): boolean;
  save(): Promise<boolean>;
  discard(): void;
}

const declares = reactive<Record<string, Draft>>({});

/** Declares (or replaces) a draft. */
export function declareDraft(b: Draft): void {
  declares[b.id] = b;
}

export function pendingDrafts(page: string): Draft[] {
  return Object.values(declares).filter((b) => b.page === page && b.inProgress());
}

export function forgetDrafts(): void {
  for (const k of Object.keys(declares)) delete declares[k];
}
