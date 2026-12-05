// SPDX-License-Identifier: MIT
/** apps/core/test/cli/cli-lanceur.test.ts — réglages que ./elpis lisait par des scripts Python intégrés (vecteurs des scripts figés), contrôles fs-local et réglages du doctor. */
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { surchargerConfig } from "@elpis/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cheminsDeDonnees, fsLocal, reglage } from "../../src/cli/diagnostic";
import { chemins, ecritures, QUESTIONS, repondre } from "../../src/cli/lanceur";

/** Questions du lanceur tirées d'un script Python figé (`ecritures` et `chemins` sont nées en TypeScript). */
const FIGEES = QUESTIONS.filter((q) => q !== "ecritures" && q !== "chemins");

const V = JSON.parse(readFileSync(new URL("../vecteurs/lanceur.json", import.meta.url), "utf-8")) as {
  configs: (string | null)[];
  cas: {
    config: number;
    env: Record<string, string>;
    unites: string[];
    reponses: Record<string, { code: number; sortie: string }>;
  }[];
};

let dossier: string;

beforeAll(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-cli-lanceur-"));
});

afterAll(() => {
  rmSync(dossier, { recursive: true, force: true });
});

/** The config holding a bare NaN. */
const NAN_CONFIG = 39;

/** Réponse attendue d'après le script Python : sortie pour l'écoute et l'unité, code de sortie pour les autres. */
function attendue(q: string, r: { code: number; sortie: string }): string {
  if (q === "ecoute" || q === "unite-base") return r.sortie.trim();
  return r.code === 0 ? "oui" : "non";
}

describe("réglages du lanceur (scripts Python figés)", () => {
  it("toutes les questions ont leurs vecteurs", () => {
    expect(V.cas.length).toBeGreaterThan(400);
    expect(V.configs[NAN_CONFIG]).toContain(": NaN}");
    for (const c of V.cas) expect(Object.keys(c.reponses).sort()).toEqual([...FIGEES].sort());
  });

  it("mêmes réponses pour chaque config.json, environnement et unité présente", () => {
    const chemin = join(dossier, "config.json");
    const ecarts: unknown[] = [];
    for (const c of V.cas) {
      const contenu = V.configs[c.config];
      // Retired rows: a section written as `[]` or `0` (Python's falsy values) stood for an absent one; it is not an object and the question takes its fallback answer.
      if (
        /"(?:security|database|backup|https|remote)": (?:\[\]|0(?![\d.]))|"enabled": \[\]/u.test(
          contenu ?? "",
        )
      )
        continue;
      const sources = {
        env: { APP_CONFIG_PATH: chemin, ...c.env },
        existe: (p: string) => (p.endsWith(".service") ? c.unites.includes(p) : existsSync(p)),
      };
      // A bare NaN in config.json answers as the same file with a finite number there.
      const finite = new Map<string, string>();
      if (c.config === NAN_CONFIG) {
        writeFileSync(chemin, (contenu ?? "").replace(": NaN}", ": 0}"), "utf-8");
        for (const q of FIGEES) finite.set(q, repondre(q, sources));
      }
      if (contenu === null || contenu === undefined) {
        if (existsSync(chemin)) unlinkSync(chemin);
      } else writeFileSync(chemin, contenu, "utf-8");
      for (const q of FIGEES) {
        const obtenue = repondre(q, sources);
        const voulue = finite.get(q) ?? attendue(q, c.reponses[q] as { code: number; sortie: string });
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
    return ecritures({ env: { APP_CONFIG_PATH: chemin, ...env } });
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
    expect(ecritures({ env: { APP_CONFIG_PATH: chemin } })).toBe("toolhost\t/srv/o");
  });

  it("chemins de config.json pour les avertissements d'un compte par service : valeur à caractère de contrôle écartée", () => {
    const chemin = join(dossier, "chemins.json");
    const lire = (conf: unknown): string => {
      writeFileSync(chemin, JSON.stringify(conf), "utf-8");
      return chemins({ env: { APP_CONFIG_PATH: chemin } });
    };
    expect(lire({})).toBe("");
    expect(
      lire({
        app: { sandbox_dir: "/srv/bacs", db_path: "donnees/app.db", memory_dir: "/x\nExecStartPre=+/bin/sh" },
        rag: { store_dir: "/srv/rag" },
        mcp: { servers_dir: 42 },
        backup: { remote: { connector: "mounted", dest_path: "/mnt/s" } },
      }).split("\n"),
    ).toEqual([
      "app.sandbox_dir\t/srv/bacs",
      "app.db_path\tdonnees/app.db",
      "rag.store_dir\t/srv/rag",
      "backup.remote.dest_path\t/mnt/s",
    ]);
    expect(repondre("chemins", { env: { APP_CONFIG_PATH: join(dossier, "absent.json") } })).toBe("");
  });
});

describe("contrôles du doctor", () => {
  it("fs-local : « disques locaux » et code 0, sinon la liste et code 1", () => {
    const sortie: string[] = [];
    const s = { sortie: (t: string) => void sortie.push(t), erreur: () => undefined };
    expect(fsLocal(["/srv/elpis/data"], s, "/dev/sda1 / ext4 rw 0 0\n")).toBe(0);
    expect(fsLocal(["/srv/elpis/data", "/srv/x"], s, "srv:/e /srv/elpis nfs4 rw 0 0\n")).toBe(1);
    expect(sortie).toEqual(["disques locaux\n", "/srv/elpis/data sur nfs4\n"]);
  });

  it("dossiers de données : base, bacs, mémoire, skills, historique, exécution", () => {
    const r = surchargerConfig({
      DB_PATH: "/i/user_db/app.db",
      SANDBOX_DIR: "/i/sb",
      MEMORY_DIR: "/i/sb",
      SKILLS_DIR: "/i/skills",
      USER_SKILLS_DIR: "/i/user_skills",
      PROJECT_ROOT: "/i",
    });
    try {
      expect(cheminsDeDonnees({})).toEqual([
        "/i/user_db",
        "/i/sb",
        "/i/sb",
        "/i/skills",
        "/i/user_skills",
        "/i/user_db/file_history",
      ]);
      expect(
        cheminsDeDonnees({ APP_FILE_HISTORY_DIR: "/h//", ELPIS_RUNTIME_DIR: " /run/e/ " }).slice(5),
      ).toEqual(["/h//", "/run/e/"]);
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
    const r = surchargerConfig({ SANDBOX_DIR: "/i/sb", DB_BACKEND: "mariadb" });
    try {
      expect(reglage("SANDBOX_DIR", s)).toBe(0);
      expect(reglage("base-retiree", s)).toBe(0);
      expect(reglage("DB_PORT", s)).toBe(2);
      expect(reglage("inconnu", s)).toBe(2);
    } finally {
      r();
    }
    expect(sorties.slice(0, 2)).toEqual(["/i/sb\n", "oui\n"]);
  });
});
