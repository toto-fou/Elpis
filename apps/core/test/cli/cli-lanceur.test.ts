// SPDX-License-Identifier: MIT
/** apps/core/test/cli/cli-lanceur.test.ts — réglages lus par le lanceur (réponse de chaque question pour chaque config.json, environnement et unité), contrôles fs-local et réglages du doctor. */
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { overrideConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { dataPaths, fsLocal, printSetting } from "../../src/cli/diagnostic";
import { configPaths, writeFolders, QUESTIONS, answerQuestion } from "../../src/cli/launcher";

/** Questions enregistrées (`ecritures`, `chemins` et `preview-port` ont leurs propres tests plus bas). */
const FIGEES = QUESTIONS.filter((q) => !["ecritures", "chemins", "preview-port"].includes(q));

const V = JSON.parse(readFileSync(new URL("../vecteurs/lanceur.json", import.meta.url), "utf-8")) as {
  configs: (string | null)[];
  cas: {
    config: number;
    env: Record<string, string>;
    unites: string[];
    reponses: Record<string, string>;
  }[];
};

let dossier: string;

beforeAll(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-cli-lanceur-"));
});

afterAll(() => {
  rmSync(dossier, { recursive: true, force: true });
});

describe("réglages du lanceur", () => {
  it("port of the web preview: the one set, else 8444", () => {
    const answer = (https: unknown) => {
      const file = join(dossier, "preview.json");
      writeFileSync(file, JSON.stringify({ security: { https } }));
      return answerQuestion("preview-port", { env: { APP_CONFIG_PATH: file } });
    };
    expect(
      [{ preview_port: 8797 }, {}, { preview_port: "x" }, { preview_port: 70000 }, null].map(answer),
    ).toEqual(["8797", ...Array<string>(4).fill("8444")]);
  });

  it("toutes les questions ont leurs vecteurs", () => {
    expect(V.cas.length).toBeGreaterThan(400);
    expect(V.configs.some((c) => c?.includes(": NaN}"))).toBe(true);
    for (const c of V.cas) expect(Object.keys(c.reponses).sort()).toEqual([...FIGEES].sort());
  });

  it("mêmes réponses pour chaque config.json, environnement et unité présente", () => {
    const chemin = join(dossier, "config.json");
    const ecarts: unknown[] = [];
    for (const c of V.cas) {
      const contenu = V.configs[c.config];
      const sources = {
        env: { APP_CONFIG_PATH: chemin, ...c.env },
        exists: (p: string) => (p.endsWith(".service") ? c.unites.includes(p) : existsSync(p)),
      };
      if (contenu === null || contenu === undefined) {
        if (existsSync(chemin)) unlinkSync(chemin);
      } else writeFileSync(chemin, contenu, "utf-8");
      for (const q of FIGEES) {
        const obtenue = answerQuestion(q, sources);
        const voulue = c.reponses[q];
        if (obtenue !== voulue)
          ecarts.push({ config: contenu, env: c.env, unites: c.unites, q, obtenue, voulue });
      }
    }
    expect(ecarts).toEqual([]);
  });
});

