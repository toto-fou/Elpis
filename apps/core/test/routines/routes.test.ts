// SPDX-License-Identifier: MIT
/** apps/core/test/routines/routes.test.ts — routes /api/routines rejouées contre le routeur Python (vecteurs) : validations, cloisonnement, run immédiat, arrêt, déclencheur webhook ; secret jamais relu. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HttpError } from "@elpis/common";
import { reinitialiserCaches, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyInstance } from "fastify";
import { configurerCoffre } from "@elpis/security";
import { afterEach, describe, expect, it, vi } from "vitest";

import { installerPortsSkills } from "../../src/skills/routes";
import { creerFamilleRoutines, filtreWebhook } from "../../src/routines/routes";
import { validerHistorique } from "../../src/routines/validation";
import { brancherLlm } from "../../src/llm/branchement";
import { Planificateur, REGLAGES } from "../../src/routines/planificateur";
import { invalidateSkillsScanCache } from "../../src/skills/bibliotheque";
import { appTest } from "../aides";
import { sansAgentsDeRoutine } from "../ecart-routines-sans-agents";
import { ecrireArbre, poserEnv } from "../skills/arbre";
import { nativeLayerReply } from "../native-layer-replies";
import { astral } from "../vecteurs-moteur";

/** Clé du coffre de l'essai (secrets de webhook chiffrés), jamais celle du système. */
configurerCoffre({
  cleEnv: randomBytes(32).toString("base64"),
  systeme: "/nonexistent/vault.key",
  repli: "/nonexistent/.vault.key",
});

type Etape = [string | null, string, string | number, string | null, number?];

const V = JSON.parse(readFileSync(new URL("../vecteurs/routes-routines.json", import.meta.url), "utf-8")) as {
  comptes: [string, number][];
  global: Record<string, string>;
  perso_bob: Record<string, string>;
  sql: [string, unknown[]][];
  t0: number;
  pas: number;
  cap: number;
  boot_id: string;
  etapes: Etape[];
  ids: Record<string, number>;
  reponses: { statut: number; corps: string }[];
  annules: [number, string][];
};

