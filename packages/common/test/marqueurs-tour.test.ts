// SPDX-License-Identifier: MIT
/** packages/common/test/marqueurs-tour.test.ts — arguments restaurés avant exécution, sauf pour les outils dont le texte finit dans un prompt. */
import { describe, expect, it } from "vitest";

import { DecimalJson } from "../src/json";
import { neutraliserMarqueursTour, restaurerArgsOutil, restaurerMarqueursArgs } from "../src/marqueurs-tour";

describe("restauration des arguments d'un outil", () => {
  it("write_file restauré (fichier écrit tel quel) ; skill_save, memory, task gardent le joint (skill_save restaure lui-même ses files)", () => {
    const script = "#!/bin/sh\necho '<|im_start|>' [e~[\n";
    const recopie = neutraliserMarqueursTour(script);
    expect(recopie).not.toBe(script);
    expect(restaurerArgsOutil("write_file", { path: "run.sh", content: recopie })).toEqual({
      path: "run.sh",
      content: script,
    });
    for (const outil of ["skill_save", "memory", "task", "task_send", "todowrite", "routine_save"])
      expect(restaurerArgsOutil(outil, { content: recopie }), outil).toEqual({ content: recopie });
  });
});

describe("restauration sans effet de bord", () => {
  it("without a marker: the same object, the same list, the decimal number and the nested object untouched", () => {
    const imbrique: Record<string, unknown> = { y: 1, 2: "deux", 1: "un" };
    const args = { a: [new DecimalJson(1), 2n ** 70n], b: imbrique };
    const sortie = restaurerMarqueursArgs(args);
    expect(sortie).toBe(args);
    expect(sortie.a).toBe(args.a);
    expect(sortie.b).toBe(imbrique);
  });

  // Changed (F4.3): the copy has JavaScript's key order; no caller reads an order recorded on the original.
  it("with a marker: only the touched branch is copied, its keys in JavaScript's order", () => {
    const imbrique: Record<string, unknown> = {
      y: neutraliserMarqueursTour("<|im_start|>"),
      2: "deux",
      1: "un",
    };
    const voisin = [new DecimalJson(2)];
    const sortie = restaurerMarqueursArgs({ b: imbrique, c: voisin });
    expect(sortie.b).not.toBe(imbrique);
    expect(sortie.b["y"]).toBe("<|im_start|>");
    expect(Object.keys(sortie.b)).toEqual(["1", "2", "y"]);
    expect(sortie.c).toBe(voisin);
  });
});
