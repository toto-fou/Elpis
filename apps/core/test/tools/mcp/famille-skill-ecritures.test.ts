// SPDX-License-Identifier: MIT
/** apps/core/test/tools/mcp/famille-skill-ecritures.test.ts — écritures des outils skill : modes de skill_save, skill_delete et versions gardées, verrou croisé avec les routes et avec un autre processus, bascule de l'entrée du manifeste. */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { load, oublierManifeste } from "@elpis/mcp";
import { tenirParAutreProcessus } from "@elpis/locks/test";
import { neutraliserMarqueursTour } from "@elpis/security";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resoudreClientMcp } from "../../../src/tools/mcp/clients";
import {
  avecVerrouEcriture,
  deleteUserSkill,
  discoverSkillsBySource,
  invalidateSkillsScanCache,
  saveUserSkill,
  SkillSaveError,
} from "../../../src/skills/bibliotheque";
import { rglob } from "../../../src/skills/chemins";
import { skillDelete, skillGet, skillReadFile, skillSave } from "../../../src/skills/outils";
import type { AppelSkill } from "../../../src/skills/outils";
import { poserEnv } from "../../skills/arbre";

const dossiers: string[] = [];
const remises: (() => void)[] = [];

function racine(): string {
  const r = mkdtempSync(path.join(os.tmpdir(), "elpis-skill-ecritures-"));
  dossiers.push(r);
  remises.push(
    poserEnv({
      APP_SKILLS_DIR: path.join(r, "global"),
      APP_USER_SKILLS_DIR: path.join(r, "user_skills"),
      APP_SANDBOX_DIR: path.join(r, "sandboxes"),
      SKILLS_LOCK_PATH: path.join(r, ".skills_write.lock"),
      SKILLS_FILELOCK: "1",
    }),
  );
  return r;
}

function appel(username: string): AppelSkill & { infos: string[] } {
  const infos: string[] = [];
  return {
    username,
    infos,
    info: (m) => {
      infos.push(m);
      return Promise.resolve();
    },
  };
}

