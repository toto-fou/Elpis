// SPDX-License-Identifier: MIT
/** apps/toolhost/test/skill-run-vecteurs.test.ts — skill_run family against its recording: resolution, refusals, archive sent to the container, tokens, environment, timeout, output budget, notes and result. */
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { racineTravail } from "@elpis/sandbox";
import type { Dict } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { invalidateSkillsScanCache } from "@elpis/skills";
import { afterEach, describe, expect, it, vi } from "vitest";

import { dossierPersoDuCompte, skillRunScript } from "../src/mcp/skill-run/outil";
import type { AppuisSkillRun, ArgsSkillRun } from "../src/mcp/skill-run/outil";
import { ctxTest, membresTar } from "./aides-skill-run";

type Brut = Record<string, unknown>;
type Entree = [string, string, string, string | number | null, number | null];
const V = JSON.parse(readFileSync(new URL("./vecteurs/skill-run.json", import.meta.url), "utf-8")) as {
  base: Entree[];
  scenarios: Brut[];
};

/** Égalité ET ordre des clés (le modèle lit le JSON dans cet ordre). */
const meme = (obtenu: unknown, attendu: unknown): void => {
  expect(obtenu).toEqual(attendu);
  expect(JSON.stringify(obtenu)).toBe(JSON.stringify(attendu));
};

/** The stamp of a spill file name (seconds, random) written `<T>`. */
const normaliser = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v).replace(/skill-\d+-[0-9a-f]{6}\.log/gu, "skill-<T>.log"));

/** Arbre du scénario sous `base` : modes explicites, dossiers en 0755 sauf mention (comme le générateur). */
function planter(base: string, arbre: Entree[]): void {
  const racines: Record<string, string> = {
    g: path.join(base, "skills"),
    u: path.join(base, "user_skills", "alice"),
    m: path.join(base, "sb", "alice", "skills"),
    U: path.join(base, "user_skills", "JeanDupont"),
  };
  mkdirSync(path.join(base, "skills"), { recursive: true });
  for (const [r, rel, nature, contenu, mode] of arbre) {
    const p = path.join(racines[r] ?? "", rel);
    mkdirSync(path.dirname(p), { recursive: true });
    if (nature === "f") writeFileSync(p, String(contenu));
    else if (nature === "z") {
      writeFileSync(p, "");
      truncateSync(p, Number(contenu));
    } else if (nature === "d") mkdirSync(p, { recursive: true });
    else if (nature === "l") symlinkSync(String(contenu), p);
    if (mode !== null && nature !== "d") chmodSync(p, mode);
  }
  const parcourir = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true }))
      if (e.isDirectory()) {
        chmodSync(path.join(d, e.name), 0o755);
        parcourir(path.join(d, e.name));
      }
  };
  parcourir(base);
  for (const [r, rel, nature, , mode] of arbre)
    if (nature === "d" && mode !== null) chmodSync(path.join(racines[r] ?? "", rel), mode);
}

describe("enregistrement skill_run : outil skill_run_script", () => {
  let restaurer: () => void = () => undefined;
  afterEach(() => {
    restaurer();
    vi.unstubAllEnvs();
    invalidateSkillsScanCache();
  });

  for (const sc of V.scenarios) {
    it(String(sc["nom"]), async () => {
      const base = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-skill-run-vec-")));
      try {
        vi.stubEnv("APP_SKILLS_DIR", path.join(base, "skills"));
        vi.stubEnv("APP_USER_SKILLS_DIR", path.join(base, "user_skills"));
        restaurer = surchargerConfig({ SANDBOX_DIR: path.join(base, "sb") });
        planter(base, sc["arbre"] === "base" ? V.base : (sc["arbre"] as Entree[]));
        invalidateSkillsScanCache();
        const releve: unknown[] = [];
        const appels: Dict[] = [];
        const a: AppuisSkillRun = {
          dossierPerso: dossierPersoDuCompte,
          racine: racineTravail,
          userIdFor: async () => 7,
          uidFor: async () => 7,
          releve: (uid, username) => {
            releve.push(["releve", uid, username, "shell"]);
            const fichiers = (sc["fichiers"] as Dict[] | undefined) ?? [];
            return {
              debut: async () => void releve.push(["debut"]),
              fin: async () => void releve.push(["fin"]),
              attacher: (r) => {
                if (fichiers.length > 0) {
                  r["files_changed"] = fichiers;
                  if (Number(sc["total"] ?? 0) > fichiers.length) r["files_changed_total"] = sc["total"];
                }
                return r;
              },
            };
          },
          executer: async (o) => {
            appels.push({
              tokens: o.tokens,
              sandbox_root: `<racine>${o.sandboxRoot.slice(base.length)}`,
              env_extra: o.envExtra,
              timeout_s: o.timeoutS,
              max_output: o.maxOutput,
              auto_spill_rel: o.autoSpillRel,
              spill_over_chars: o.spillOverChars,
              archive: o.stdin === null || sc["sans_archive"] ? null : membresTar(o.stdin),
              archive_octets: o.stdin === null ? null : o.stdin.length > 0,
              user_id: o.userId,
              username: o.username,
              audit_kind: o.auditKind,
              stream_live: o.streamLive,
            });
            if (sc["pont_erreur"] !== undefined) throw new Error(String(sc["pont_erreur"]));
            return { ...(sc["pont"] as Dict) };
          },
          plancherDebord: () => 7920,
        };
        const args = {
          args: null,
          env: null,
          timeout_sec: null,
          ...(sc["args"] as Dict),
        } as unknown as ArgsSkillRun;
        const notifications: unknown[] = [];
        let sortie: Dict | null = null;
        let erreur: string | null = null;
        try {
          sortie = await skillRunScript(args, ctxTest(sc["meta"] as Dict, notifications), a);
        } catch (e) {
          erreur = (e as Error).message;
        }
        meme(normaliser(sortie), sc["sortie"]);
        expect(erreur).toBe(sc["erreur"]);
        meme(normaliser(appels), sc["appels"]);
        expect(notifications).toEqual(sc["notifications"]);
        expect(releve).toEqual(sc["releve"]);
        if (sc["nom"] === "miroir_seul")
          expect(lstatSync(path.join(base, "sb", "alice", "skills")).isDirectory()).toBe(true);
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    });
  }
});
