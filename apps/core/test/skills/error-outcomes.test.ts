// SPDX-License-Identifier: MIT
/** apps/core/test/skills/error-outcomes.test.ts — skills: a name the Content-Disposition header cannot carry, a scope that is not text, and the frontmatter reader that never raises. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getUsernameById, ligneUtilisateur } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { reinitialiserCaches, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { invalidateSkillsScanCache, slugFromSkillMd } from "../../src/skills/bibliotheque";
import { creerFamilleSkills, installerPortsSkills } from "../../src/skills/routes";
import { appTest } from "../aides";
import { ecrireArbre, poserEnv } from "./arbre";

const SKILL = (nom: string): string => `---\nname: ${nom}\ndescription: d\n---\ncorps\n`;

let t: BaseDeTest;
let app: FastifyInstance;
let root = "";
let release: () => void = () => undefined;

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('bob','s','h',0,0)",
  );
  root = mkdtempSync(join(tmpdir(), "elpis-skills-errors-"));
  await ecrireArbre(join(root, "user_skills", "bob"), {
    "日本語/SKILL.md": SKILL("日本語"),
    "naïf/SKILL.md": SKILL("naïf"),
    "plain/SKILL.md": SKILL("plain"),
    'a"b/SKILL.md': SKILL("a"),
    "c\nd/SKILL.md": SKILL("c"),
    "c\rd/SKILL.md": SKILL("c"),
    "a'b/SKILL.md": SKILL("a"),
    "a(b)/SKILL.md": SKILL("a"),
  });
  const restoreEnv = poserEnv({
    APP_SKILLS_DIR: join(root, "global"),
    SKILLS_LOCK_PATH: join(root, ".skills_write.lock"),
  });
  const restoreConfig = surchargerConfig({
    USER_SKILLS_DIR: join(root, "user_skills"),
    SANDBOX_DIR: join(root, "sb"),
  });
  reinitialiserCaches();
  invalidateSkillsScanCache();
  installerPortsSkills(t.base);
  const identify = async (req: FastifyRequest): Promise<number> => {
    req.utilisateur = { id: 1, username: await getUsernameById(t.base, 1) };
    return 1;
  };
  app = await appTest({
    familles: [creerFamilleSkills({ base: t.base })],
    gardes: {
      session: async (req) => void (await identify(req)),
      admin: async (req) => {
        const row = await ligneUtilisateur(t.base, await identify(req));
        if (!row || Number(row.is_admin) !== 1) throw new HttpError(403, "Admin required");
      },
    },
  });
  release = () => {
    restoreConfig();
    restoreEnv();
  };
});

afterAll(async () => {
  await app.close();
  release();
  invalidateSkillsScanCache();
  await t.fermer();
  rmSync(root, { recursive: true, force: true });
});

describe("export of a skill", () => {
  const exportSkill = async (nom: string) => {
    const r = await app.inject({ method: "GET", url: `/api/skills/${encodeURIComponent(nom)}/export` });
    return [r.statusCode, r.headers["content-type"], r.headers["content-disposition"]];
  };

  it("a plain name keeps the plain header", async () => {
    expect(await exportSkill("plain")).toEqual([200, "application/zip", 'attachment; filename="plain.zip"']);
  });

  it("any other name is carried by `filename*` (UTF-8, percent-encoded) with an ASCII fallback, never as it is", async () => {
    for (const [name, fallback, encoded] of [
      ["naïf", "na_f.zip", "na%C3%AFf.zip"],
      ["日本語", "___.zip", "%E6%97%A5%E6%9C%AC%E8%AA%9E.zip"],
      ['a"b', "a_b.zip", "a%22b.zip"],
      ["c\nd", "c_d.zip", "c%0Ad.zip"],
      ["c\rd", "c_d.zip", "c%0Dd.zip"],
      ["a'b", "a_b.zip", "a%27b.zip"],
      ["a(b)", "a_b_.zip", "a%28b%29.zip"],
    ] as const)
      expect(await exportSkill(name), name).toEqual([
        200,
        "application/zip",
        `attachment; filename="${fallback}"; filename*=utf-8''${encoded}`,
      ]);
  });

  it("an unknown skill answers 404 with its sentence", async () => {
    const r = await app.inject({ method: "GET", url: "/api/skills/absent/export" });
    expect([r.statusCode, r.body]).toEqual([404, '{"detail":"skill \'absent\' introuvable"}']);
  });
});

describe("scope given in a request body", () => {
  const post = (corps: unknown) =>
    app.inject({
      method: "POST",
      url: "/api/skills",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify(corps),
    });

  it("a scope that is not text is the layer's 422, an empty one is the default scope, a text that is not a scope answers 400", async () => {
    for (const scope of [5, true, ["user"], { a: 1 }, 0, false, [], {}]) {
      const r = await post({ name: "un", body: "corps", scope });
      expect([r.statusCode, r.json()], JSON.stringify(scope)).toEqual([
        422,
        {
          detail: [
            {
              type: "invalid_type",
              loc: ["body", "scope"],
              msg: "type invalide (texte attendu)",
              input: null,
            },
          ],
        },
      ]);
    }
    for (const [i, scope] of ["", null].entries()) {
      const r = await post({ name: `defaut${i}`, body: "corps", scope });
      expect([r.statusCode, JSON.parse(r.body).source], JSON.stringify(scope)).toEqual([200, "user"]);
    }
    const r = await post({ name: "un", body: "corps", scope: "autre" });
    expect([r.statusCode, r.body]).toEqual([400, '{"detail":"scope doit être user, learned ou global"}']);
  });
});

describe("slugFromSkillMd", () => {
  const readSlug = (text: string): string => slugFromSkillMd(new TextEncoder().encode(text));

  it("reads the name of the frontmatter and gives an empty slug when there is none", () => {
    expect(readSlug("---\nname: Mon Skill é\n---\nx")).toBe("mon-skill-e");
    for (const text of ["", "no frontmatter", "---\n---\n", "---\nname:\n---\n", "---\nname: [a, b\n---\n"])
      expect(readSlug(text), JSON.stringify(text)).toBe(text === "---\nname: [a, b\n---\n" ? "a-b" : "");
  });

  it("never raises on 500 seeded arbitrary texts", () => {
    let seed = 7;
    const next = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648);
    const alphabet = [
      "---",
      "\n",
      "name",
      ":",
      "[",
      "]",
      "{",
      "}",
      "'",
      '"',
      " ",
      "é",
      "\u0000",
      "\ud800",
      "#",
      "-",
    ];
    for (let i = 0; i < 500; i++) {
      let text = "";
      for (let k = next() % 30; k > 0; k--) text += alphabet[next() % alphabet.length];
      expect(typeof readSlug(text)).toBe("string");
    }
  });
});