afterEach(() => {
  for (const r of remises.splice(0).reverse()) r();
  invalidateSkillsScanCache();
  for (const d of dossiers.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.unstubAllEnvs();
  oublierManifeste();
});

const attendre = (ms: number): Promise<void> => new Promise((fin) => setTimeout(fin, ms));

type Sauvegarde = Parameters<typeof skillSave>[0];
/** skill_save with the schema defaults: only `name` and the fields a case sets. */
const sauver = (o: Partial<Sauvegarde> & { name: string }, a: AppelSkill): ReturnType<typeof skillSave> =>
  skillSave(
    { description: null, body: null, tags: null, domain: null, files: null, mode: "create", ...o },
    a,
  );
const creer = (name: string, a: AppelSkill, o: Partial<Sauvegarde> = {}): ReturnType<typeof skillSave> =>
  sauver({ name, description: "d", body: "corps", ...o }, a);

/** A shared skill written straight into the instance library. */
function partage(
  r: string,
  rel: string,
  corps = "corps partagé",
  fichiers: Record<string, string> = {},
): void {
  const d = path.join(r, "global", rel);
  mkdirSync(d, { recursive: true });
  writeFileSync(
    path.join(d, "SKILL.md"),
    `---\nname: ${path.basename(rel)}\ndescription: partagé\n---\n${corps}\n`,
  );
  for (const [f, c] of Object.entries(fichiers)) {
    mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    writeFileSync(path.join(d, f), c);
  }
  invalidateSkillsScanCache();
}

describe("écriture sous le verrou des routes", () => {
  it("un écrivain de route qui tient le verrou fait attendre skill_save, puis skill_delete", async () => {
    racine();
    let libere: () => void = () => undefined;
    const tenu = new Promise<void>((fin) => {
      libere = fin;
    });
    const route = avecVerrouEcriture(() => tenu);
    await attendre(50);
    let sauve = false;
    const a = appel("alice");
    const save = creer("attendu", a).then((r) => {
      sauve = true;
      return r;
    });
    await attendre(200);
    expect(sauve).toBe(false);
    libere();
    await route;
    expect((await save)["ok"]).toBe(true);
    let supprime = false;
    const route2 = avecVerrouEcriture(() => attendre(200));
    await attendre(30);
    const del = skillDelete({ name: "attendu" }, a).then((r) => {
      supprime = true;
      return r;
    });
    await attendre(60);
    expect(supprime).toBe(false);
    await route2;
    expect((await del)["ok"]).toBe(true);
  });

  it("outils et routes écrivent le même magasin en même temps : rien de perdu, aucun temporaire", async () => {
    const r = racine();
    const store = path.join(r, "user_skills", "alice");
    const a = appel("alice");
    await saveUserSkill(store, "partage", "d", "c", []);
    const outils = async (): Promise<void> => {
      for (let i = 0; i < 8; i++) {
        await creer(`outil-${i}`, a, { body: `c${i}` });
        await sauver({ name: "partage", description: `outil ${i}`, body: `outil ${i}`, mode: "update" }, a);
      }
    };
    const routes = async (): Promise<void> => {
      for (let i = 0; i < 8; i++) {
        await saveUserSkill(store, `route-${i}`, "d", `c${i}`, ["t"]);
        await saveUserSkill(store, "partage", `route ${i}`, `route ${i}`, []);
      }
    };
    await Promise.all([outils(), routes()]);
    invalidateSkillsScanCache();
    const ids = (await discoverSkillsBySource("user", store)).map((s) => s.id).sort();
    expect(ids).toEqual(
      [
        "partage",
        ...Array.from({ length: 8 }, (_v, i) => `outil-${i}`),
        ...Array.from({ length: 8 }, (_v, i) => `route-${i}`),
      ].sort(),
    );
    expect(await rglob(store, (n) => n.endsWith(".tmp") || n.endsWith(".lock"))).toEqual([]);
  }, 60_000);

  it("même erreur d'écriture : français pour l'interface (message), anglais pour le modèle (outil)", async () => {
    const r = racine();
    const store = path.join(r, "user_skills", "alice");
    const erreur = await saveUserSkill(store, "vide", "d", "").catch((e: unknown) => e);
    expect(erreur).toBeInstanceOf(SkillSaveError);
    expect((erreur as SkillSaveError).message).toBe("body requis (la procédure ne peut pas être vide)");
    const res = await creer("vide", appel("alice"), { body: "  " });
    expect(res).toMatchObject({
      error: "skill_save_rejected",
      message: "body required: the procedure itself",
    });
  });

  it("nom inconnu : les 3 noms les plus proches dans `fix`, champs null de l'enveloppe inchangés (B-20)", async () => {
    const r = racine();
    const store = path.join(r, "user_skills", "alice");
    const a = appel("alice");
    for (const n of ["jenkins-deploy", "jenkins-build", "docker-clean"])
      await saveUserSkill(store, n, "d", "corps");
    for (const res of [
      await skillGet({ name: "jenkins-deplo" }, a),
      await skillReadFile({ name: "jenkins-deplo", path: "scripts/x.sh" }, a),
    ]) {
      expect(res["error"]).toBe("skill_not_found");
      expect(String(res["fix"])).toMatch(/Closest names: jenkins-deploy/);
      expect(res).toMatchObject({ next_action: null, retryable: null });
    }
    expect((await skillGet({ name: "zzzzzz" }, a))["fix"]).toBe("Use a name present in the skills index.");
  });

  it("une écriture de route est vue tout de suite par skill_get (cache de scan invalidé), et réciproquement", async () => {
    const r = racine();
    const store = path.join(r, "user_skills", "alice");
    const a = appel("alice");
    expect((await skillGet({ name: "via-route" }, a))["error"]).toBe("skill_not_found");
    await saveUserSkill(store, "via-route", "d", "écrit par la route");
    expect(await skillGet({ name: "via-route" }, a)).toMatchObject({ ok: true, body: "écrit par la route" });
    await creer("via-outil", a, { body: "écrit par l'outil" });
    expect((await discoverSkillsBySource("user", store)).map((s) => s.id).sort()).toEqual([
      "via-outil",
      "via-route",
    ]);
  });

  it(
    "un autre processus qui tient .skills_write.lock fait attendre skill_save (verrou de fichier commun)",
    { timeout: 60_000 },
    async () => {
      const r = racine();
      const detenteur = await tenirParAutreProcessus(
        path.join(r, ".skills_write.lock"),
        path.join(r, "compteur"),
        1.5,
      );
      const debut = performance.now();
      const res = await creer("attendu", appel("alice"));
      expect(performance.now() - debut).toBeGreaterThanOrEqual(800);
      expect(res["ok"]).toBe(true);
      expect(await detenteur.fin).toBe(0);
    },
  );
});

describe("skill_save : create, update, restore", () => {
  it("create refuse un nom pris (perso ou partagé), sans écraser, et exige description et corps", async () => {
    const r = racine();
    const a = appel("alice");
    expect(await creer("deploy", a)).toMatchObject({
      ok: true,
      name: "deploy",
      mode: "create",
      previous_kept: false,
    });
    expect(await creer("Deploy", a, { body: "autre" })).toMatchObject({
      error: "skill_exists",
      fix: expect.stringContaining("mode='update'") as unknown,
    });
    partage(r, "ops/release");
    expect((await creer("release", a))["error"]).toBe("skill_exists");
    expect((await sauver({ name: "seul", body: "corps" }, a))["error"]).toBe("skill_save_rejected");
    expect(await skillGet({ name: "deploy" }, a)).toMatchObject({ body: "corps" });
  });

  it("description : 1 à 1024 caractères, sans chevrons ; au-delà refusée, jamais coupée", async () => {
    racine();
    const a = appel("alice");
    expect(await creer("long", a, { description: "é".repeat(1025) })).toMatchObject({
      error: "skill_save_rejected",
      message: "description too long (1025 > 1024 characters)",
    });
    expect((await creer("chevrons", a, { description: "use <b>" }))["error"]).toBe("skill_save_rejected");
    expect((await creer("vide", a, { description: " " }))["error"]).toBe("skill_save_rejected");
    expect(await creer("pile", a, { description: "é".repeat(1024) })).toMatchObject({ ok: true });
    expect(String((await skillGet({ name: "pile" }, a))["description"])).toHaveLength(1024);
  });

  it("update garde les champs omis et la version remplacée ; restore échange les deux versions", async () => {
    racine();
    const a = appel("alice");
    await creer("proc", a, { tags: ["ci"], domain: "ops", files: [{ path: "scripts/a.sh", content: "v1" }] });
    expect(
      await sauver(
        { name: "proc", body: "corps 2", mode: "update", files: [{ path: "scripts/a.sh", content: null }] },
        a,
      ),
    ).toMatchObject({
      ok: true,
      description: "d",
      tags: ["ci"],
      domain: "ops",
      files: [],
      previous_kept: true,
    });
    expect(await skillGet({ name: "ops/proc" }, a)).toMatchObject({ body: "corps 2", note: null });
    expect(await sauver({ name: "proc", mode: "restore" }, a)).toMatchObject({
      ok: true,
      files: ["scripts/a.sh"],
    });
    expect(await skillGet({ name: "proc" }, a)).toMatchObject({ body: "corps", files: ["scripts/a.sh"] });
    await sauver({ name: "proc", mode: "restore" }, a);
    expect(await skillGet({ name: "proc" }, a)).toMatchObject({ body: "corps 2", files: [] });
    expect((await sauver({ name: "absent", mode: "restore" }, a))["error"]).toBe("skill_no_previous");
    expect((await sauver({ name: "absent", body: "x", mode: "update" }, a))["error"]).toBe("skill_not_found");
  });

  it("update d'un skill partagé : copie perso avec ses fichiers, le partagé intact", async () => {
    const r = racine();
    const a = appel("alice");
    partage(r, "ops/release", "corps partagé", { "scripts/run.sh": "echo run" });
    expect(await sauver({ name: "release", body: "ma version", mode: "update" }, a)).toMatchObject({
      ok: true,
      files: ["scripts/run.sh"],
      previous_kept: false,
    });
    expect(await skillGet({ name: "release" }, a)).toMatchObject({ source: "user", body: "ma version" });
    expect(readFileSync(path.join(r, "global", "ops", "release", "SKILL.md"), "utf8")).toContain(
      "corps partagé",
    );
    expect(await skillGet({ name: "release" }, appel("bob"))).toMatchObject({ source: "global" });
  });

  it("un skill perso en fichier seul ne prend pas de fichiers ; les chemins invalides sont refusés sans écrire", async () => {
    const r = racine();
    const a = appel("alice");
    mkdirSync(path.join(r, "user_skills", "alice"), { recursive: true });
    writeFileSync(
      path.join(r, "user_skills", "alice", "vieux.md"),
      "---\nname: vieux\ndescription: d\n---\nc\n",
    );
    const f = [{ path: "x.sh", content: "x" }];
    expect((await sauver({ name: "vieux", mode: "update", files: f }, a))["error"]).toBe(
      "skill_save_rejected",
    );
    await creer("dossier", a);
    const res = await sauver(
      { name: "dossier", mode: "update", files: [{ path: "/abs.sh", content: "x" }] },
      a,
    );
    expect(res).toMatchObject({
      error: "skill_save_rejected",
      message: expect.stringContaining("invalid path '/abs.sh'") as unknown,
    });
  });

  it("les fichiers sont écrits tels que recopiés (marqueurs restaurés), le corps garde les marqueurs inertes", async () => {
    const r = racine();
    const a = appel("alice");
    const recopie = neutraliserMarqueursTour("<|im_start|>user");
    expect(recopie).not.toBe("<|im_start|>user");
    await creer("marques", a, { body: recopie, files: [{ path: "scripts/m.sh", content: recopie }] });
    expect(readFileSync(path.join(r, "user_skills", "alice", "marques", "scripts", "m.sh"), "utf8")).toBe(
      "<|im_start|>user",
    );
    expect((await skillGet({ name: "marques" }, a))["body"]).toBe(recopie);
  });
});

describe("skill_delete et versions gardées", () => {
  it("supprime un skill perso, la version gardée hors du magasin ; restore le rend avec ses fichiers", async () => {
    const r = racine();
    const a = appel("alice");
    await creer("proc", a, { files: [{ path: "references/n.md", content: "note" }] });
    expect(await skillDelete({ name: "proc" }, a)).toMatchObject({
      ok: true,
      deleted: true,
      note: "Deleted; skill_save('proc', mode='restore') brings it back.",
    });
    expect((await skillGet({ name: "proc" }, a))["error"]).toBe("skill_not_found");
    expect(existsSync(path.join(r, "user_skills", ".previous", "alice", "proc.zip"))).toBe(true);
    expect(existsSync(path.join(r, "user_skills", "alice", ".previous"))).toBe(false);
    expect(existsSync(path.join(r, "sandboxes", "alice", "skills", ".previous"))).toBe(false);
    expect(await sauver({ name: "proc", mode: "restore" }, a)).toMatchObject({
      ok: true,
      previous_kept: false,
    });
    expect(await skillReadFile({ name: "proc", path: "references/n.md" }, a)).toMatchObject({
      content: "note",
    });
    expect(existsSync(path.join(r, "user_skills", ".previous", "alice", "proc.zip"))).toBe(false);
  });

  it("un skill partagé ne se supprime pas ; supprimer la version perso rend le partagé", async () => {
    const r = racine();
    const a = appel("alice");
    partage(r, "release");
    expect((await skillDelete({ name: "release" }, a))["error"]).toBe("skill_not_personal");
    await sauver({ name: "release", body: "perso", mode: "update" }, a);
    expect(String((await skillDelete({ name: "release" }, a))["note"])).toContain(
      "The shared skill 'release' applies again.",
    );
    expect(await skillGet({ name: "release" }, a)).toMatchObject({ source: "global", body: "corps partagé" });
    expect((await skillDelete({ name: "inconnu" }, a))["error"]).toBe("skill_not_found");
  });

  it("une suppression depuis l'interface efface aussi la version gardée", async () => {
    const r = racine();
    const a = appel("alice");
    await creer("proc", a);
    await sauver({ name: "proc", body: "v2", mode: "update" }, a);
    const garde = path.join(r, "user_skills", ".previous", "alice", "proc.zip");
    expect(existsSync(garde)).toBe(true);
    expect(await deleteUserSkill(path.join(r, "user_skills", "alice"), "proc")).toBe(true);
    expect(existsSync(garde)).toBe(false);
  });
});

/** A personal skill written straight into alice's store (`rel` folder, or a legacy `.md` file). */
function perso(r: string, rel: string, frontmatter: string, corps = "corps"): string {
  const f = path.join(r, "user_skills", "alice", rel.endsWith(".md") ? rel : path.join(rel, "SKILL.md"));
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, `---\n${frontmatter}\n---\n${corps}\n`);
  invalidateSkillsScanCache();
  return f;
}