/** Retired rows, by step: the reply of the native HTTP layer and why it differs from the recording. */
const NATIVE_REPLIES: Readonly<Record<number, { statut: number; corps: string }>> = {
  // Unreadable body (invalid JSON, Infinity, NaN): the layer's one 400.
  3: { statut: 400, corps: '{"detail":"Corps JSON invalide."}' },
  19: { statut: 400, corps: '{"detail":"Corps JSON invalide."}' },
  20: { statut: 400, corps: '{"detail":"Corps JSON invalide."}' },
  67: { statut: 400, corps: '{"detail":"Corps JSON invalide."}' },
  124: { statut: 400, corps: '{"detail":"Corps JSON invalide."}' },
  // Body absent or not an object: the layer's 422.
  4: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body"],"msg":"type invalide (objet attendu)","input":null}]}',
  },
  5: {
    statut: 422,
    corps: '{"detail":[{"type":"invalid_type","loc":["body"],"msg":"champ requis","input":null}]}',
  },
  6: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body"],"msg":"type invalide (objet attendu)","input":null}]}',
  },
  // A type the contract schema checks: the layer's 422.
  7: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","name"],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  9: {
    statut: 422,
    corps: '{"detail":[{"type":"invalid_type","loc":["body","name"],"msg":"champ requis","input":null}]}',
  },
  11: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","cron"],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  12: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","cron"],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  15: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","mcp_servers"],"msg":"type invalide (liste attendu)","input":null}]}',
  },
  16: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","active_mcp_servers"],"msg":"type invalide (liste attendu)","input":null}]}',
  },
  18: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_union","loc":["body","trigger_after_id"],"msg":"valeur invalide","input":null}]}',
  },
  28: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","trigger_after_on"],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  37: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","notify_on"],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  39: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","model"],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  41: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","system_prompt"],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  45: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","task_prompt"],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  47: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","skills"],"msg":"type invalide (liste attendu)","input":null}]}',
  },
  49: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","skills",0],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  126: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","events"],"msg":"type invalide (liste attendu)","input":null}]}',
  },
  128: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["body","events",0],"msg":"type invalide (texte attendu)","input":null}]}',
  },
  // 2.5 is not an integer (Python truncated it to 2).
  22: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_union","loc":["body","trigger_after_id"],"msg":"valeur invalide","input":null}]}',
  },
  // Spaces and underscores are not decimal digits (Python's int() read them).
  23: { statut: 400, corps: '{"detail":"trigger_after_id invalide"}' },
  // An integer beyond 2^53 in the body or the path: the layer's 422 "hors bornes".
  24: {
    statut: 422,
    corps:
      '{"detail":[{"type":"too_big","loc":["body","trigger_after_id"],"msg":"hors bornes","input":null}]}',
  },
  35: {
    statut: 422,
    corps: '{"detail":[{"type":"too_big","loc":["body","notify_keep"],"msg":"hors bornes","input":null}]}',
  },
  65: {
    statut: 422,
    corps: '{"detail":[{"type":"too_big","loc":["path","routine_id"],"msg":"hors bornes","input":null}]}',
  },
  // Decimal text beyond 2^53: the field's own 400.
  25: { statut: 400, corps: '{"detail":"trigger_after_id invalide"}' },
  // `true` and `[3]` are not a count (Python counted True as 1).
  29: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_union","loc":["body","runs_keep"],"msg":"valeur invalide","input":null}]}',
  },
  33: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_union","loc":["body","runs_keep"],"msg":"valeur invalide","input":null}]}',
  },
  // A path integer written "+1" or "1.0" is not ASCII digits.
  63: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["path","routine_id"],"msg":"type invalide (entier attendu)","input":null}]}',
  },
  64: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_type","loc":["path","routine_id"],"msg":"type invalide (entier attendu)","input":null}]}',
  },
  // 2.0 is the integer 2 in JSON and is accepted (see NATIVE_BODIES): the refused case is a fraction.
  30: {
    statut: 422,
    corps:
      '{"detail":[{"type":"invalid_union","loc":["body","runs_keep"],"msg":"valeur invalide","input":null}]}',
  },
};

/** The recorded body of step `i` with each `[from, to]` replaced once. */
function respelled(i: number, ...pairs: readonly (readonly [string, string])[]): string {
  let body = V.etapes[i]?.[3];
  if (typeof body !== "string") throw new Error(`step ${i} has no body`);
  for (const [from, to] of pairs) {
    if (!body.includes(from)) throw new Error(`step ${i} does not hold ${from}`);
    body = body.replace(from, to);
  }
  return body;
}

/** Retired rows whose old reading changed the scenario's state: the body is sent in the JSON form the old layer read it as, so the later steps keep their meaning. */
const NATIVE_BODIES: Readonly<Record<number, string>> = {
  // 2.0 is accepted as the integer 2: a fraction is what is never rounded.
  30: respelled(30, ['"runs_keep": 2.0', '"runs_keep": 2.5']),
  // A server that is not an object was skipped; `shared: 1` and `thinking_mode: 1` were true; a number id and a list name were their Python spelling.
  53: respelled(
    53,
    ['"shared": 1,', '"shared": true,'],
    [' "pas un dict",', ""],
    ['{"id": 12.0, "name": ["liste"], "type": 5}', '{"id": "12.0", "name": "[\'liste\']", "type": 5}'],
    ['"thinking_mode": 1,', '"thinking_mode": true,'],
  ),
  // `false` meant no server; Arabic-Indic digits were read as 12 by Python's int().
  55: respelled(
    55,
    ['"connector_id": false', '"connector_id": null'],
    ['"notify_keep": "\u0661\u0662"', '"notify_keep": "12"'],
  ),
  // 0 and "" were false.
  73: respelled(73, ['"thinking_mode": 0', '"thinking_mode": false'], ['"enabled": ""', '"enabled": false']),
  // 1 was true.
  82: respelled(82, ['"enabled": 1,', '"enabled": true,']),
  // null, 1.0 and true were spelled "None", "1.0" and "True".
  131: respelled(131, ['"", null, 1.0, true,', '"", "None", "1.0", "True",']),
  // 0 was the empty text, a list its Python spelling.
  133: respelled(133, ['"branch": 0', '"branch": ""'], ['"repo": ["a"]', '"repo": "[\'a\']"']),
};

