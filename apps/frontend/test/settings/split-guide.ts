// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/split-guide.ts — sections of a guide read in one go, for the tests of the guide. */
import { readGuide } from "../../src/features/settings/help-render";
import type { HelpSection } from "../../src/features/settings/help-render";

export function splitGuide(text: string): HelpSection[] {
  const reader = readGuide(text);
  reader.advance(Infinity);
  return reader.sections();
}
