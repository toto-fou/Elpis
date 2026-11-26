// SPDX-License-Identifier: MIT
/** apps/core/test/memory/entry-id-bytes.test.ts — pins `computeEntryId`: entry ids are stored in memory files and quoted by the agent. */
import { expect, it } from "vitest";

import { computeEntryId } from "../../src/memory/magasin";

const NFC = "café crème";
const NFD = "café crème";
const CASES: [string, string, number | undefined, string][] = [
  ["ordinary", "Prefers short answers", undefined, "b3ad"],
  ["ordinary 12", "Prefers short answers", 12, "b3ad3eaebd45"],
  ["nfc", NFC, undefined, "553c"],
  ["nfd", NFD, undefined, "553c"],
  ["separators at the ends", "\u001c\u001f\u0085 note \u0085\u001c", undefined, "c510"],
  ["bom at the ends", "﻿note﻿", undefined, "4611"],
  ["spaces and nbsp", "  \t note \n", undefined, "c510"],
  ["empty", "", undefined, "da39"],
];
it.each(CASES)("id of %s", (_name, text, length, expected) => {
  expect(computeEntryId(text, length)).toBe(expected);
});
