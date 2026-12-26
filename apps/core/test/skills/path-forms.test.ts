// SPDX-License-Identifier: MIT
/** apps/core/test/skills/path-forms.test.ts — path forms at the skill library's file decisions: the folder an archive lands in, a bundled file's place in its skill, the account's store and sandbox roots, a looping link read by the tool, and writes under a library written with `..` after a link. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ecrireZip } from "@elpis/common";
import { overrideConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  preparerFichiers,
  ensureUserSkillsStore,
  findGlobalEntry,
  installSkillZip,
  invalidateSkillsScanCache,
  promoteLearnedSkill,
  saveGlobalSkill,
  saveUserSkill,
} from "../../src/skills/bibliotheque";
import { magasinPerso, racineSandboxDuCompte, skillReadFile } from "../../src/skills/outils";
import { poserEnv } from "./arbre";

/** Checks then writes bundled file changes, as skill_save does. */
const appliquerFichiers = async (
  dossier: string,
  fichiers: Parameters<typeof preparerFichiers>[1],
): Promise<void> => (await preparerFichiers(dossier, fichiers))?.();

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
  restoreConfig = overrideConfig({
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

describe("appliquerFichiers: path from the model → file written under the skill folder, or the refusal", () => {
  const demo = (): string => path.join(T, "store", "demo");
  beforeAll(async () => {
    await saveUserSkill(path.join(T, "store"), "demo", "d", "body");
    symlinkSync(path.join(T, "outside"), path.join(demo(), "out"));
  });
  const invalide = (rel: string): unknown => ({
    error: "SkillSaveError",
    message: `invalid path '${rel}': relative to the skill folder (e.g. scripts/run.sh), no '..', no hidden segment`,
  });

  const rows: [string, unknown][] = [
    ["scripts/run.sh", "scripts/run.sh"],
    ["scripts//two.sh", "scripts/two.sh"],
    ["  spaced.sh  ", "spaced.sh"],
    ["a\\b.sh", "a/b.sh"],
    ["new/deep/x.sh", "new/deep/x.sh"],
    ["/scripts/abs.sh", invalide("/scripts/abs.sh")],
    ["../x.sh", invalide("../x.sh")],
    ["a/./b.sh", invalide("a/./b.sh")],
    ["scripts/.env", invalide("scripts/.env")],
    ["a\0b.sh", invalide("a\0b.sh")],
    ["", invalide("")],
    [
      "SKILL.md",
      { error: "SkillSaveError", message: "SKILL.md is written from description and body, not as a file" },
    ],
    ["out/x.sh", { error: "SkillSaveError", message: "path outside the skill folder: out/x.sh" }],
  ];
  it.each(rows)("%j → %j", async (rel, expected) => {
    const r = await outcome(() => appliquerFichiers(demo(), [{ path: rel, content: "echo" }]));
    if (typeof expected !== "string") return expect(r).toEqual(expected);
    expect(r).toBeUndefined();
    expect(readFileSync(path.join(demo(), expected), "utf8")).toBe("echo");
  });

  it("checks every path before writing: one refusal writes nothing", async () => {
    const r = await outcome(() =>
      appliquerFichiers(demo(), [
        { path: "first.txt", content: "x" },
        { path: "../second.txt", content: "y" },
      ]),
    );
    expect(r).toEqual(invalide("../second.txt"));
    expect(existsSync(path.join(demo(), "first.txt"))).toBe(false);
  });

  it("content null removes the file and the folders it leaves empty, never the skill folder", async () => {
    await appliquerFichiers(demo(), [{ path: "gone/deep/f.sh", content: "x" }]);
    await appliquerFichiers(demo(), [{ path: "gone/deep/f.sh", content: null }]);
    expect(existsSync(path.join(demo(), "gone"))).toBe(false);
    await appliquerFichiers(demo(), [{ path: "solo.sh", content: "x" }]);
    await appliquerFichiers(demo(), [{ path: "solo.sh", content: null }]);
    expect(existsSync(path.join(demo(), "SKILL.md"))).toBe(true);
    expect(await outcome(() => appliquerFichiers(demo(), [{ path: "solo.sh", content: null }]))).toEqual({
      error: "SkillSaveError",
      message: "no bundled file 'solo.sh' to remove",
    });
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

describe("a global library written `…/link/../skills`: saves, renames and promotions land where discovery scans", () => {
  /** `{T}/g/x/link` → `{T}/g/y/a`: the library `{T}/g/x/link/../skills` is `{T}/g/y/skills` once the link is followed, `{T}/g/x/skills` when `..` is folded on the text. */
  let restore: () => void = () => undefined;
  const md = (name: string): string => `---\nname: ${name}\ndescription: d\n---\nbody\n`;
  const library = (...parts: string[]): string => path.join(T, "g", "y", "skills", ...parts);
  const discovered = async (name: string): Promise<string | null> => {
    const dir = (await findGlobalEntry(name))?.skillDir ?? null;
    return dir === null ? null : back(dir);
  };

  beforeAll(() => {
    mkdirSync(path.join(T, "g", "x"), { recursive: true });
    mkdirSync(path.join(T, "g", "y", "a"), { recursive: true });
    for (const d of ["old", "learned/promo"]) mkdirSync(library(d), { recursive: true });
    writeFileSync(library("old", "SKILL.md"), md("old"));
    writeFileSync(library("learned", "promo", "SKILL.md"), md("promo"));
    symlinkSync(path.join(T, "g", "y", "a"), path.join(T, "g", "x", "link"));
    restore = poserEnv({ APP_SKILLS_DIR: `${T}/g/x/link/../skills` });
    invalidateSkillsScanCache();
  });

  afterAll(() => {
    restore();
    invalidateSkillsScanCache();
  });

  it("a new skill is written in the folder discovery scans", async () => {
    const dest = await saveGlobalSkill("demo", "d", "body");
    expect([back(dest), await discovered("demo")]).toEqual([
      "{T}/g/y/skills/demo/SKILL.md",
      "{T}/g/y/skills/demo",
    ]);
  });

  it("a renamed skill keeps its folder in the library", async () => {
    const dest = await saveGlobalSkill("renamed", "d", "body", null, null, { prevName: "old" });
    expect([back(dest), await discovered("renamed"), await discovered("old")]).toEqual([
      "{T}/g/y/skills/renamed/SKILL.md",
      "{T}/g/y/skills/renamed",
      null,
    ]);
  });

  it("a promoted learned skill moves into the library", async () => {
    expect([back(await promoteLearnedSkill("promo")), await discovered("promo")]).toEqual([
      "{T}/g/y/skills/promo",
      "{T}/g/y/skills/promo",
    ]);
  });

  it("nothing lands in the folder the override names before its link is followed", () => {
    expect(existsSync(path.join(T, "g", "x", "skills"))).toBe(false);
  });
});
