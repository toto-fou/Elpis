// SPDX-License-Identifier: MIT
/** apps/core/test/admin-comptes.test.ts — console : comptes, groupes, accès LLM et clients OAuth rejoués contre admin/users.py, groups.py et oauth.py (vecteurs), sur SQLite et PostgreSQL. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { createUser, dependancesParDefaut, ligneUtilisateur, mergeUserSettings } from "@elpis/auth";
import { HttpError, pyJsonDumps, versFlottantPy } from "@elpis/common";
import { invalidateConfigCache, reloadDesktopConfigFromDisk, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import type { Valeur } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configureAudit, oublierConfigurationAudit } from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { oublierOccupations } from "../src/admin/bac";
import type { PortBac } from "../src/admin/bac";
import { creerFamilleAdminComptes } from "../src/admin/routes-comptes";
import { appTest, champsAuditV0, journalMuet, sansActionsTs } from "./aides";

interface Etape {
  compte?: string;
  m?: string;
  u?: string;
  corps?: string;
  config?: unknown;
  fichier?: [string, number];
  dossier?: [string, number];
  lien?: [string, string];
  sql?: [string, Valeur[]];
  lire?: string;
  existe?: string;
}

interface Sortie {
  statut?: number;
  corps?: string;
  entetes?: Record<string, string>;
  lignes?: string;
  existe?: boolean;
  audit: unknown[];
  revoques: unknown[];
  bac: unknown[][];
  config: string | null;
}

/** A JSON text as `JSON.stringify` writes it (Python wrote a whole float `1.0`), or the text itself when it is not JSON. */
function asJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch (e) {
    if (e instanceof SyntaxError) return text;
    throw e;
  }
}

/** The JSON texts of a step (body and config.json) compared as values. */
function asValues(s: Partial<Sortie>): Partial<Sortie> {
  return {
    ...s,
    ...(typeof s.corps === "string" ? { corps: asJson(s.corps) } : {}),
    ...(typeof s.config === "string" ? { config: asJson(s.config) } : {}),
  };
}

const V = JSON.parse(readFileSync(new URL("./vecteurs/admin-comptes.json", import.meta.url), "utf-8")) as {
  comptes: [string, number][];
  t0: number;
  entetes: string[];
  etapes: Etape[];
  ids: Record<string, number>;
  sorties: Sortie[];
};

const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

/** A body or parameter row the native HTTP layer answers differently, and the native body that leaves the state the recorded coercion left (`restore`), or the settings value it stored (`quota`). */
interface RetiredStep {
  readonly status: number;
  readonly restore?: unknown;
  readonly quota?: bigint;
}

/**
 * Retired rows (4.4 vector rule, step 4.8): Python coercions of malformed bodies and parameters (a number or a
 * boolean read from text, a float truncated, a text iterated as a list, a missing field read as its default) and
 * the Python json and Pydantic messages are not real forms. An unreadable body answers the one 400
 * `Corps JSON invalide.`; a wrong type, a missing field or an unsafe integer answers the 422 list of the schema.
 */
const RETIRED: ReadonlyMap<number, RetiredStep> = new Map<number, RetiredStep>([
  [12, { status: 422 }],
  [13, { status: 422 }],
  [14, { status: 422 }],
  [15, { status: 400 }],
  [20, { status: 422 }],
  [22, { status: 422, restore: { group_ids: [1, 2] } }],
  [23, { status: 422, restore: { group_ids: [1, 2] } }],
  [24, { status: 422 }],
  [25, { status: 422 }],
  [28, { status: 422 }],
  [29, { status: 400 }],
  [30, { status: 400 }],
  [31, { status: 422 }],
  [32, { status: 422, restore: { group_ids: [] } }],
  [34, { status: 422 }],
  [39, { status: 422 }],
  [40, { status: 422 }],
  [41, { status: 400 }],
  [46, { status: 422 }],
  [51, { status: 422 }],
  [52, { status: 422 }],
  [55, { status: 422, quota: 12345678901234567890123n }],
  [56, { status: 422, restore: { quota_mb: 7 } }],
  [58, { status: 422 }],
  [59, { status: 400 }],
  [60, { status: 422 }],
  [66, { status: 422, restore: {} }],
  [67, { status: 422 }],
  [70, { status: 422 }],
  [71, { status: 422 }],
  [72, { status: 400 }],
  [83, { status: 422 }],
  [84, { status: 422 }],
  [87, { status: 422, restore: { role: "user" } }],
  [89, { status: 422 }],
  [90, { status: 422 }],
  [94, { status: 422 }],
  [95, { status: 422 }],
  [96, { status: 422 }],
  [97, { status: 422 }],
  [98, { status: 422 }],
  [117, { status: 422 }],
  [130, { status: 422 }],
]);

