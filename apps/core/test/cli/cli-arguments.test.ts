// SPDX-License-Identifier: MIT
/** apps/core/test/cli/cli-arguments.test.ts — command lines of `./elpis backup` and `./elpis db`: the lines read (values and exit codes; usage wording is not pinned). */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { Exit } from "../../src/cli/arguments";
import { commandeBase } from "../../src/cli/base";
import { lireLigneSauvegarde, TEXTE_SAUVEGARDE } from "../../src/cli/sauvegarde";

interface Case {
  argv: string[];
  valeurs?: Record<string, unknown>;
  code?: number;
}

const V = JSON.parse(
  readFileSync(new URL("../vecteurs/cli-arguments.json", import.meta.url), "utf-8"),
) as Record<string, Case[]>;

describe("./elpis backup", () => {
  for (const c of V["backup"] ?? []) {
    const key = JSON.stringify(c.argv);
    it(key, () => {
      const read = lireLigneSauvegarde(c.argv);
      const code = c.code;
      if (c.valeurs && code === undefined) {
        expect(read).toEqual({ scope: c.valeurs["scope"], dest: c.valeurs["dest"] });
      } else {
        expect(read).toMatchObject({ code });
        if (code === 2)
          expect((read as Exit).stderr).toMatch(/^usage: \.\/elpis backup .*\n\.\/elpis backup: error: /u);
        if (code === 0) expect((read as Exit).stdout).toBe(TEXTE_SAUVEGARDE.help);
      }
    });
  }
});

/** Runs `./elpis db argv` up to the argument reading: the exit code of a refusal or of the help, `null` when the command would run. */
async function dbExit(argv: string[]): Promise<{ code: number | null; out: string; err: string }> {
  let out = "";
  let err = "";
  const stop = new Error("stop");
  try {
    const code = await commandeBase(argv, {
      sorties: { sortie: (t) => (out += t), erreur: (t) => (err += t) },
      env: {},
      entreeTerminal: false,
      erreurTerminal: false,
      retenirAudit: () => {
        throw stop;
      },
    });
    return { code, out, err };
  } catch (e) {
    if (e !== stop) throw e;
    return { code: null, out, err };
  }
}

describe("./elpis db", () => {
  for (const c of V["db"] ?? []) {
    const key = JSON.stringify(c.argv);
    const code = c.code;
    it(key, async () => {
      const r = await dbExit(c.argv);
      expect(r.code, r.err).toBe(code);
      if (code === 2) expect(r.err).toMatch(/^usage: .*\n[\s\S]*: error: /u);
      if (code === 0) expect(r.out).toContain("usage: ./elpis db");
    });
  }

  it("-h prints the help of the sub-command it follows", async () => {
    expect((await dbExit(["use", "-h"])).out).toContain("usage: ./elpis db use [-h] [--force] target");
    expect((await dbExit(["-h"])).out).toContain("{info,check,transfer,use}");
  });

  it("a sub-command named like an Object property is an invalid choice", async () => {
    for (const name of ["constructor", "__proto__", "toString"]) expect((await dbExit([name])).code).toBe(2);
  });

  it("an option of another sub-command is refused", async () => {
    expect((await dbExit(["use", "x", "--to", "y"])).code).toBe(2);
    expect((await dbExit(["info", "--force"])).code).toBe(2);
  });
});
