// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-identite.ts — console › SSO (admins only): `auth` settings, identity providers, secret, turning on and off. */
import { createHash } from "node:crypto";

import type { DependancesAuth } from "@elpis/auth";
import { estDict, HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { sousVerrouConfigJson, writeConfigJson } from "@elpis/config";
import {
  REGEX_ID_FOURNISSEUR,
  schemaCorpsCreationFournisseur,
  schemaCorpsEssaiFournisseur,
  schemaCorpsMajFournisseur,
  schemaCorpsReglagesAuth,
  schemaCorpsSecretFournisseur,
} from "@elpis/contracts";
import type { Base, Executeur } from "@elpis/db";
import { parametreChemin, parseBody } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";

import { auditerRequete as auditer, requestActor } from "../audit-log/auditer";
import { readConfigToRewrite } from "../ops/config-file";
import { ancreIdentite } from "../identity/ancre";
import { exigerConfirmationAdmin } from "../identity/droits";
import { adminsLocauxUneFois, compterAdminsLocaux, exigerAdminLocal } from "../identity/etat";
import { lancerTest } from "../identity/essai";
import { effacerEtatOidc } from "../identity/oidc/flux";
import type { OptionsEssai } from "../identity/essai";
import {
  couperSessionsDesFournisseurs,
  empreinteFournisseur,
  enregistrerSecret,
  connexionSecurisee,
  etatFournisseur,
  champsFigesChanges,
  revendicationIdentifiantChangee,
  hoteDuFournisseur,
  nombreIdentites,
  secretFournisseur,
  supprimerSecretFournisseur,
} from "../identity/fournisseurs";
import {
  BORNES_AUTH,
  FOURNISSEURS_MAX,
  lireReglagesAuth,
  reglagesAuthDepuis,
  validerCreation,
  validerFournisseur,
  validerModification,
  validerReglagesGeneraux,
} from "../identity/reglages";
import type { Fournisseur } from "../identity/reglages";
import { diffConfig } from "./config-diff";
import type { Journal } from "../journal";
import { ErreurSecret } from "../secrets/erreurs";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import type { CoreModule } from "../core-module";

interface DependancesAdminIdentite {
  readonly base: Base;
  readonly auth: Pick<DependancesAuth, "attributsCookie" | "maintenant">;
  readonly journal: Journal;
  /** Open streams of an account cut in every process (`session_revoked`). */
  readonly revoquer: (uid: number) => Promise<unknown>;
  /** Resolution, judge and limits of the test (tests only). */
  readonly essai?: OptionsEssai;
}

const TESTS_MAX = 2;
const CIBLES_AUDIT_MAX = 5;

const SANS_CACHE = { "cache-control": "no-store" };

const route = routesOf(["admin"], "admin");

/** `auth` section of the file (created empty when absent) stored in `cfg`, `providers` always a list. */
function sectionAEcrire(cfg: Dict): { section: Dict; providers: unknown[] } {
  const brute = cfg["auth"];
  const section: Dict = estDict(brute) ? brute : {};
  if (!Array.isArray(section["providers"])) section["providers"] = [];
  cfg["auth"] = section;
  return { section, providers: section["providers"] as unknown[] };
}

/** True when all the remaining identities of this id carry the anchor that the new provider's settings give (none: true). */
async function identitesDeMemeAncre(x: Executeur, f: Fournisseur): Promise<boolean> {
  const ancres = await x.valeurs<[string]>(
    "SELECT DISTINCT issuer FROM user_identities WHERE provider_id=?",
    [f.id],
  );
  const ancre = ancreIdentite(f);
  return ancres.every(([a]) => a === ancre);
}

function positionDuFournisseur(providers: readonly unknown[], id: string): number {
  return providers.findIndex((p) => estDict(p) && p["id"] === id);
}

/** Provider of the file read strictly; 404 when it does not exist, 409 when it cannot be read. */
function fournisseurDuFichier(providers: readonly unknown[], id: string): { f: Fournisseur; i: number } {
  const i = positionDuFournisseur(providers, id);
  if (i < 0) throw new HttpError(404, "Provider not found.");
  try {
    return { f: validerFournisseur(providers[i]), i };
  } catch (e) {
    if (e instanceof HttpError)
      throw new HttpError(409, "This provider is unreadable: delete it, then recreate it.");
    throw e;
  }
}

/** Provider reduced for the log: the PEM becomes its length and fingerprint. */
function pourJournal(f: Fournisseur | null): Dict {
  if (f === null) return {};
  const pem =
    f.ca_pem === ""
      ? ""
      : `pem len=${f.ca_pem.length} sha256=${createHash("sha256").update(f.ca_pem).digest("hex").slice(0, 12)}`;
  return { ...f, ca_pem: pem } as unknown as Dict;
}

/** What became of the settings of a provider, by their key in config.json. */
const providerChanges = (id: string, before: Dict, after: Dict) =>
  diffConfig(before, after).changes.map((c) => ({ ...c, path: `auth.providers.${id}.${c.path}` }));

export function creerFamilleAdminIdentite(dep: DependancesAdminIdentite): Famille {
  const { base } = dep;
  const maintenant = (): number => (dep.auth.maintenant ? dep.auth.maintenant() : Date.now() / 1000);

  /** Settings, state of each provider and prerequisites, as the console reads them. */
  async function vue(x: Executeur): Promise<Record<string, unknown>> {
    const r = lireReglagesAuth();
    const securise = connexionSecurisee(dep.auth.attributsCookie().https_only === true);
    const admins = adminsLocauxUneFois(x);
    const providers = [];
    for (const f of r.providers) {
      const e = await etatFournisseur(x, f, r.public_url, securise, admins);
      providers.push({
        ...f,
        has_secret: e.has_secret,
        tested: e.tested,
        active: f.enabled && e.ecart === null,
        identities: await nombreIdentites(x, f.id),
      });
    }
    return {
      public_url: r.public_url,
      local: r.local,
      providers,
      invalid_providers: r.invalides,
      prerequisites: {
        public_url_https: r.public_url !== "",
        cookie_secure: securise,
        local_admins: await admins(),
      },
      bounds: {
        providers_max: FOURNISSEURS_MAX,
        label_max: BORNES_AUTH.label.max,
        required_groups_max: BORNES_AUTH.required_groups_max,
        secret_max: BORNES_AUTH.secret_max,
        freshness_days: BORNES_AUTH.freshness_days,
        clock_skew_sec: BORNES_AUTH.clock_skew_sec,
      },
    };
  }

  /** Publishes the cut of these accounts eight by eight, after the response: the cut itself is already written. */
  async function publierCoupures(uids: readonly number[]): Promise<void> {
    for (let i = 0; i < uids.length; i += 8)
      await Promise.all(
        uids.slice(i, i + 8).map(async (uid) => {
          try {
            await dep.revoquer(uid);
          } catch (e) {
            dep.journal.error({ err: e }, "[admin] session_revoked publish failed (provider disabled)");
          }
        }),
      );
  }

  /** Write under the database write lock then the config.json one: the kept invariant and the action are decided at the same instant. */
  async function ecrire<T>(f: (x: Executeur, cfg: Dict) => Promise<T>, ecrireFichier = true): Promise<T> {
    return base.ecriture((x) =>
      sousVerrouConfigJson(async () => {
        const cfg = readConfigToRewrite();
        const r = await f(x, cfg);
        if (ecrireFichier) writeConfigJson(cfg);
        return r;
      }),
    );
  }

  async function lire(_req: FastifyRequest, rep: FastifyReply): Promise<unknown> {
    void rep.headers(SANS_CACHE);
    return vue(base);
  }

  async function reglages(req: FastifyRequest): Promise<unknown> {
    const corps = parseBody(req, schemaCorpsReglagesAuth);
    const [avant, apres] = await ecrire<[Dict, Dict]>(async (x, cfg) => {
      const { section } = sectionAEcrire(cfg);
      const actuels = reglagesAuthDepuis(section);
      const nouveaux = validerReglagesGeneraux(corps, actuels);
      if (nouveaux.public_url !== actuels.public_url && actuels.providers.some((p) => p.enabled))
        throw new HttpError(409, "Disable the providers first to change the public address.");
      if (nouveaux.local.mode === "admins" && actuels.local.mode !== "admins") await exigerAdminLocal(x);
      section["public_url"] = nouveaux.public_url;
      section["local"] = {
        ...(estDict(section["local"]) ? section["local"] : {}),
        mode: nouveaux.local.mode,
      };
      return [
        { public_url: actuels.public_url, local: actuels.local },
        { public_url: nouveaux.public_url, local: nouveaux.local },
      ] as [Dict, Dict];
    });
    const { changes } = diffConfig({ auth: avant }, { auth: apres });
    if (changes.length) auditer(req, "admin.auth.settings", { changes });
    return vue(base);
  }

  /** 400 when a new mapping targets an Elpis group that does not exist. */
  async function exigerGroupesElpis(
    x: Executeur,
    nouveau: Fournisseur,
    actuel: Fournisseur | null,
  ): Promise<void> {
    const connus = new Set(actuel?.group_map.map.map((m) => m.group_id));
    const ids = [...new Set(nouveau.group_map.map.map((m) => m.group_id))].filter((i) => !connus.has(i));
    if (ids.length === 0) return;
    const presents = new Set(
      (
        await x.valeurs<[unknown]>(
          `SELECT id FROM "groups" WHERE id IN (${ids.map(() => "?").join(",")})`,
          ids,
        )
      ).map(([g]) => Number(g)),
    );
    if (ids.some((i) => !presents.has(i)))
      throw new HttpError(400, "Field 'group_map.map.group_id': this group does not exist.");
  }

  /** Provider fields of the body and its `confirm_admin_mapping` confirmation (never stored). */
  function sansConfirmation(
    req: FastifyRequest,
    schema: typeof schemaCorpsCreationFournisseur | typeof schemaCorpsMajFournisseur,
  ): { corps: Dict; confirme: boolean } {
    const { confirm_admin_mapping: confirmation, ...corps } = parseBody(req, schema);
    if (confirmation !== undefined && typeof confirmation !== "boolean")
      throw new HttpError(400, "Field 'confirm_admin_mapping': true or false expected.");
    return { corps, confirme: confirmation === true };
  }

  async function creer(req: FastifyRequest): Promise<unknown> {
    const { corps, confirme } = sansConfirmation(req, schemaCorpsCreationFournisseur);
    const f = validerCreation(corps);
    await ecrire(async (x, cfg) => {
      const { providers } = sectionAEcrire(cfg);
      exigerConfirmationAdmin(null, f, confirme);
      await exigerGroupesElpis(x, f, null);
      if (providers.length >= FOURNISSEURS_MAX)
        throw new HttpError(400, `At most ${FOURNISSEURS_MAX} providers.`);
      if (positionDuFournisseur(providers, f.id) >= 0) throw new HttpError(409, "This id is already taken.");
      if (!(await identitesDeMemeAncre(x, f)))
        throw new HttpError(409, "This id is still linked to accounts: choose another.");
      await supprimerSecretFournisseur(base, f.id, requestActor(req));
      await x.run("DELETE FROM auth_provider_state WHERE provider_id=?", [f.id]);
      await x.run("DELETE FROM auth_prelinks WHERE provider_id=?", [f.id]);
      providers.push(f);
    });
    auditer(req, "admin.auth.provider.create", {
      provider_id: f.id,
      type: f.type,
      changes: diffConfig({}, pourJournal(f)).changes,
    });
    return vue(base);
  }

  async function modifier(req: FastifyRequest): Promise<unknown> {
    const id = parametreChemin(req);
    const { corps, confirme } = sansConfirmation(req, schemaCorpsMajFournisseur);
    const [avant, apres] = await ecrire<[Fournisseur, Fournisseur]>(async (x, cfg) => {
      const { providers } = sectionAEcrire(cfg);
      const { f: actuel, i } = fournisseurDuFichier(providers, id);
      const nouveau = validerModification(corps, actuel);
      exigerConfirmationAdmin(actuel, nouveau, confirme);
      await exigerGroupesElpis(x, nouveau, actuel);
      const publique = reglagesAuthDepuis(cfg["auth"]).public_url;
      if (
        actuel.enabled &&
        empreinteFournisseur(nouveau, publique) !== empreinteFournisseur(actuel, publique)
      )
        throw new HttpError(409, "Disable this provider before changing its settings.");
      if (champsFigesChanges(actuel, nouveau).length > 0 && (await nombreIdentites(x, id)) > 0)
        throw new HttpError(
          409,
          "This setting can no longer be changed: accounts are linked to this provider.",
        );
      if (champsFigesChanges(actuel, nouveau).length > 0 || revendicationIdentifiantChangee(actuel, nouveau))
        await x.run("DELETE FROM auth_prelinks WHERE provider_id=?", [id]);
      await x.run("DELETE FROM auth_flows WHERE provider_id=? AND trial_admin IS NOT NULL", [id]);
      providers[i] = nouveau;
      return [actuel, nouveau];
    });
    const changes = providerChanges(id, pourJournal(avant), pourJournal(apres));
    if (changes.length) auditer(req, "admin.auth.provider.update", { provider_id: id, changes });
    return vue(base);
  }

  async function supprimer(req: FastifyRequest): Promise<unknown> {
    const id = parametreChemin(req);
    const type = await ecrire(async (x, cfg) => {
      const { providers } = sectionAEcrire(cfg);
      const i = positionDuFournisseur(providers, id);
      if (i < 0) throw new HttpError(404, "Provider not found.");
      let lu: Fournisseur | null = null;
      try {
        lu = validerFournisseur(providers[i]);
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
      }
      if (lu?.enabled) throw new HttpError(409, "Disable this provider before deleting it.");
      if ((await nombreIdentites(x, id)) > 0)
        throw new HttpError(409, "Accounts are linked to this provider: it cannot be deleted.");
      providers.splice(i, 1);
      await supprimerSecretFournisseur(base, id, requestActor(req));
      await x.run("DELETE FROM auth_provider_state WHERE provider_id=?", [id]);
      await x.run("DELETE FROM auth_prelinks WHERE provider_id=?", [id]);
      await effacerEtatOidc(x, id);
      return lu?.type ?? null;
    });
    auditer(req, "admin.auth.provider.delete", { provider_id: id, type });
    return { ok: true };
  }

  async function secret(req: FastifyRequest): Promise<unknown> {
    const id = parametreChemin(req);
    const { secret: valeur } = parseBody(req, schemaCorpsSecretFournisseur);
    if (valeur.length > BORNES_AUTH.secret_max)
      throw new HttpError(400, `Field 'secret': at most ${BORNES_AUTH.secret_max} characters.`);
    try {
      await ecrire(async (_x, cfg) => {
        const f = reglagesAuthDepuis(cfg["auth"]).providers.find((p) => p.id === id);
        if (f === undefined) throw new HttpError(404, "Provider not found.");
        if (valeur === "") await supprimerSecretFournisseur(base, id, requestActor(req));
        else await enregistrerSecret(base, f, valeur, requestActor(req));
      }, false);
    } catch (e) {
      if (e instanceof ErreurSecret) throw new HttpError(e.statut === 409 ? 409 : 400, "Secret refused.");
      throw e;
    }
    auditer(req, "admin.auth.provider.secret", { provider_id: id, action: valeur === "" ? "delete" : "set" });
    return vue(base);
  }

  async function activer(req: FastifyRequest): Promise<unknown> {
    const id = parametreChemin(req);
    await ecrire(async (x, cfg) => {
      const { providers } = sectionAEcrire(cfg);
      const { f, i } = fournisseurDuFichier(providers, id);
      const publique = reglagesAuthDepuis(cfg["auth"]).public_url;
      if (publique === "") throw new HttpError(409, "The public https address is required.");
      if (!connexionSecurisee(dep.auth.attributsCookie().https_only === true))
        throw new HttpError(409, "A secure (https) connection must be in effect on this server.");
      await exigerAdminLocal(x);
      if (f.required_groups.length === 0)
        throw new HttpError(409, "At least one required group must be set.");
      const e = await etatFournisseur(x, f, publique, true);
      if (!e.has_secret) throw new HttpError(409, "The provider secret is missing.");
      if (!e.tested) throw new HttpError(409, "A successful test on the current settings is required.");
      providers[i] = { ...f, enabled: true };
    });
    auditer(req, "admin.auth.provider.enable", {
      provider_id: id,
      changes: providerChanges(id, { enabled: false }, { enabled: true }),
    });
    return vue(base);
  }

  async function desactiver(req: FastifyRequest): Promise<unknown> {
    const id = parametreChemin(req);
    const comptes = await ecrire(async (x, cfg) => {
      const { providers } = sectionAEcrire(cfg);
      const i = positionDuFournisseur(providers, id);
      if (i < 0) throw new HttpError(404, "Provider not found.");
      providers[i] = { ...(providers[i] as Dict), enabled: false };
      await effacerEtatOidc(x, id);
      return couperSessionsDesFournisseurs(x, [id], maintenant());
    });
    void publierCoupures(comptes);
    auditer(req, "admin.auth.provider.disable", {
      provider_id: id,
      sessions_cut: comptes.length,
      changes: providerChanges(id, { enabled: true }, { enabled: false }),
    });
    return vue(base);
  }

  let testsEnCours = 0;

  /** Stored SSO secret for a test: only under the addresses and certificate authority of the STORED provider. */
  async function secretOidcEnregistre(f: Fournisseur): Promise<string | null> {
    const enregistre = lireReglagesAuth().providers.find((p) => p.id === f.id);
    if (enregistre === undefined || enregistre.ca_pem !== f.ca_pem) return null;
    if (hoteDuFournisseur(f) !== hoteDuFournisseur(enregistre)) return null;
    return secretFournisseur(base, f);
  }

  /** Test of a provider under the cap of two at a time for the instance: 429 beyond, the slot given back only when the work really ends; always 200 with the result. */
  async function tester(req: FastifyRequest, rep: FastifyReply): Promise<unknown> {
    const corps = parseBody(req, schemaCorpsEssaiFournisseur);
    if (testsEnCours >= TESTS_MAX)
      throw new HttpError(429, "Two tests are already running, try again in a moment.", {
        "Retry-After": "5",
      });
    testsEnCours += 1;
    let lance: ReturnType<typeof lancerTest>;
    try {
      lance = lancerTest(
        corps,
        {
          publicUrl: lireReglagesAuth().public_url,
          cookieSecure: connexionSecurisee(dep.auth.attributsCookie().https_only === true),
          adminsLocaux: await compterAdminsLocaux(base),
        },
        { ...dep.essai, oidc: { secretEnregistre: secretOidcEnregistre } },
      );
    } catch (e) {
      testsEnCours -= 1;
      throw e;
    }
    void lance.termine.finally(() => {
      testsEnCours -= 1;
    });
    const r = await lance.resultat;
    const id = typeof corps["id"] === "string" && REGEX_ID_FOURNISSEUR.test(corps["id"]) ? corps["id"] : null;
    const type = corps["type"] === "oidc" ? "oidc" : null;
    const targets = [...new Set(r.steps.flatMap((e) => (e.target === null ? [] : [e.target])))].slice(
      0,
      CIBLES_AUDIT_MAX,
    );
    auditer(req, "admin.auth.provider.test", {
      provider_id: id,
      type,
      ok: r.ok,
      failed_step: r.steps.find((e) => e.level === "fail")?.id ?? null,
      targets,
    });
    void rep.headers(SANS_CACHE);
    return r;
  }

  return {
    nom: "admin-identite",
    routes: [
      route("GET", "/api/admin/auth", lire),
      route("PUT", "/api/admin/auth/settings", reglages),
      route("POST", "/api/admin/auth/providers", creer),
      route("POST", "/api/admin/auth/providers/test", tester),
      route("PUT", "/api/admin/auth/providers/:id", modifier),
      route("DELETE", "/api/admin/auth/providers/:id", supprimer),
      route("PUT", "/api/admin/auth/providers/:id/secret", secret),
      route("POST", "/api/admin/auth/providers/:id/enable", activer),
      route("POST", "/api/admin/auth/providers/:id/disable", desactiver),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-identity",
  routes: (ctx) =>
    creerFamilleAdminIdentite({
      base: ctx.base,
      auth: ctx.auth,
      journal: ctx.journal.child({ domaine: "admin" }),
      revoquer: (uid) => ctx.events.revoquer(uid),
    }),
};
