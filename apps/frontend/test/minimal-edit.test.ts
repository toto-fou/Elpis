// SPDX-License-Identifier: MIT
/** apps/frontend/test/minimal-edit.test.ts — édition minimale : aller-retour compute/apply sans corruption, plages à la Monaco. */
import { strict as assert } from "node:assert";
import { it } from "vitest";

import { compute } from "../src/utils/minimal-edit";

/** Reference application on a string (LF line endings, Monaco-style columns). */
function apply(before: string, edit: ReturnType<typeof compute>): string {
  if (!edit) return before;
  const lines = before.split("\n");
  const offset = (line: number, col: number): number => {
    let o = 0;
    for (let i = 0; i < line - 1; i++) o += (lines[i] ?? "").length + 1;
    return o + (col - 1);
  };
  const r = edit.range;
  const a = offset(r.startLineNumber, r.startColumn);
  const b = offset(r.endLineNumber, r.endColumn);
  return before.slice(0, a) + edit.text + before.slice(b);
}

const vaEtVient = (a: string, b: string) => apply(a, compute(a, b));

it("les trois corruptions relevées à la relecture", () => {
  assert.equal(vaEtVient("x\ny\nz\n", "x\ny\nNEW\nz\n"), "x\ny\nNEW\nz\n");
  assert.equal(vaEtVient("a\nb\nc", "a\nc"), "a\nc");
  assert.equal(vaEtVient("a", "a\nb"), "a\nb");
});

it("textes identiques : aucune édition", () => {
  assert.equal(compute("a\nb", "a\nb"), null);
  assert.equal(compute("", ""), null);
});

it("insertion pure : en tête, au milieu, en fin", () => {
  for (const [a, b] of [
    ["b\nc", "a\nb\nc"],
    ["a\nc", "a\nb\nc"],
    ["a\nb", "a\nb\nc"],
    ["a\nb\n", "a\nb\nc\n"],
    ["", "a"],
    ["", "a\nb\n"],
    ["a", "a\n"],
  ] as [string, string][]) {
    assert.equal(vaEtVient(a, b), b, JSON.stringify([a, b]));
    assert.equal((compute(a, b)?.range.startLineNumber ?? 0) <= a.split("\n").length, true);
  }
});

it("suppression pure : en tête, au milieu, en fin, tout", () => {
  for (const [a, b] of [
    ["a\nb\nc", "b\nc"],
    ["a\nb\nc", "a\nc"],
    ["a\nb\nc", "a\nb"],
    ["a\nb\n", "a\n"],
    ["a\nb", ""],
    ["a\n", "a"],
    ["a\na", "a"],
  ] as [string, string][]) {
    assert.equal(vaEtVient(a, b), b, JSON.stringify([a, b]));
  }
  // Lignes entières retirées : aucune ligne nouvelle à signaler.
  assert.equal(compute("a\nb\nc", "a\nc")?.changed, 0);
  assert.equal(compute("a\nb\nc", "a\nb")?.changed, 0);
});

it("remplacement : la fenêtre se limite aux lignes changées", () => {
  const e = compute("a\nb\nc\nd", "a\nB\nC\nd")!;
  assert.deepStrictEqual(e.range, { startLineNumber: 2, startColumn: 1, endLineNumber: 3, endColumn: 2 });
  assert.equal(e.text, "B\nC");
  assert.deepStrictEqual([e.startLine, e.endLine, e.changed], [2, 3, 2]);
});

it("lignes répétées : le suffixe ne mord pas sur le préfixe", () => {
  for (const [a, b] of [
    ["a\na\na", "a\na"],
    ["a\na", "a\na\na"],
    ["x\nx\ny\nx", "x\ny\nx"],
    ["\n\n\n", "\n"],
    ["\n", "\n\n\n"],
  ] as [string, string][]) {
    assert.equal(vaEtVient(a, b), b, JSON.stringify([a, b]));
  }
});

it("CRLF : la colonne de fin ignore le « \\r » (convention Monaco)", () => {
  const e = compute("a\r\nb\r\nc", "a\r\nB\r\nc")!;
  assert.equal(e.range.endColumn, 2); // « b » = 1 caractère, pas « b\r »
});

it("zone signalée : lignes du NOUVEAU texte", () => {
  const e = compute("a\nz", "a\nb\nc\nz")!;
  assert.deepStrictEqual([e.startLine, e.endLine, e.changed], [2, 3, 2]);
});

it("FUZZ : 4000 couples aléatoires redonnent toujours le nouveau texte", () => {
  let seed = 20260919;
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const mots = ["a", "b", "c", "", "x y", "def f():", "    return 1"];
  const texte = () =>
    Array.from({ length: rnd(7) }, () => mots[rnd(mots.length)] ?? "").join("\n") + (rnd(2) ? "\n" : "");
  for (let i = 0; i < 4000; i++) {
    const a = texte();
    let b = texte();
    if (rnd(3) === 0) {
      // variantes proches : insertion / suppression d'une ligne
      const l = a.split("\n");
      const k = rnd(l.length + 1);
      if (rnd(2)) l.splice(k, 0, mots[rnd(mots.length)] ?? "");
      else l.splice(Math.min(k, l.length - 1), 1);
      b = l.join("\n");
    }
    assert.equal(vaEtVient(a, b), b, JSON.stringify([a, b]));
  }
});