describe("dossiers d'écriture hors du dépôt", () => {
  const avec = (conf: unknown, env: Record<string, string> = {}): string => {
    const chemin = join(dossier, "ecritures.json");
    writeFileSync(chemin, JSON.stringify(conf), "utf-8");
    return writeFolders({ env: { APP_CONFIG_PATH: chemin, ...env } });
  };

  it("cache Office, historique des fichiers et destination montée, chemins absolus seulement", () => {
    expect(avec({})).toBe("");
    expect(
      avec(
        {
          office_preview: { cache_dir: "/srv/o" },
          backup: { remote: { connector: "mounted", dest_path: "/mnt/s" } },
        },
        { APP_FILE_HISTORY_DIR: "/srv/h" },
      ).split("\n"),
    ).toEqual(["toolhost\t/srv/o", "toolhost\t/srv/h", "main admin\t/mnt/s"]);
    expect(avec({ office_preview: { cache_dir: "relatif" } }, { APP_OFFICE_CACHE_DIR: "/e" })).toBe(
      "toolhost\t/e",
    );
    expect(avec({ backup: { remote: { connector: "sftp", dest_path: "/mnt/s" } } })).toBe("");
  });

  it("a bare NaN elsewhere in config.json does not hide the write folders", () => {
    const chemin = join(dossier, "nan.json");
    writeFileSync(
      chemin,
      '{"llm": {"temperature": NaN}, "office_preview": {"cache_dir": "/srv/o"}}',
      "utf-8",
    );
    expect(writeFolders({ env: { APP_CONFIG_PATH: chemin } })).toBe("toolhost\t/srv/o");
  });

  it("chemins de config.json pour les avertissements d'un compte par service : valeur à caractère de contrôle écartée", () => {
    const chemin = join(dossier, "chemins.json");
    const lire = (conf: unknown): string => {
      writeFileSync(chemin, JSON.stringify(conf), "utf-8");
      return configPaths({ env: { APP_CONFIG_PATH: chemin } });
    };
    expect(lire({})).toBe("");
    expect(
      lire({
        app: { sandbox_dir: "/srv/bacs", db_path: "donnees/app.db", memory_dir: "/x\nExecStartPre=+/bin/sh" },
        rag: { store_dir: "/srv/rag" },
        skins: { dir: 42 },
        backup: { remote: { connector: "mounted", dest_path: "/mnt/s" } },
      }).split("\n"),
    ).toEqual([
      "app.sandbox_dir\t/srv/bacs",
      "app.db_path\tdonnees/app.db",
      "backup.remote.dest_path\t/mnt/s",
    ]);
    expect(answerQuestion("chemins", { env: { APP_CONFIG_PATH: join(dossier, "absent.json") } })).toBe("");
  });
});

describe("contrôles du doctor", () => {
  it("fs-local : « disques locaux » et code 0, sinon la liste et code 1", () => {
    const sortie: string[] = [];
    const s = { sortie: (t: string) => void sortie.push(t), erreur: () => undefined };
    expect(fsLocal(["/srv/elpis/data"], s, "/dev/sda1 / ext4 rw 0 0\n")).toBe(0);
    expect(fsLocal(["/srv/elpis/data", "/srv/x"], s, "srv:/e /srv/elpis nfs4 rw 0 0\n")).toBe(1);
    expect(sortie).toEqual(["local disks\n", "/srv/elpis/data on nfs4\n"]);
  });

  it("dossiers de données : base, bacs, mémoire, skills, historique, exécution", () => {
    const r = overrideConfig({
      DB_PATH: "/i/user_db/app.db",
      SANDBOX_DIR: "/i/sb",
      MEMORY_DIR: "/i/sb",
      SKILLS_DIR: "/i/skills",
      USER_SKILLS_DIR: "/i/user_skills",
      DATA_DIR: "/i",
    });
    try {
      expect(dataPaths({})).toEqual([
        "/i/user_db",
        "/i/sb",
        "/i/sb",
        "/i/skills",
        "/i/user_skills",
        "/i/user_db/file_history",
      ]);
      expect(dataPaths({ APP_FILE_HISTORY_DIR: "/h//", ELPIS_RUNTIME_DIR: " /run/e/ " }).slice(5)).toEqual([
        "/h//",
        "/run/e/",
      ]);
    } finally {
      r();
    }
  });

  it("config : réglage texte, moteur retiré, nom inconnu (code 2)", () => {
    const sorties: string[] = [];
    const s = {
      sortie: (t: string) => void sorties.push(t),
      erreur: (t: string) => void sorties.push(`!${t}`),
    };
    const r = overrideConfig({ SANDBOX_DIR: "/i/sb", DB_BACKEND: "mariadb" });
    try {
      expect(printSetting("SANDBOX_DIR", s)).toBe(0);
      expect(printSetting("base-retiree", s)).toBe(0);
      expect(printSetting("DB_PORT", s)).toBe(2);
      expect(printSetting("inconnu", s)).toBe(2);
    } finally {
      r();
    }
    expect(sorties.slice(0, 2)).toEqual(["/i/sb\n", "oui\n"]);
  });
});
