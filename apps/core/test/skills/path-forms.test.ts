// SPDX-License-Identifier: MIT
/** apps/core/test/skills/path-forms.test.ts — path forms at the skill library's file decisions: the folder an archive lands in, a bundled file's place in its skill, the account's store and sandbox roots, and a looping link read by the tool. */
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ecrireZip } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  addUserSkillFile,
  ensureUserSkillsStore,
  installSkillZip,
  invalidateSkillsScanCache,
  saveUserSkill,
} from "../../src/skills/bibliotheque";
import { magasinPerso, racineSandboxDuCompte, skillReadFile } from "../../src/skills/outils";
import { poserEnv } from "./arbre";

/** Temporary root, written `{T}` in the rows. */
let T = "";
let restoreEnv: () => void = () => undefined;
let restoreConfig: () => void = () => undefined;

const at = (s: string): string => s.replaceAll("{T}", T);
const back = (s: string): string => s.replaceAll(T, "{T}");

beforeAll(() => {
  T = realpathSync.native(mkdtempSync(path.join(tmpdir(), "elpis-skill-paths-")));
  for (const d of ["global", "lib", "outside", "us", "sb", "cfg-us", "cfg-sb"])
    mkdirSync(path.join(T, d), { recursive: true });
  symlinkSync(path.join(T, "lib"), path.join(T, "lnk"));
  symlinkSync(path.join(T, "us"), path.join(T, "uslink"));
  restoreEnv = poserEnv({
    APP_SKILLS_DIR: path.join(T, "global"),
    SKILLS_LOCK_PATH: path.join(T, "skills.lock"),
    APP_USER_SKILLS_DIR: undefined,
    APP_SANDBOX_DIR: undefined,
  });
  restoreConfig = surchargerConfig({
    USER_SKILLS_DIR: path.join(T, "cfg-us"),
    SANDBOX_DIR: path.join(T, "cfg-sb"),
  });
  invalidateSkillsScanCache();
});

afterAll(() => {
  restoreConfig();
  restoreEnv();
  invalidateSkillsScanCache();
  rmSync(T, { recursive: true, force: true });
});

/** The value, or the error's name and message, with `{T}` for the temporary root. */
async function outcome(f: () => Promise<unknown>): Promise<unknown> {
  try {
    const v = await f();
    return typeof v === "string" ? back(v) : v;
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    return { error: e.name, message: back(e.message) };
  }
}

const SKILL_MD = "---\nname: a\ndescription: d\n---\nbody\n";

function archive(): Buffer {
  return ecrireZip(
    ["a/SKILL.md", "a/x.txt"].map((nom) => ({
      nom,
      donnees: Buffer.from(nom.endsWith(".md") ? SKILL_MD : "x"),
      dateHeure: [2026, 1, 1, 0, 0, 0] as [number, number, number, number, number, number],
      attributsExternes: (0o600 << 16) >>> 0,
    })),
  );
}

describe("installSkillZip: library root form → installed folders and where the files land", () => {
  const rows: [string, unknown][] = [
    ["{T}/lib", ["a"]],
    ["{T}/lib/", ["a"]],
    ["{T}/./lib", ["a"]],
    ["{T}//lib", ["a"]],
    ["{T}/lnk", ["a"]],
    ["{T}/outside/../lib", ["a"]],
  ];
  it.each(rows)("%j → %j", async (root, expected) => {
    rmSync(path.join(T, "lib", "a"), { recursive: true, force: true });
    expect(await outcome(() => installSkillZip(archive(), at(root), { strict: false }))).toEqual(expected);
    expect(existsSync(path.join(T, "lib", "a", "x.txt"))).toBe(true);
  });
});

