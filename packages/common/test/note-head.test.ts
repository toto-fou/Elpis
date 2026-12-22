// SPDX-License-Identifier: MIT
/** packages/common/test/note-head.test.ts — reading of a project note: folder, title, importance, keywords; same folder whatever its spelling. */
import { describe, expect, it } from "vitest";

import { fileAlike, noteParts } from "../src/note-head";

describe("noteParts", () => {
  it("reads every part", () => {
    expect(
      noteParts("! Décisions / Arrondi de la TVA\nÀ la ligne.\nJamais au total.\nKeywords: centime, taxe"),
    ).toEqual({
      important: true,
      folder: "Décisions",
      title: "Arrondi de la TVA",
      body: "À la ligne.\nJamais au total.",
      keywords: "centime, taxe",
    });
  });
  it.each([
    ["Uses src/auth and TCP/UDP", "", "Uses src/auth and TCP/UDP"],
    ["Folder / ", "", "Folder /"],
    [`${"long ".repeat(10)} / title`, "", `${"long ".repeat(10)} / title`],
    ["!important in CSS", "", "!important in CSS"],
    ["A / b / c", "A", "b / c"],
  ])("%j", (text, folder, title) => {
    expect(noteParts(text)).toMatchObject({ folder, title, important: false, keywords: "" });
  });
  it("files a note under the spelling already used", () => {
    expect(fileAlike("! decisions / X\ndecisions", ["Décisions / Y"])).toBe("! Décisions / X\ndecisions");
    expect(fileAlike("Pièges / X", ["Décisions / Y"])).toBe("Pièges / X");
    expect(fileAlike("no folder", ["Décisions / Y"])).toBe("no folder");
  });
});
