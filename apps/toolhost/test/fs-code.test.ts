// SPDX-License-Identifier: MIT
/** apps/toolhost/test/fs-code.test.ts — code_intel : enregistrement de la sortie sur un corpus réel (copie figée du reste du dépôt) et cas construits ; plans, symboles, définitions, références, résumé. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { describe, expect, it } from "vitest";

import {
  detecterLangage,
  listerSymboles,
  outline,
  resumer,
  trouverDefinition,
  trouverReferences,
} from "../src/mcp/fs/code";

interface Cas {
  chemin: string;
  source?: string;
  langage: string;
  texte?: string;
  sha256?: string;
  outline: Dict[];
  outline2: Dict[];
  symboles: Dict[];
  resume: string;
  definitions: Record<string, Dict[]>;
  references: Record<string, Dict[]>;
}

const RACINE = path.resolve(import.meta.dirname, "..", "..", "..");
const V = JSON.parse(readFileSync(new URL("./vecteurs/fs-code.json", import.meta.url), "utf-8")) as {
  langages: Record<string, string>;
  corpus: Cas[];
  cas: Cas[];
};

function texteDe(c: Cas): string {
  if (c.texte !== undefined) return c.texte;
  const t = readFileSync(path.join(RACINE, c.source ?? c.chemin), "utf-8");
  expect(
    createHash("sha256").update(t).digest("hex"),
    `${c.source ?? c.chemin} a changé : regénérer les vecteurs`,
  ).toBe(c.sha256);
  return t;
}

/** JSON as written, key order included. */
const json = (v: unknown): string => JSON.stringify(v);

/** A JSON syntax error of the recording carries the old decoder's text (row retired: the reader's own text is pinned in json-outline-spelling.test.ts); the rest of the item is compared. */
const withoutJsonErrorText = (plan: Dict[]): Dict[] =>
  plan.map((e) => (e["name"] === "json_error" ? { ...e, message: "" } : e));

describe("code_intel (enregistrement)", () => {
  it("detect_language", () => {
    for (const [p, l] of Object.entries(V.langages)) expect(detecterLangage(p), p).toBe(l);
  });

  it.each([...V.corpus, ...V.cas].map((c) => [c.chemin, c] as const))("%s", (_n, c) => {
    const t = texteDe(c);
    expect(detecterLangage(c.chemin)).toBe(c.langage);
    expect(json(withoutJsonErrorText(outline(t, c.langage, 4, false))), "outline").toBe(
      json(withoutJsonErrorText(c.outline)),
    );
    expect(json(withoutJsonErrorText(outline(t, c.langage, 2, false))), "outline profondeur 2").toBe(
      json(withoutJsonErrorText(c.outline2)),
    );
    expect(json(listerSymboles(t, c.langage, false)), "symboles").toBe(json(c.symboles));
    expect(resumer(t, c.langage), "résumé").toBe(c.resume);
    for (const [n, attendu] of Object.entries(c.definitions))
      expect(json(trouverDefinition(t, c.langage, n)), `définition ${n}`).toBe(json(attendu));
    for (const [n, attendu] of Object.entries(c.references))
      expect(json(trouverReferences(t, c.langage, n, 50)), `références ${n}`).toBe(json(attendu));
  });
});

describe("outline Python fidèle : signatures à lambda et `*Ts` (relecture des outils)", () => {
  const cas: readonly [string, string][] = [
    ["def f(key=lambda a, b: a):", "def f(key=lambda a, b: a)"],
    ["def f(cb=lambda *a, **k: None):", "def f(cb=lambda *a, **k: None)"],
    [
      "def f(cb=lambda x=1: x, d: dict[str, int] = {'a': 1}):",
      "def f(cb=lambda x=1: x, d: dict[str, int] = {'a': 1})",
    ],
    ["def f(*args: *Ts):", "def f(*args: *Ts)"],
    ["def f(x: lambda: 1 = 2):", "def f(x: lambda: 1 = 2)"],
  ];
  it.each(cas)("%s", (entete, signature) => {
    const src = `${entete}\n    pass\n\ndef g():\n    pass\n`;
    expect(outline(src, "python").map((x) => [x["kind"], x["name"], x["signature"]])).toStrictEqual([
      ["function", "f", signature],
      ["function", "g", "def g()"],
    ]);
    expect(trouverDefinition(src, "python", "g")).toHaveLength(1);
  });
  it("une signature que le lecteur ne suit pas retombe sur la forme Python, sans erreur pour tout le fichier", () => {
    const src = "def f(x=(yield)):\n    pass\n\ndef g():\n    pass\n";
    const plan = outline(src, "python");
    expect(plan.map((x) => x["kind"])).toStrictEqual(["function", "function"]);
  });
});

describe("outline Python: string defaults written as Python's ast.unparse writes them", () => {
  // Expected signatures produced by CPython's ast.unparse on the same headers.
  const ROWS: readonly [string, string][] = [
    ['def f(a="x"):', "def f(a='x')"],
    ['def f(a="it\'s"):', 'def f(a="it\'s")'],
    ["def f(a='say \"hi\" it\\'s'):", "def f(a='say \"hi\" it\\'s')"],
    ['def f(a="\\\\"):', "def f(a='\\\\')"],
    ['def f(a="\\t\\n\\r\\x00\\x1f\\x7f"):', "def f(a='\\t\\n\\r\\x00\\x1f\\x7f')"],
    [
      'def f(a="\\xa0\\xad\\u2028\\u3000\\ue000\\U0001f600\\u00e9\\ud800"):',
      "def f(a='\\xa0\\xad\\u2028\\u3000\\ue000\ud83d\ude00\u00e9\\ud800')",
    ],
    ['def f(a=u"x"):', "def f(a=u'x')"],
  ];
  it.each(ROWS)("%s", (header, signature) => {
    const plan = outline(`${header}\n    pass\n`, "python");
    expect(plan.map((x) => x["signature"])).toStrictEqual([signature]);
  });
});

describe("code tool: lines ended by \\r count like the other ends", () => {
  it("a \\r inside a comment still ends its line for the references", () => {
    const src = "/* a\rb */ foo();\rconst s = 'x\\\ry';\rfoo();\r";
    expect(trouverReferences(src, "javascript", "foo")).toEqual([
      { line: 2, text: "b */ foo();" },
      { line: 5, text: "foo();" },
    ]);
  });

  it("JavaScript outline lines and block ends", () => {
    const plan = outline("function a() {\r}\r// c\rfunction b() {\r  return 1;\r}\r", "javascript");
    expect(plan.map((x) => [x["name"], x["line"], x["end_line"]])).toEqual([
      ["a", 1, 2],
      ["b", 4, 6],
    ]);
  });
});