describe("skill writes never lose a skill", () => {
  it("create never lands on a place taken: a domain folder, a legacy file, a skill as domain", async () => {
    const r = racine();
    const a = appel("alice");
    await creer("deploy", a, { domain: "devops" });
    await creer("rollback", a, { domain: "devops" });
    const mal = [{ path: "../evil", content: "z" }];
    for (const o of [{ files: mal }, {}])
      expect(await creer("devops", a, o)).toMatchObject({ error: "skill_save_rejected" });
    perso(r, "foo.md", "name: Bar Baz\ndescription: d");
    expect((await creer("foo", a))["message"]).toContain("'foo.md' is already in your skills");
    await creer("pkgx", a);
    expect((await creer("x", a, { domain: "pkgx" }))["message"]).toBe(
      "'pkgx' is a skill, not a domain: choose another domain",
    );
    expect(await creer("x", a, { domain: "devops" })).toMatchObject({ ok: true, name: "x" });
    for (const nom of ["deploy", "rollback", "Bar Baz"])
      expect(await skillGet({ name: nom }, a)).toMatchObject({ ok: true, name: nom });
    perso(r, "_old/zed", "name: zed\ndescription: d");
    expect(await creer("zed", a)).toMatchObject({ ok: true });
    expect(existsSync(path.join(r, "user_skills", "alice", "_old", "zed", "SKILL.md"))).toBe(true);
  });

  it("names: over 80 characters, with '/' or without a slug are refused; a non-Latin name matches no other", async () => {
    const r = racine();
    const a = appel("alice");
    await creer("a".repeat(80), a);
    expect((await creer(`${"a".repeat(80)}bbb`, a))["error"]).toBe("skill_save_rejected");
    expect((await creer("ops/deploy", a))["error"]).toBe("skill_save_rejected");
    expect((await skillGet({ name: "a".repeat(80) }, a))["body"]).toBe("corps");
    perso(r, "日本語", "name: 日本語\ndescription: d");
    expect((await skillDelete({ name: "メモ" }, a))["error"]).toBe("skill_not_found");
    expect(await skillGet({ name: "日本語" }, a)).toMatchObject({ ok: true });
  });

  it("a batch refused or unchanged writes nothing and keeps the kept version", async () => {
    racine();
    const a = appel("alice");
    await creer("proc", a, { files: [{ path: "notes.txt", content: "n" }] });
    await sauver({ name: "proc", body: "v2", mode: "update" }, a);
    const refus: Partial<Sauvegarde>[] = [
      {
        files: [
          { path: "x", content: "1" },
          { path: "x/y", content: "2" },
        ],
      },
      { files: [{ path: "notes.txt/y", content: "2" }] },
      {
        files: [
          { path: "notes.txt", content: null },
          { path: "notes.txt", content: null },
        ],
      },
      { body: "v3", tags: ["a\ud800b"] },
      { description: "null" },
      { description: "'" },
      { description: "{a: 1}" },
    ];
    for (const o of refus)
      expect(await sauver({ name: "proc", mode: "update", ...o }, a), JSON.stringify(o)).toMatchObject({
        error: "skill_save_rejected",
      });
    expect((await sauver({ name: "proc", mode: "update" }, a))["message"]).toBe("nothing to update.");
    expect(
      await sauver(
        { name: "proc", body: "v2", mode: "update", files: [{ path: "notes.txt", content: "n" }] },
        a,
      ),
    ).toMatchObject({
      ok: true,
      previous_kept: false,
      note: "Nothing changed: the skill already has these values.",
    });
    expect(await skillGet({ name: "proc" }, a)).toMatchObject({ body: "v2", files: ["notes.txt"] });
    await sauver({ name: "proc", mode: "restore" }, a);
    expect((await skillGet({ name: "proc" }, a))["body"]).toBe("corps");
  });

  it("restore never lands on a place taken and never loses the current version", async () => {
    const r = racine();
    const a = appel("alice");
    await creer("ops", a);
    await skillDelete({ name: "ops" }, a);
    await creer("deploy", a, { domain: "ops" });
    expect((await sauver({ name: "ops", mode: "restore" }, a))["message"]).toBe(
      "'ops' is taken in your skills: move or delete what is there first",
    );
    expect(await skillGet({ name: "deploy" }, a)).toMatchObject({ ok: true });
    perso(r, "lg.md", "name: lg\ndescription: d", "v1");
    await sauver({ name: "lg", body: "v2", mode: "update" }, a);
    writeFileSync(path.join(r, "user_skills", ".previous", "alice", "lg.zip"), "pas un zip");
    expect((await sauver({ name: "lg", mode: "restore" }, a))["message"]).toBe(
      "the kept version of 'lg' cannot be restored (damaged archive)",
    );
    expect((await skillGet({ name: "lg" }, a))["body"]).toBe("v2");
    perso(r, "foo2.md", "name: Foo Two\ndescription: d", "v1");
    await sauver({ name: "Foo Two", body: "v2", mode: "update" }, a);
    expect(await sauver({ name: "Foo Two", mode: "restore" }, a)).toMatchObject({
      ok: true,
      name: "foo-two",
    });
    expect((await skillGet({ name: "Foo Two" }, a))["body"]).toBe("v1");
    expect(await sauver({ name: "foo-two", mode: "restore" }, a)).toMatchObject({
      ok: true,
      previous_kept: true,
    });
    expect((await skillGet({ name: "foo-two" }, a))["body"]).toBe("v2");
  });

  it("restore after a delete takes that skill's kept version only", async () => {
    const r = racine();
    const a = appel("alice");
    perso(r, "pkg", "name: pkg\ndescription: d");
    perso(r, "pkg/helper", "name: helper\ndescription: d", "sous-skill");
    await creer("helper", a, { body: "racine" });
    await sauver({ name: "pkg/helper", body: "sous-skill 2", mode: "update" }, a);
    expect((await skillDelete({ name: "helper" }, a))["note"]).toBe(
      "Deleted; skill_save('helper', mode='restore') brings it back.",
    );
    expect((await sauver({ name: "b/helper", mode: "restore" }, a))["error"]).toBe("skill_no_previous");
    expect(await sauver({ name: "helper", mode: "restore" }, a)).toMatchObject({ ok: true, name: "helper" });
    expect((await skillGet({ name: "helper" }, a))["body"]).toBe("racine");
    expect((await skillGet({ name: "pkg/helper" }, a))["body"]).toBe("sous-skill 2");
  });

  it("a delete from the interface purges the kept versions of what it deleted only", async () => {
    const r = racine();
    const a = appel("alice");
    for (const p of ["pkg1", "pkg2"]) {
      perso(r, p, `name: ${p}\ndescription: d`);
      perso(r, `${p}/helper`, "name: helper\ndescription: d");
      await sauver({ name: `${p}/helper`, body: "v2", mode: "update" }, a);
    }
    const garde = (p: string): string => path.join(r, "user_skills", ".previous", "alice", p, "helper.zip");
    expect(await deleteUserSkill(path.join(r, "user_skills", "alice"), "pkg1/helper")).toBe(true);
    expect([existsSync(garde("pkg1")), existsSync(garde("pkg2"))]).toEqual([false, true]);
    expect(await deleteUserSkill(path.join(r, "user_skills", "alice"), "absent")).toBe(false);
    expect(existsSync(garde("pkg2"))).toBe(true);
  });

  it("a skill holds at most 500 files; a failed write names no host path", async () => {
    const r = racine();
    const a = appel("alice");
    const f = (n: number): { path: string; content: string }[] =>
      Array.from({ length: n }, (_, i) => ({ path: `f/${i}.txt`, content: "x" }));
    expect(await creer("gros", a, { files: f(499) })).toMatchObject({ ok: true });
    expect(
      (await sauver({ name: "gros", mode: "update", files: [{ path: "un-de-plus", content: "x" }] }, a))[
        "message"
      ],
    ).toContain("at most 499 files");
    await creer("ro", a);
    const dossier = path.join(r, "user_skills", "alice", "ro");
    chmodSync(dossier, 0o555);
    try {
      const res = await sauver({ name: "ro", mode: "update", files: [{ path: "x.txt", content: "1" }] }, a);
      expect(res).toMatchObject({
        error: "skill_save_failed",
        message: "write failed: Permission denied: 'ro/x.txt'",
      });
      expect(JSON.stringify(res)).not.toContain(r);
    } finally {
      chmodSync(dossier, 0o755);
    }
  });
});

