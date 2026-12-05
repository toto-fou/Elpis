// SPDX-License-Identifier: MIT
/** apps/core/src/secrets/inert-text.ts — third-party text made inert inside a tagged prompt block (the secrets announcement uses it). */
import { neutraliserJetonsRole, neutraliserMarqueursTour } from "@elpis/security";

/** Third-party text made inert inside a tagged block: no tag, no role token, no turn marker between brackets (MiniMax, GLM…: angle brackets are already escaped), no control character, no line break. */
export function inertInTaggedBlock(text: string): string {
  return neutraliserMarqueursTour(
    neutraliserJetonsRole(text)
      .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
      .replace(/&/gu, "&amp;")
      .replace(/</gu, "&lt;")
      .replace(/>/gu, "&gt;")
      .replace(/"/gu, "&quot;")
      .replace(/ {2,}/gu, " ")
      .trim(),
  );
}
