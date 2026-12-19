// SPDX-License-Identifier: MIT
/** packages/config/test/donnees-deplacees.test.ts — défauts des dossiers de données (skills perso, skins) : ceux de l'installation standard, voisins de la base quand l'instance est déplacée ; env et config.json toujours prioritaires. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { calculerReglages } from "../src/reglages";

let tmp: string;
let racine: string;

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-donnees-")));
  racine = path.join(tmp, "racine");
  mkdirSync(racine);
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function calculer(env: Record<string, string>, config?: Record<string, unknown>) {
  const cheminConfig = path.join(tmp, "config.json");
  if (config !== undefined) writeFileSync(cheminConfig, JSON.stringify(config));
  const { reglages } = calculerReglages(
    { APP_CONFIG_PATH: cheminConfig, ...env },
    config ?? {},
    racine,
    cheminConfig,
  );
  return reglages;
}

function dossiers(r: ReturnType<typeof calculer>): Record<string, string> {
  return { skills: r.USER_SKILLS_DIR, skins: r.SKINS_DIR };
}

describe("dossiers de données par défaut", () => {
  it("installation standard (base sous <racine>/user_db) : défauts d'origine", () => {
    const r = calculer({});
    expect(dossiers(r)).toEqual({
      skills: path.join(racine, "user_skills"),
      skins: path.join(racine, "user_skins"),
    });
  });

  it("<racine>/user_db lien vers un autre dossier : toujours l'installation standard", () => {
    mkdirSync(path.join(tmp, "ailleurs"));
    symlinkSync(path.join(tmp, "ailleurs"), path.join(racine, "user_db"));
    const r = calculer({});
    expect(dossiers(r)).toEqual({
      skills: path.join(racine, "user_skills"),
      skins: path.join(racine, "user_skins"),
    });
  });

  it("<racine>/user_db/app.db lien vers un fichier ailleurs : toujours l'installation standard (on regarde le chemin écrit, pas la cible)", () => {
    mkdirSync(path.join(tmp, "ailleurs"));
    writeFileSync(path.join(tmp, "ailleurs", "app.db"), "");
    mkdirSync(path.join(racine, "user_db"));
    symlinkSync(path.join(tmp, "ailleurs", "app.db"), path.join(racine, "user_db", "app.db"));
    for (const env of [{}, { APP_DB_PATH: path.join(racine, "user_db", "app.db") }] as Record<
      string,
      string
    >[]) {
      expect(dossiers(calculer(env)).skills).toBe(path.join(racine, "user_skills"));
    }
  });

  it("base déplacée par APP_DB_PATH : les deux dossiers suivent le dossier de la base, rien n'est créé hors des données", () => {
    const base = path.join(tmp, "donnees", "db");
    const r = calculer({ APP_DB_PATH: path.join(base, "app.db") });
    expect(dossiers(r)).toEqual({
      skills: path.join(base, "user_skills"),
      skins: path.join(base, "user_skins"),
    });
    expect(existsSync(path.join(racine, "user_skills"))).toBe(false);
  });

  it("base déplacée par app.db_path (relatif à la racine) dans config.json", () => {
    const r = calculer({}, { app: { db_path: "donnees/app.db" } });
    const base = path.join(racine, "donnees");
    expect(dossiers(r)).toEqual({
      skills: path.join(base, "user_skills"),
      skins: path.join(base, "user_skins"),
    });
  });

  it("base déplacée mais données déjà dans les dossiers d'origine : conservées tant que le voisin de la base n'existe pas", () => {
    const base = path.join(tmp, "donnees");
    const env = { APP_DB_PATH: path.join(base, "app.db") };
    mkdirSync(path.join(racine, "user_skills"));
    writeFileSync(path.join(racine, "user_skills", "alice"), "");
    mkdirSync(path.join(racine, "user_skins"));
    expect(dossiers(calculer(env))).toEqual({
      skills: path.join(racine, "user_skills"),
      skins: path.join(base, "user_skins"),
    });
    mkdirSync(path.join(base, "user_skills"), { recursive: true });
    expect(dossiers(calculer(env)).skills).toBe(path.join(base, "user_skills"));
  });

  it("réglage explicite égal au défaut d'origine sur une base déplacée : respecté", () => {
    const r = calculer(
      { APP_DB_PATH: path.join(tmp, "donnees", "app.db") },
      { skins: { dir: "user_skins" }, skills: { user_dir: "user_skills" } },
    );
    expect(r.SKINS_DIR).toBe(path.join(racine, "user_skins"));
    expect(r.USER_SKILLS_DIR).toBe(path.join(racine, "user_skills"));
  });

  it("env et config.json restent prioritaires, un par un, même sur une base déplacée", () => {
    const base = path.join(tmp, "donnees");
    const r = calculer(
      { APP_DB_PATH: path.join(base, "app.db") },
      { skills: { user_dir: "mes-skills" }, skins: { dir: path.join(tmp, "mes-skins") } },
    );
    expect(dossiers(r)).toEqual({
      skills: path.join(racine, "mes-skills"),
      skins: path.join(tmp, "mes-skins"),
    });
    const env = calculer({
      APP_DB_PATH: path.join(base, "app.db"),
      APP_USER_SKILLS_DIR: path.join(tmp, "s"),
      APP_SKINS_DIR: "peaux",
    });
    expect(dossiers(env)).toEqual({
      skills: path.join(tmp, "s"),
      skins: path.join(racine, "peaux"),
    });
  });

  it("former folder of uploaded MCP servers: its variable and its setting are ignored, nothing is created", () => {
    const r = calculer(
      { MCP_SERVERS_DIR: path.join(tmp, "from-env") },
      { mcp: { servers_dir: path.join(tmp, "from-file") } },
    );
    expect(Object.keys(r)).not.toContain("MCP_SERVERS_DIR");
    expect(readdirSync(tmp).sort()).toEqual(["config.json", "racine"]);
  });
});

describe("ELPIS_DATA_DIR: one setting places the whole data folder", () => {
  const paths = (r: ReturnType<typeof calculer>): Record<string, string> => ({
    base: r.DB_PATH,
    token: r.LOCAL_MCP_TOKEN_FILE,
    sandboxes: r.SANDBOX_DIR,
    memory: r.MEMORY_DIR,
    instanceSkills: r.SKILLS_DIR,
    ...dossiers(r),
  });
  const under = (dir: string): Record<string, string> => ({
    base: path.join(dir, "user_db", "app.db"),
    token: path.join(dir, "user_db", ".local_mcp_token"),
    sandboxes: path.join(dir, "user_sandboxes"),
    memory: path.join(dir, "user_db", "memoire"),
    instanceSkills: path.join(dir, "user_db", "global_skills"),
    skills: path.join(dir, "user_skills"),
    skins: path.join(dir, "user_skins"),
  });
  let data: string;
  beforeEach(() => {
    data = path.join(tmp, "data");
    mkdirSync(data);
  });

  it.each([{}, { ELPIS_DATA_DIR: "" }, { ELPIS_DATA_DIR: "  " }])(
    "%j: the data stays in the code folder",
    (env) => {
      const r = calculer(env as Record<string, string>);
      expect([r.DATA_DIR, paths(r)]).toEqual([racine, under(racine)]);
    },
  );

  it("every data path follows it, the relative ones of config.json too; the code stays where it is", () => {
    const file = {
      app: { db_path: "user_db/app.db", sandbox_dir: "user_sandboxes", memory_dir: "user_db/memoire" },
      skills: { dir: "user_db/global_skills", user_dir: "user_skills" },
      skins: { dir: "user_skins" },
    };
    for (const config of [{}, file]) {
      const r = calculer({ ELPIS_DATA_DIR: data }, config);
      expect([r.DATA_DIR, r.PROJECT_ROOT, paths(r)]).toEqual([data, racine, under(data)]);
      expect(r.SYSTEM_PROMPT_DEFAULT_PATH).toBe(path.join(racine, "apps/core/systems/CHATBOT_SYSTEM.md"));
    }
  });

  it("a prompt edited from the console is read from the data folder, never from the code folder", () => {
    for (const [dir, text] of [
      [racine, "Code folder"],
      [data, "Data folder"],
    ] as const) {
      mkdirSync(path.join(dir, "user_db/systems"), { recursive: true });
      writeFileSync(path.join(dir, "user_db/systems/CHATBOT_SYSTEM.md"), text);
    }
    expect(calculer({ ELPIS_DATA_DIR: data }).SYSTEM_PROMPT_DEFAULT).toBe("Data folder");
  });

  it("an absolute path still wins, one by one; a base moved elsewhere keeps its neighbours", () => {
    const r = calculer(
      { ELPIS_DATA_DIR: data, APP_DB_PATH: path.join(tmp, "db", "app.db") },
      { app: { sandbox_dir: path.join(tmp, "bays") } },
    );
    expect(paths(r)).toEqual({
      ...under(data),
      base: path.join(tmp, "db", "app.db"),
      token: path.join(tmp, "db", ".local_mcp_token"),
      sandboxes: path.join(tmp, "bays"),
      skills: path.join(tmp, "db", "user_skills"),
      skins: path.join(tmp, "db", "user_skins"),
    });
  });

  it("a link is resolved", () => {
    symlinkSync(data, path.join(tmp, "link"));
    expect(calculer({ ELPIS_DATA_DIR: path.join(tmp, "link") }).DATA_DIR).toBe(data);
  });

  it("a relative value, a missing folder or a file stops the start: an empty instance would open instead", () => {
    writeFileSync(path.join(tmp, "file"), "");
    for (const value of ["../data", "~/data", path.join(tmp, "missing"), path.join(tmp, "file")])
      expect(() => calculer({ ELPIS_DATA_DIR: value })).toThrow(`ELPIS_DATA_DIR: ${value} is not`);
    expect(readdirSync(tmp).sort()).toEqual(["data", "file", "racine"]);
  });
});