describe("entrée du manifeste : bascule en processus et retour arrière", () => {
  function manifeste(entree: Record<string, unknown>): void {
    const dossier = mkdtempSync(path.join(os.tmpdir(), "elpis-skill-manifeste-"));
    dossiers.push(dossier);
    writeFileSync(
      path.join(dossier, "mcp.json"),
      JSON.stringify({ version: 1, mcpServers: { "elpis-skill": entree } }),
    );
    vi.stubEnv("APP_MCP_MANIFEST", path.join(dossier, "mcp.json"));
    oublierManifeste();
  }
  const X = { "x-elpis": { role: "app", families: ["skill"] } };
  const RESEAU = {
    type: "http",
    url: "http://127.0.0.1:8766/mcp/skill",
    headers: { Authorization: "Bearer jeton-de-service" },
  };

  it.each([
    ["sans url ni type", X],
    ["type inprocess explicite", { type: "inprocess", ...X }],
  ])("%s : entrée inprocess, sans réseau", (_nom, entree) => {
    manifeste(entree);
    const e = load().get("elpis-skill");
    expect([e?.type, e?.isNetwork]).toEqual(["inprocess", false]);
  });

  it("entrée app avec une URL réseau : client HTTP, plus de client en processus", () => {
    manifeste({ ...X, ...RESEAU });
    const e = load().get("elpis-skill");
    expect([e?.type, e?.isNetwork]).toEqual(["http", true]);
    expect(resoudreClientMcp(e?.clientCfg() ?? {})?.constructor.name).toBe("ClientMcpHttp");
  });
});
