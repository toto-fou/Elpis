// SPDX-License-Identifier: MIT
/** packages/skills/test/paths-characterization.test.ts — what a skill file named by the model resolves to (`..`, absolute part, links in and out, NUL, lone surrogate, missing tail), the "is under" check, the tree walk, the library roots from the environment, and a scan through an oddly written root. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { config, racineDepot } from "@elpis/config";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  cheminVerrouSkills,
  estSous,
  fichierSousSkill,
  racineSkillsApprises,
  racineSkillsGlobale,
  rglobTrie,
  scanTree,
  shippedSkillsRoot,
} from "../src";

/** `{T}`: `skill` (`{S}`) holding `x.py`, `sub/y.py`, `sub/deep/`, `inside` → sub, `deeplink` → sub/deep, `escape` → ../outside; `outside/secret`; `skilllink` → skill; `lib/alpha` a skill with a sub-skill `beta`. */
let T = "";
let S = "";

const md = (name: string): string => `---\nname: ${name}\ndescription: d ${name}\n---\nbody ${name}\n`;

beforeAll(() => {
  T = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-skills-paths-")));
  S = path.join(T, "skill");
  mkdirSync(path.join(S, "sub", "deep"), { recursive: true });
  mkdirSync(path.join(T, "outside"));
  writeFileSync(path.join(S, "x.py"), "x");
  writeFileSync(path.join(S, "sub", "y.py"), "y");
  writeFileSync(path.join(T, "outside", "secret"), "s");
  symlinkSync("sub", path.join(S, "inside"));
  symlinkSync("sub/deep", path.join(S, "deeplink"));
  symlinkSync("../outside", path.join(S, "escape"));
  symlinkSync("skill", path.join(T, "skilllink"));
  const alpha = path.join(T, "lib", "alpha");
  mkdirSync(path.join(alpha, "beta"), { recursive: true });
  writeFileSync(path.join(alpha, "SKILL.md"), md("alpha"));
  writeFileSync(path.join(alpha, "run.py"), "print(1)\n");
  writeFileSync(path.join(alpha, ".hidden"), "h");
  writeFileSync(path.join(alpha, "beta", "SKILL.md"), md("beta"));
  symlinkSync(path.join(T, "outside", "secret"), path.join(alpha, "lnk.py"));
  symlinkSync(path.join(T, "outside"), path.join(alpha, "out"));
});

