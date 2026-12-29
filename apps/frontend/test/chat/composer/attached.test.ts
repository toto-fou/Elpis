// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/attached.test.ts — text of an attached file by its bytes, and the place of a sandbox file read back from a message. */
import { expect, it } from "vitest";

import { fileBlock, placeOf, textOf } from "../../../src/features/chat/composer/attached";
import { parseFileBlocks } from "../../../src/features/chat/core/persistence";

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);

it("reads UTF-8, UTF-16 with its mark and Windows-1252; nothing from a document or an archive", () => {
  expect(textOf(utf8("été\t\u001b[1mok\r\n"))).toBe("été\t\u001b[1mok\r\n");
  expect(textOf(new Uint8Array([0xff, 0xfe, 0xe9, 0x00, 0x74, 0x00]))).toBe("ét");
  expect(textOf(new Uint8Array([0xfe, 0xff, 0x00, 0xe9]))).toBe("é");
  expect(textOf(new Uint8Array([0x50, 0x72, 0xe9, 0x6e, 0x6f, 0x6d, 0x3b, 0x80]))).toBe("Prénom;€");
  expect(textOf(new Uint8Array(0))).toBe("");
  expect(textOf(utf8("%PDF-1.4\nplain"))).toBeNull();
  expect(textOf(utf8("{\\rtf1 Hello}"))).toBeNull();
  expect(textOf(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBeNull();
});

it("a message gives back the place of its documents, the length of its texts and what was typed", () => {
  const path = "attachments/2026-12-27_09-05-07/Contrat (2).pdf";
  const content = [fileBlock("Contrat.pdf", placeOf(path, 2_148_392)), fileBlock("a.md", "x\ny"), "Compare"];
  expect(parseFileBlocks(content.join("\n\n"))).toEqual({
    files: [
      { name: "Contrat.pdf", path, size: 2_148_392 },
      { name: "a.md", lines: 2 },
    ],
    displayContent: "Compare",
  });
});