describe("addUserSkillFile: relative path from the model → file written, or the refusal", () => {
  const store = (): string => path.join(T, "store");
  beforeAll(async () => {
    await saveUserSkill(store(), "demo", "d", "body");
    symlinkSync(path.join(T, "outside"), path.join(T, "store", "demo", "out"));
  });

  const rows: [string, unknown][] = [
    ["scripts/run.sh", "{T}/store/demo/scripts/run.sh"],
    ["/scripts/abs.sh", "{T}/store/demo/scripts/abs.sh"],
    ["scripts//two.sh", "{T}/store/demo/scripts/two.sh"],
    ["a\\b.sh", "{T}/store/demo/a/b.sh"],
    ["new/deep/x.sh", "{T}/store/demo/new/deep/x.sh"],
    [
      "../x.sh",
      {
        error: "SkillSaveError",
        message:
          "chemin invalide : relatif au dossier du skill (ex. scripts/run.sh), sans '..' ni segments cachés",
      },
    ],
    [
      "a/./b.sh",
      {
        error: "SkillSaveError",
        message:
          "chemin invalide : relatif au dossier du skill (ex. scripts/run.sh), sans '..' ni segments cachés",
      },
    ],
    ["out/x.sh", { error: "SkillSaveError", message: "chemin hors du dossier du skill" }],
    ["a\0b.sh", { error: "UnresolvablePathError", message: "lstat: embedded null character in path" }],
  ];
  it.each(rows)("%j → %j", async (rel, expected) => {
    expect(await outcome(() => addUserSkillFile(store(), "demo", rel, "echo"))).toEqual(expected);
  });

  it("a store given with a trailing slash or a dot part writes at the same place", async () => {
    expect(await outcome(() => addUserSkillFile(`${store()}/`, "demo", "t1.sh", "echo"))).toBe(
      "{T}/store/demo/t1.sh",
    );
    expect(await outcome(() => addUserSkillFile(`${T}/./store`, "demo", "t2.sh", "echo"))).toBe(
      "{T}/store/demo/t2.sh",
    );
  });
});

describe("account roots of the skill tools: environment value → store and sandbox root", () => {
  const rows: [string, string, string, string][] = [
    ["{T}/us", "bob", "{T}/us/bob", "{T}/sb/bob"],
    ["{T}/us/", "bob", "{T}/us/bob", "{T}/sb/bob"],
    ["{T}/uslink", "bob", "{T}/us/bob", "{T}/sb/bob"],
    ["{T}/us", "../evil", "{T}/us/evil", "{T}/sb/evil"],
    ["", "bob", "{T}/cfg-us/bob", "{T}/cfg-sb/bob"],
  ];
  it.each(rows)("%j, %j → %j, %j", async (env, user, store, sandbox) => {
    const restore = poserEnv({
      APP_USER_SKILLS_DIR: at(env),
      APP_SANDBOX_DIR: env === "" ? "" : `${T}/sb/`,
    });
    try {
      expect([back(await magasinPerso(user)), back(racineSandboxDuCompte(user))]).toEqual([store, sandbox]);
    } finally {
      restore();
    }
  });

  it("ensureUserSkillsStore gives the store back as given (its callers pass a resolved path)", async () => {
    expect(back(await ensureUserSkillsStore(`${T}/us/./carol/`))).toBe("{T}/us/./carol/");
  });
});

describe("skill_read_file on a link that loops", () => {
  it("is a file that is not found", async () => {
    const restore = poserEnv({
      APP_USER_SKILLS_DIR: path.join(T, "us"),
      APP_SANDBOX_DIR: path.join(T, "sb"),
    });
    try {
      const store = await magasinPerso("dave");
      await saveUserSkill(store, "loopy", "d", "body");
      symlinkSync("loop", path.join(store, "loopy", "loop"));
      invalidateSkillsScanCache();
      const reply = await skillReadFile(
        { name: "loopy", path: "loop" },
        { username: "dave", info: () => Promise.resolve() },
      );
      expect([reply["ok"], reply["error"], reply["message"]]).toEqual([
        false,
        "skill_file_not_found",
        "file not found: loop",
      ]);
    } finally {
      restore();
    }
  });
});
