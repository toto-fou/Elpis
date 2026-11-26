// SPDX-License-Identifier: MIT
/** apps/core/test/cli/cli-arguments.test.ts — command lines of `./elpis backup` and `./elpis db`: the argparse vectors replayed (values and exit codes; usage wording is not pinned), the lines that now differ listed. */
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

/** Lines argparse accepted that `parseArgs` does not (no abbreviated long options, no `-hx`) or reads differently; the new exit code. */
const DIFFERENT: Record<string, Record<string, number>> = {
  backup: {
    '["--de","x"]': 2,
    '["--d","x"]': 2,
    '["--he"]': 2,
    '["-hx"]': 2,
    '["--dest","-1"]': 2,
    // -h anywhere asks for the help, even next to an invalid value
    '["tout","-h"]': 0,
  },
  db: {
    '["--pass","PW","info"]': 2,
    '["transfer","--to=pg","--dry"]': 2,
    '["transfer","--to","pg","--d"]': 2,
    '["transfer","--to","pg","--dr","--re","r"]': 2,
    // --password-env is accepted after the sub-command as well (-1: would run the command, not replayed)
    '["info","--password-env","PW"]': -1,
  },
};

describe("vectors", () => {
  it("the exceptions list only existing cases", () => {
    for (const [name, list] of Object.entries(DIFFERENT))
      for (const key of Object.keys(list))
        expect((V[name] ?? []).map((c) => JSON.stringify(c.argv))).toContain(key);
  });
});

describe("./elpis backup", () => {
  for (const c of V["backup"] ?? []) {
    const key = JSON.stringify(c.argv);
    it(key, () => {
      const read = lireLigneSauvegarde(c.argv);
      const code = DIFFERENT["backup"]?.[key] ?? c.code;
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

/** Runs `./elpis db argv` up to the argument reading: exit codes that stop there, `null` when the command would run. */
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
    // vectors that read values would run the command: only the refusals and the help are replayed
    const code = DIFFERENT["db"]?.[key] ?? c.code;
    if (code === undefined || code < 0) continue;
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
