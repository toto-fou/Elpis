// SPDX-License-Identifier: MIT
/** packages/common/test/note-head.test.ts — reading of a project note: folder, title, importance, keywords; same folder whatever its spelling. */
import { describe, expect, it } from "vitest";

import { fileNote, NOTE_FOLDERS, noteParts } from "../src/note-head";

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
  it("files a note in a folder of every project, whatever its spelling or language", () => {
    for (const name of ["decisions", "Décision", "DÉCISIONS"])
      expect(fileNote(`! ${name} / X\n${name}`, [])).toEqual({
        text: `! Decisions / X\n${name}`,
        refused: "",
      });
    expect(fileNote("Pièges / X", []).text).toBe("Incidents / X");
    expect(NOTE_FOLDERS).toHaveLength(7);
  });
  it("reads a note with thousands of blanks after its keywords at once", () => {
    const start = performance.now();
    expect(noteParts(`Rules / A\nKeywords:${" ".repeat(50_000)}\nend`).keywords).toBe("");
    expect(performance.now() - start).toBeLessThan(200);
  });
  it("uses a folder of the user, does not create one", () => {
    expect(fileNote("Frontend / API / Auth\na / b", []).text).toBe("Frontend - API - Auth\na / b");
    expect(fileNote("paie / X", ["Paie / Y"])).toEqual({ text: "Paie / X", refused: "" });
    expect(fileNote("Bugs / X", ["Paie / Y"])).toEqual({ text: "Bugs - X", refused: "Bugs" });
    expect(fileNote("no folder", ["Paie / Y"])).toEqual({ text: "no folder", refused: "" });
  });
});