/** Écart voulu (relecture M1) : un reset de mot de passe réussi publie aussi la révocation du compte, que le Python omet. */
function ecartResetPassword(e: Etape, attendu: Sortie): Sortie {
  if (e.u !== "/api/admin/reset-password" || attendu.statut !== 200) return attendu;
  return {
    ...attendu,
    revoques: [Number((JSON.parse(e.corps ?? "{}") as { target_id: unknown }).target_id)],
  };
}

/** Écart voulu : un dossier que la suppression n'a pas pu vider est déjà mis de côté, il ne reste plus sous le nom du compte. */
function ecartMiseDeCote(e: Etape, attendu: Sortie): Sortie {
  return e.existe === "frank" ? { ...attendu, existe: false } : attendu;
}

/** The step that ticks dave on vm-01 and vm-03; the recorded config.json is written back after it, so the next steps replay from the recorded state. */
const DESKTOP_STEP = 68;

/** Step 68 as the desktop writer answers it, reading each machine as the desktop reader does: vm-03 (access "LIST") is a list, so dave is added to it, and the 7 of vm-04 is not text, so it stays as stored (Python compared the access text exactly and wrote "7"). */
function desktopAsRead(i: number, recorded: Sortie): Sortie {
  if (i !== DESKTOP_STEP || recorded.corps === undefined || recorded.config === null) return recorded;
  const corps = JSON.parse(recorded.corps) as {
    changed: string[];
    desktop_targets: { allowed_users: string[] }[];
  };
  corps.changed = ["vm-01", "vm-03", "vm-04"];
  const shownVm03 = corps.desktop_targets[2];
  if (shownVm03 !== undefined) shownVm03.allowed_users = ["dave"];
  const config = JSON.parse(recorded.config) as { desktop: { targets: { allowed_users?: unknown[] }[] } };
  const [, , vm03, vm04] = config.desktop.targets;
  if (vm03 !== undefined) vm03.allowed_users = ["dave"];
  if (vm04 !== undefined) vm04.allowed_users = [7];
  return {
    ...recorded,
    corps: JSON.stringify(corps),
    config: JSON.stringify(config),
    audit: (recorded.audit as string[]).map((l) =>
      l.replace('"changed": ["vm-01", "vm-04"]', '"changed": ["vm-01", "vm-03", "vm-04"]'),
    ),
  };
}

