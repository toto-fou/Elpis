// SPDX-License-Identifier: MIT
/** packages/http/test/received-file.test.ts — shared multipart file-field schema and repeated-field list. */
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { Formulaire } from "../src/multipart";
import { formList, receivedFile } from "../src/received-file";
import { parseInput } from "../src/validation-issues";

const FICHIER = { filename: "a.png", contentType: "image/png", chemin: "/tmp/x/1", taille: 3 };
const schema = z.object({ file: receivedFile });

describe("receivedFile", () => {
  it("accepts a received file and drops unknown keys", () => {
    expect(parseInput("body", schema, { file: { ...FICHIER, extra: 1 } })).toEqual({ file: FICHIER });
  });

  it("absent file: 422 item 'champ requis' on body.file", () => {
    expect(() => parseInput("body", schema, { file: undefined })).toThrow(
      expect.objectContaining({
        erreurs: [{ type: "invalid_type", loc: ["body", "file"], msg: "field required", input: null }],
      }),
    );
  });

  it("a text field sent as the file: 422 item 'type invalide (objet attendu)', value never echoed", () => {
    expect(() => parseInput("body", schema, { file: "texte" })).toThrow(
      expect.objectContaining({
        erreurs: [
          { type: "invalid_type", loc: ["body", "file"], msg: "invalid type (object expected)", input: null },
        ],
      }),
    );
  });
});

describe("formList", () => {
  it("every value of a repeated field in order; none at all is undefined", () => {
    const f = new Formulaire([
      ["paths", "a"],
      ["files", FICHIER],
      ["paths", ""],
      ["paths", "b"],
    ]);
    expect(formList(f, "paths")).toEqual(["a", "", "b"]);
    expect(formList(f, "files")).toEqual([FICHIER]);
    expect(formList(f, "absent")).toBeUndefined();
  });
});
