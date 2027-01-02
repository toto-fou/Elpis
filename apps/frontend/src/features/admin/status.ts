// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/status.ts — how something of the console is doing: a sign and a few words. */
export interface Status {
  /** `todo`: on, but something is missing for it to work; `none`: a plain fact. */
  readonly sign: "ok" | "warn" | "down" | "off" | "todo" | "none";
  readonly text: string;
}

export const SIGNS: Readonly<Record<Status["sign"], string>> = {
  ok: "ph-check-circle",
  warn: "ph-warning",
  down: "ph-x-circle",
  off: "ph-minus-circle",
  todo: "ph-circle-dashed",
  none: "",
};

/** A state in words, a plain fact when it has no sign. */
export const says = (text: string, sign: Status["sign"] = "none"): Status => ({ sign, text });