/** Droits rendus avant suppression (un dossier en 0500 bloquerait le nettoyage). */
function rendreDroits(racine: string): void {
  if (!existsSync(racine)) return;
  for (const e of readdirSync(racine, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const p = join(racine, e.name);
    chmodSync(p, 0o700);
    rendreDroits(p);
  }
}

describe.each(MOTEURS)("console : comptes, groupes, clients OAuth (%s)", (moteur) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let dossier: string;
  let bac: string;
  let audit: string;
  let configJson: string;
  let restaurer: () => void;
  const horloge = V.t0;
  const revoques: unknown[] = [];
  const noms = new Map<number, string>();
  const appels: unknown[][] = [];

  const port: PortBac = {
    async retirerConteneur() {},
    async purgerTravail(uid, username, travail) {
      appels.push([
        "purger",
        uid,
        username,
        relative(bac, travail).replace(/^\.supprime-\d+-\d+/u, username),
      ]);
      rendreDroits(travail);
      rmSync(travail, { recursive: true });
    },
    async detruireConteneur(uid, username, travail, profil) {
      appels.push(["detruire", uid, username, relative(bac, travail), profil]);
      if (username === "eve") throw new Error("docker absent");
    },
  };

  beforeAll(async () => {
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
    for (const [nom, admin] of V.comptes)
      await createUser(t.base, nom, `mdp-${nom}`, { isAdmin: admin, maintenant: horloge });
    dossier = mkdtempSync(join(tmpdir(), "elpis-admin-comptes-"));
    bac = join(dossier, "sb");
    audit = join(dossier, "audit");
    configJson = join(dossier, "config.json");
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: configJson, SANDBOX_DIR: bac });
    invalidateConfigCache();
    oublierOccupations();
    configureAudit({
      service: "admin",
      auditDir: audit,
      hmacKeyPath: join(dossier, "sans-cle"),
      maintenant: () => horloge,
    });
    const auth = { ...dependancesParDefaut(t.base), maintenant: () => horloge };
    app = await appTest({
      mode: "admin",
      familles: [
        creerFamilleAdminComptes({
          base: t.base,
          auth,
          journal: journalMuet,
          revoquer: async (uid) => {
            revoques.push(uid);
            return null;
          },
          bac: port,
        }),
      ],
      gardes: {
        admin: async (req) => {
          const uid = req.headers["x-uid"];
          if (!uid) throw new HttpError(401, "not logged in");
          const ligne = await ligneUtilisateur(t.base, Number(uid));
          req.utilisateur = { id: Number(uid), username: ligne ? String(ligne.username) : null };
          if (!ligne || Number(ligne.is_admin) !== 1) throw new HttpError(403, "Admin required");
        },
      },
    });
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      restaurer?.();
      invalidateConfigCache();
      oublierConfigurationAudit();
      await t?.fermer();
      if (dossier) {
        rendreDroits(dossier);
        rmSync(dossier, { recursive: true, force: true });
      }
    }
  });

  function lignesAudit(): unknown[] {
    if (!existsSync(audit)) return [];
    // Les actions ajoutées par le TS sont un écart voulu à la référence Python : retirées avant comparaison.
    return sansActionsTs(
      readdirSync(audit)
        .sort()
        .flatMap((f) =>
          readFileSync(join(audit, f), "utf-8")
            .split("\n")
            .filter((l) => l !== ""),
        ),
    ).map(champsAuditV0);
  }

  it("rejoue les étapes : réponses, audit, révocations, pilote du bac et config.json (vecteurs)", async () => {
    let vus = 0;
    let configAvant: string | null = null;
    for (const [i, e] of V.etapes.entries()) {
      revoques.length = 0;
      appels.length = 0;
      const res: Partial<Sortie> = {};
      if (e.config !== undefined) {
        writeFileSync(configJson, JSON.stringify(e.config, null, 2));
        invalidateConfigCache();
      } else if (e.fichier) {
        const p = join(bac, e.fichier[0]);
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, "x".repeat(e.fichier[1]));
      } else if (e.dossier) chmodSync(join(bac, e.dossier[0]), e.dossier[1]);
      else if (e.lien) {
        const p = join(bac, e.lien[0]);
        mkdirSync(dirname(p), { recursive: true });
        if (existsSync(p) && statSync(p).isDirectory()) rmSync(p, { recursive: true });
        symlinkSync(join(bac, e.lien[1]), p);
      } else if (e.sql) await t.base.run(e.sql[0], e.sql[1]);
      else if (e.lire !== undefined) {
        const lignes = (await t.base.valeurs(e.lire)).map((l) =>
          l.map((c, k) =>
            k === 4 ? versFlottantPy(Number(c)) : typeof c === "string" && k !== 1 && k !== 5 ? Number(c) : c,
          ),
        );
        res.lignes = pyJsonDumps(lignes, { ensureAscii: false });
      } else if (e.existe !== undefined) res.existe = existsSync(join(bac, e.existe));
      else {
        const entetes: Record<string, string> = {};
        if (e.corps !== undefined) entetes["content-type"] = "application/json";
        if (e.compte) entetes["x-uid"] = String(V.ids[e.compte]);
        for (const u of await t.base.all<{ id: number; username: string }>("SELECT id, username FROM users"))
          noms.set(u.id, u.username);
        const r = await app.inject({
          method: e.m as "GET",
          url: e.u ?? "",
          headers: entetes,
          ...(e.corps !== undefined ? { payload: Buffer.from(e.corps) } : {}),
        });
        const vusEntetes: Record<string, string> = {};
        for (const k of V.entetes) {
          const v = r.headers[k];
          if (v !== undefined)
            vusEntetes[k] = k === "content-type" ? (String(v).split(";")[0] ?? "") : String(v);
        }
        res.statut = r.statusCode;
        // Écart voulu : l'état de suspension et l'identité rattachée (absents du Python) sont retirés de la liste avant comparaison.
        res.corps = r.body
          .replaceAll(bac, "{bac}")
          .replace(
            /\{bac\}\/\.supprime-(\d+)-\d+\//gu,
            (_m, uid: string) => `{bac}/${noms.get(Number(uid)) ?? uid}/`,
          )
          .replaceAll(',"suspended_at":0,"suspended_by":null', "")
          .replaceAll(',"identity":null,"has_local_password":true,"role_managed":false', "");
        res.entetes = vusEntetes;
        const retired = RETIRED.get(i);
        if (retired !== undefined) {
          expect(r.statusCode, `étape ${i} (retired row) : ${r.body.slice(0, 200)}`).toBe(retired.status);
          if (retired.restore !== undefined) {
            const native = await app.inject({
              method: e.m as "POST",
              url: e.u ?? "",
              headers: { ...entetes, "content-type": "application/json" },
              payload: JSON.stringify(retired.restore),
            });
            expect(native.statusCode, `étape ${i} (native body)`).toBe(200);
          }
          const quota = retired.quota;
          if (quota !== undefined) {
            const target = Number(/\/users\/(\d+)\//u.exec(e.u ?? "")?.[1]);
            await mergeUserSettings(t.base, target, (doc) => void (doc["sandbox_quota_mb"] = Number(quota)));
          }
          vus = lignesAudit().length;
          configAvant = existsSync(configJson) ? readFileSync(configJson, "utf-8") : null;
          continue;
        }
      }
      const lignes = lignesAudit();
      res.audit = lignes.slice(vus);
      vus = lignes.length;
      res.revoques = [...revoques];
      res.bac = appels.map((a) => [...a]);
      const texte = existsSync(configJson) ? readFileSync(configJson, "utf-8") : null;
      const changed =
        texte === null || configAvant === null
          ? texte !== configAvant
          : asJson(texte) !== asJson(configAvant);
      res.config = changed && e.config === undefined ? texte : null;
      configAvant = texte;
      const vecteur = desktopAsRead(i, V.sorties[i] as Sortie);
      const attendu = ecartMiseDeCote(
        e,
        ecartResetPassword(e, {
          ...vecteur,
          audit: (vecteur.audit as string[]).map(champsAuditV0),
        }),
      );
      const attenduNormalise = attendu.entetes
        ? {
            ...attendu,
            entetes: Object.fromEntries(
              Object.entries(attendu.entetes).map(([k, v]) => [
                k,
                k === "content-type" ? (v.split(";")[0] ?? "") : v,
              ]),
            ),
          }
        : attendu;
      // A quota above 2^53 MiB is read as a plain number by the stored settings schema.
      const body = attenduNormalise.corps;
      const expected =
        typeof body === "string" && e.u === "/api/admin/users-with-groups"
          ? {
              ...attenduNormalise,
              corps: body.replace("12345678901234567890123", "12345678901234567741440"),
            }
          : attenduNormalise;
      // Stored settings are written by JSON.stringify (compact): the recording's Python spelling is compared by value.
      const reglagesParValeur = <T extends { lignes?: string }>(r: T): T =>
        r.lignes === undefined
          ? r
          : {
              ...r,
              lignes: JSON.stringify(
                (JSON.parse(r.lignes) as unknown[][]).map((l) =>
                  l.map((c) =>
                    typeof c === "string" && c.startsWith("{") ? JSON.stringify(JSON.parse(c)) : c,
                  ),
                ),
              ),
            };
      expect(asValues(reglagesParValeur(res)), `étape ${i} : ${JSON.stringify(e).slice(0, 160)}`).toEqual(
        asValues(reglagesParValeur(expected)),
      );
      const recordedConfig = (V.sorties[i] as Sortie).config;
      if (i === DESKTOP_STEP && recordedConfig !== null) {
        writeFileSync(configJson, recordedConfig);
        invalidateConfigCache();
        reloadDesktopConfigFromDisk(true);
        configAvant = recordedConfig;
      }
    }
  });
});