/** Declared statuses that changed: an integer beyond 2^53 is the layer's 422 "hors bornes", no longer the old 400. */
const NATIVE_STATUSES: Readonly<Record<number, number>> = { 26: 422, 66: 422, 104: 422 };

const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const JETON = "5ec2e7".repeat(10) + "abcd";

const gardes = {
  session: (req: { headers: Record<string, unknown>; utilisateur?: unknown }) => {
    const uid = req.headers["x-uid"];
    if (!uid) throw new HttpError(401, "not logged in");
    req.utilisateur = { id: Number(uid), username: null };
  },
};

const leaderFactice = { tenu: false, essayer: async () => false, rendre: async () => undefined };

interface Banc {
  app: FastifyInstance;
  base: BaseDeTest["base"];
  planificateur: Planificateur;
  fermer: () => Promise<void>;
}

/** Comptes, connecteurs, politique et skills des vecteurs ; ports du démarrage posés comme dans `composer`. */
async function monterBanc(moteur: "sqlite" | "postgres"): Promise<Banc> {
  const t: BaseDeTest = ouvrirBaseDeTest(moteur);
  await initialiserBase(t.base);
  for (const [nom, admin] of V.comptes)
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES(?,?,?,?,?)",
      [nom, "s", "h", 0, admin],
    );
  for (const [sql, params] of V.sql) await t.base.run(sql, params as never[]);
  const racine = mkdtempSync(join(tmpdir(), "elpis-routines-routes-"));
  await ecrireArbre(join(racine, "global"), V.global);
  await ecrireArbre(join(racine, "user_skills", "bob"), V.perso_bob);
  const remettreEnv = poserEnv({
    APP_SKILLS_DIR: join(racine, "global"),
    SKILLS_LOCK_PATH: join(racine, ".skills_write.lock"),
    ELPIS_ENGINE_ACCESS_DIR: join(racine, "acces"),
  });
  const remettreConfig = surchargerConfig({
    USER_SKILLS_DIR: join(racine, "user_skills"),
    SANDBOX_DIR: join(racine, "sb"),
  });
  reinitialiserCaches();
  invalidateSkillsScanCache();
  installerPortsSkills(t.base);
  brancherLlm(t.base);
  const planificateur = new Planificateur({ base: t.base, meneur: leaderFactice, bootId: V.boot_id });
  const app = await appTest({
    familles: [creerFamilleRoutines({ base: t.base, planificateur, jetonSecret: () => JETON })],
    gardes,
  });
  return {
    app,
    base: t.base,
    planificateur,
    fermer: async () => {
      await app.close();
      remettreConfig();
      remettreEnv();
      invalidateSkillsScanCache();
      await t.fermer();
      rmSync(racine, { recursive: true, force: true });
    },
  };
}

const capAvant = REGLAGES.perUserCap;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  REGLAGES.perUserCap = capAvant;
});

