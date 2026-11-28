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
let racine = "";
let rendre: () => void = () => undefined;

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  await t.base.run(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES('bob','s','h',0,0)",
  );
  racine = mkdtempSync(join(tmpdir(), "elpis-skills-errors-"));
  await ecrireArbre(join(racine, "user_skills", "bob"), {
    "日本語/SKILL.md": SKILL("日本語"),
    "naïf/SKILL.md": SKILL("naïf"),
    "plain/SKILL.md": SKILL("plain"),
    'a"b/SKILL.md': SKILL("a"),
    "c\nd/SKILL.md": SKILL("c"),
  });
  const remettreEnv = poserEnv({
    APP_SKILLS_DIR: join(racine, "global"),
    SKILLS_LOCK_PATH: join(racine, ".skills_write.lock"),
  });
  const remettreConfig = surchargerConfig({
    USER_SKILLS_DIR: join(racine, "user_skills"),
    SANDBOX_DIR: join(racine, "sb"),
  });
  reinitialiserCaches();
  invalidateSkillsScanCache();
  installerPortsSkills(t.base);
  const identifier = async (req: FastifyRequest): Promise<number> => {
    req.utilisateur = { id: 1, username: await getUsernameById(t.base, 1) };
    return 1;
  };
  app = await appTest({
    familles: [creerFamilleSkills({ base: t.base })],
    gardes: {
      session: async (req) => void (await identifier(req)),
      admin: async (req) => {
        const ligne = await ligneUtilisateur(t.base, await identifier(req));
        if (!ligne || Number(ligne.is_admin) !== 1) throw new HttpError(403, "Admin required");
      },
    },
  });
  rendre = () => {
    remettreConfig();
    remettreEnv();
  };
});

afterAll(async () => {
  await app.close();
  rendre();
  invalidateSkillsScanCache();
  await t.fermer();
  rmSync(racine, { recursive: true, force: true });
});

describe("export of a skill", () => {
  const exporter = async (nom: string) => {
    const r = await app.inject({ method: "GET", url: `/api/skills/${encodeURIComponent(nom)}/export` });
    return [r.statusCode, r.headers["content-type"], r.headers["content-disposition"]];
  };

  it("a plain name keeps the plain header", async () => {
    expect(await exporter("plain")).toEqual([200, "application/zip", 'attachment; filename="plain.zip"']);
  });

  it("any other name is carried by `filename*` (UTF-8, percent-encoded) with an ASCII fallback, never as it is", async () => {
    expect(await exporter("naïf")).toEqual([
      200,
      "application/zip",
      "attachment; filename=\"na_f.zip\"; filename*=UTF-8''na%C3%AFf.zip",
    ]);
    expect(await exporter("日本語")).toEqual([
      200,
      "application/zip",
      "attachment; filename=\"___.zip\"; filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.zip",
    ]);
    expect(await exporter('a"b')).toEqual([
      200,
      "application/zip",
      "attachment; filename=\"a_b.zip\"; filename*=UTF-8''a%22b.zip",
    ]);
    expect(await exporter("c\nd")).toEqual([
      200,
      "application/zip",
      "attachment; filename=\"c_d.zip\"; filename*=UTF-8''c%0Ad.zip",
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

  it("a truthy scope that is not text answers 500, a falsy one is the default scope, a text that is not a scope answers 400", async () => {
    for (const scope of [5, true, ["user"], { a: 1 }]) {
      const r = await post({ name: "un", body: "corps", scope });
      expect([r.statusCode, r.body], JSON.stringify(scope)).toEqual([500, "Internal Server Error"]);
    }
    for (const [i, scope] of [0, false, [], {}].entries()) {
      const r = await post({ name: `defaut${i}`, body: "corps", scope });
      expect([r.statusCode, JSON.parse(r.body).source], JSON.stringify(scope)).toEqual([200, "user"]);
    }
    const r = await post({ name: "un", body: "corps", scope: "autre" });
    expect([r.statusCode, r.body]).toEqual([400, '{"detail":"scope doit être user, learned ou global"}']);
  });
});

describe("slugFromSkillMd", () => {
  const lire = (texte: string): string => slugFromSkillMd(new TextEncoder().encode(texte));

  it("reads the name of the frontmatter and gives an empty slug when there is none", () => {
    expect(lire("---\nname: Mon Skill é\n---\nx")).toBe("mon-skill-e");
    for (const texte of ["", "no frontmatter", "---\n---\n", "---\nname:\n---\n", "---\nname: [a, b\n---\n"])
      expect(lire(texte), JSON.stringify(texte)).toBe(texte === "---\nname: [a, b\n---\n" ? "a-b" : "");
  });

  it("never raises on 500 seeded arbitrary texts", () => {
    let graine = 7;
    const suivant = (): number => (graine = (graine * 1103515245 + 12345) % 2147483648);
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
      let texte = "";
      for (let k = suivant() % 30; k > 0; k--) texte += alphabet[suivant() % alphabet.length];
      expect(typeof lire(texte)).toBe("string");
    }
  });
});