afterAll(() => {
  rmSync(T, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const withS = (s: string): string => s.replaceAll("{S}", S).replaceAll("{T}", T);
const withoutS = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v).replaceAll(S, "{S}").replaceAll(T, "{T}"));

describe("fichierSousSkill: a path from the model, resolved under the skill folder (links followed, `..` after them)", () => {
  const OUTSIDE = { erreur: "path outside the skill folder" };
  const REQUIRED = { erreur: "path required" };
  const rows: [string, unknown][] = [
    ["x.py", { chemin: "{S}/x.py" }],
    ["/x.py", { chemin: "{S}/x.py" }],
    ["  ///x.py  ", { chemin: "{S}/x.py" }],
    ["./x.py", { chemin: "{S}/x.py" }],
    ["sub//y.py", { chemin: "{S}/sub/y.py" }],
    ["sub/../x.py", { chemin: "{S}/x.py" }],
    ["sub/./../sub/y.py", { chemin: "{S}/sub/y.py" }],
    ["x.py/", { chemin: "{S}/x.py" }],
    ["missing/tail.py", { chemin: "{S}/missing/tail.py" }],
    ["inside/y.py", { chemin: "{S}/sub/y.py" }],
    ["deeplink/../y.py", { chemin: "{S}/sub/y.py" }],
    ["deeplink/../../x.py", { chemin: "{S}/x.py" }],
    ["../x", OUTSIDE],
    ["escape/secret", OUTSIDE],
    ["inside/../../outside/secret", OUTSIDE],
    ["", REQUIRED],
    ["   ", REQUIRED],
    ["a\0b", REQUIRED],
  ];
  it.each(rows)("%j → %j", (rel, expected) => {
    expect(withoutS(fichierSousSkill(S, rel))).toEqual(expected);
  });

  it("the skill folder itself through a link; a lone surrogate; a path beyond PATH_MAX", () => {
    expect(withoutS(fichierSousSkill(path.join(T, "skilllink"), "x.py"))).toEqual({ chemin: "{S}/x.py" });
    expect(fichierSousSkill(S, "a\ud800b")).toEqual({ erreur: "path contains a lone surrogate" });
    expect(fichierSousSkill(S, "a".repeat(5000))).toEqual({ tropLong: `${S}/${"a".repeat(5000)}` });
  });
});

describe("estSous: physical path under the physical base", () => {
  const rows: [string, string, boolean][] = [
    ["{S}/sub/y.py", "{S}", true],
    ["{S}", "{S}", true],
    ["{S}/absent/x", "{S}", true],
    ["{T}/skilllink/x.py", "{S}", true],
    ["{S}/escape/secret", "{S}", false],
    ["{T}/skillx/y", "{T}/skill", false],
    ["{S}/a\0", "{S}", false],
  ];
  it.each(rows)("%j under %j → %j", (p, base, expected) => {
    expect(estSous(withS(p), withS(base))).toBe(expected);
  });
});

describe("rglobTrie: every entry, links listed but never walked, sorted part by part, under the root as written", () => {
  const listed = [
    "{S}/deeplink",
    "{S}/escape",
    "{S}/inside",
    "{S}/sub",
    "{S}/sub/deep",
    "{S}/sub/y.py",
    "{S}/x.py",
  ];
  it.each([
    ["{S}", listed],
    ["{S}/./", listed.map((p) => p.replace("{S}", "{S}/./"))],
  ])("root %j", async (root, expected) => {
    expect(withoutS(await rglobTrie(withS(root), () => true))).toEqual(expected);
  });
});

describe("library roots (instance library physical, shipped as written) and the write lock (in normal form) from the environment", () => {
  const rows: [string | undefined, string][] = [
    [undefined, "<data>/user_db/global_skills"],
    [" /srv/x ", "/srv/x"],
    ["/srv//x/./", "/srv/x"],
    ["/a/../b", "/b"],
    ["{S}/escape/../lib", "{T}/lib"],
  ];
  it.each(rows)("APP_SKILLS_DIR %j → %j", (value, expected) => {
    vi.stubEnv("APP_SKILLS_DIR", value === undefined ? undefined : withS(value));
    const shown = (p: string): string => String(withoutS(p)).replace(config.DATA_DIR, "<data>");
    expect(shown(racineSkillsGlobale())).toBe(expected);
    expect(shown(racineSkillsApprises())).toBe(`${expected}/learned`);
  });

  it("a relative APP_SKILLS_DIR is taken from the working folder", () => {
    vi.stubEnv("APP_SKILLS_DIR", "rel//x");
    expect(racineSkillsGlobale()).toBe(`${process.cwd()}/rel/x`);
  });

  it("write lock beside a library written with `..` after a link: in the library's physical folder", () => {
    vi.stubEnv("SKILLS_LOCK_PATH", undefined);
    vi.stubEnv("APP_SKILLS_DIR", withS("{S}/escape/../lib"));
    expect(withoutS(cheminVerrouSkills(racineSkillsGlobale))).toBe("{T}/lib/.skills_write.lock");
  });

  it("shipped library: APP_SHIPPED_SKILLS_DIR, else <repo>/apps/core/skills", () => {
    vi.stubEnv("APP_SHIPPED_SKILLS_DIR", undefined);
    expect(shippedSkillsRoot()).toBe(`${racineDepot()}/apps/core/skills`);
    vi.stubEnv("APP_SHIPPED_SKILLS_DIR", " /s//h/./ ");
    expect(shippedSkillsRoot()).toBe("/s//h/./");
  });

  it("write lock: SKILLS_LOCK_PATH, else <global library>/.skills_write.lock", () => {
    vi.stubEnv("SKILLS_LOCK_PATH", undefined);
    expect(cheminVerrouSkills(() => "/r/g")).toBe("/r/g/.skills_write.lock");
    expect(cheminVerrouSkills(() => "/r//g/")).toBe("/r/g/.skills_write.lock");
    vi.stubEnv("SKILLS_LOCK_PATH", " /l//k/ ");
    expect(cheminVerrouSkills(() => "/r/g")).toBe("/l/k/");
  });
});

describe("scanTree: what the model sees of a library does not depend on how its root is written", () => {
  const seen = [
    { id: "alpha", name: "alpha", parentId: null, depth: 0, files: ["lnk.py", "run.py"] },
    { id: "alpha/beta", name: "beta", parentId: "alpha", depth: 1, files: [] },
  ];
  it.each([["{T}/lib"], ["{T}//lib/./"]])("root %j", async (root) => {
    const specs = await scanTree(withS(root), "global");
    expect(
      specs.map((s) => ({ id: s.id, name: s.name, parentId: s.parentId, depth: s.depth, files: s.files })),
    ).toEqual(seen);
  });
});