describe.each(MOTEURS)("routes des routines rejouées contre le Python (%s)", (moteur) => {
  it("réponses identiques étape par étape, arrêt signalé au run, secret jamais relu", async () => {
    const banc = await monterBanc(moteur);
    try {
      REGLAGES.perUserCap = V.cap;
      const lances = vi.spyOn(banc.planificateur, "executerRun").mockResolvedValue(undefined);
      vi.useFakeTimers({ toFake: ["Date"] });
      let saut = 0;
      for (const [i, [nom, methode, chemin, recordedBody, recordedStatus]] of V.etapes.entries()) {
        const corps = NATIVE_BODIES[i] ?? recordedBody;
        const statutTs = NATIVE_STATUSES[i] ?? recordedStatus;
        if (methode === "AVANCER") {
          saut += chemin as number;
          continue;
        }
        vi.setSystemTime((V.t0 + V.pas * i + saut) * 1000);
        const entetes: Record<string, string> = nom ? { "x-uid": String(V.ids[nom]) } : {};
        if (corps !== null) entetes["content-type"] = "application/json";
        const r = await banc.app.inject({
          method: methode as "GET",
          url: chemin as string,
          headers: entetes,
          ...(corps === null ? {} : { payload: Buffer.from(corps, "utf8") }),
        });
        const etiquette = `étape ${i} : ${methode} ${String(chemin)}`;
        if (!String(chemin).endsWith("/webhook/rotate")) expect(r.body, etiquette).not.toContain(JETON);
        if (statutTs !== undefined) {
          expect(r.statusCode, `${etiquette} (écart déclaré)`).toBe(statutTs);
          continue;
        }
        const attendu = NATIVE_REPLIES[i] ?? V.reponses[i]!;
        if (astral(attendu)) continue;
        expect({ statut: r.statusCode, corps: r.body.replaceAll(JETON, "<secret>") }, etiquette).toEqual(
          nativeLayerReply({ ...attendu, corps: sansAgentsDeRoutine(attendu.corps) }),
        );
      }
      expect(lances.mock.calls.map((c) => c[1])).toEqual([1, 3, 5]);
      const annules = (banc.planificateur as unknown as { annulations: Map<string, number> }).annulations;
      expect([...annules.keys()]).toEqual(V.annules.map(([u, c]) => `${u}|${c}`));
    } finally {
      await banc.fermer();
    }
  }, 60_000);
});

describe("validations sans équivalent dans les vecteurs", () => {
  it("prompts are capped at 200,000 UTF-16 units (an emoji counts two)", async () => {
    const banc = await monterBanc("sqlite");
    try {
      const poster = (corps: unknown) =>
        banc.app.inject({
          method: "POST",
          url: "/api/routines",
          headers: { "x-uid": "1", "content-type": "application/json" },
          payload: JSON.stringify(corps),
        });
      const limite = await poster({ name: "A", task_prompt: "\u{1f600}".repeat(100_000) });
      expect([limite.statusCode, limite.json()]).toEqual([200, { id: 1, ok: true }]);
      const trop = await poster({ name: "A", system_prompt: "é".repeat(200_001) });
      expect([trop.statusCode, trop.json()]).toEqual([
        400,
        { detail: "system_prompt trop long (max 200000 caractères)" },
      ]);
    } finally {
      await banc.fermer();
    }
  });

  it("politiques d'accès illisibles : 503 access_check_failed, pas un refus 403", async () => {
    const banc = await monterBanc("sqlite");
    try {
      await banc.base.exec("DROP TABLE user_groups");
      const r = await banc.app.inject({
        method: "POST",
        url: "/api/routines",
        headers: { "x-uid": "1", "content-type": "application/json" },
        payload: JSON.stringify({ name: "A", connector_id: 1 }),
      });
      expect([r.statusCode, r.json()]).toEqual([
        503,
        {
          detail: {
            code: "engine_unavailable",
            reason: "access_check_failed",
            message: "Contrôle d'accès au serveur indisponible, réessayez.",
          },
        },
      ]);
    } finally {
      await banc.fermer();
    }
  });

  it("historique et filtre : seules les clés présentes, events dédupliqués", () => {
    expect(validerHistorique({})).toEqual({});
    expect(validerHistorique({ runs_keep: 3, notify_on: null })).toEqual({
      runs_keep: 3,
      notify_on: "all",
    });
    expect(filtreWebhook({ events: ["Push", "push", " PUSH "] })).toEqual({
      events: ["push"],
      branch: "",
      repo: "",
    });
  });
});
