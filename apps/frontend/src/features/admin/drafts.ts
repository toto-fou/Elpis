// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/drafts.ts — page inputs saved outside the bar (key, password, remote backup), declared so leaving the page does not lose them silently. */
import { reactive } from "vue";

export interface Draft {
  readonly id: string;
  readonly page: string;
  readonly label: string;
  inProgress(): boolean;
  save(): Promise<boolean>;
  discard(): void;
}

const declares = reactive<Record<string, Draft>>({});

/** Declares (or replaces) a draft saved outside the bar. */
export function declareDraft(b: Draft): void {
  declares[b.id] = b;
}

export function pendingDrafts(page: string): Draft[] {
  return Object.values(declares).filter((b) => b.page === page && b.inProgress());
}

export function forgetDrafts(): void {
  for (const k of Object.keys(declares)) delete declares[k];
}
