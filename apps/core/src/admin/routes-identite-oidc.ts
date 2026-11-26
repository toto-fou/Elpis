// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-identite-oidc.ts — console › essai à blanc d'un fournisseur SSO : lance le flux pour un fournisseur enregistré mais éteint, rend l'adresse d'autorisation, puis le dernier résultat (administrateurs seulement). */
import { ipDuClient } from "@elpis/auth";
import type { DependancesAuth, Reseau } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import { parametreChemin } from "@elpis/http";
import type { Base } from "@elpis/db";
import type { FastifyReply, FastifyRequest } from "fastify";

import { auditer } from "./aides";
import { fournisseurParId, secretFournisseur, connexionSecurisee } from "../identity/fournisseurs";
import { compterAdminsLocaux } from "../identity/etat";
import { lancerTest } from "../identity/essai";
import type { OptionsEssai } from "../identity/essai";
import type { FabriqueConfigurations } from "../identity/oidc/configuration";
import { preparerDepart } from "../identity/oidc/depart";
import { dernierEssai } from "../identity/oidc/essai-blanc";
import { secretLiaisonOuNeuf } from "../identity/oidc/flux";
import { enteteLiaison, HOTE_NON_CANONIQUE, hoteNonCanonique } from "../identity/oidc/page";
import { RefusOidc } from "../identity/oidc/refus";
import { lireReglagesAuth } from "../identity/reglages";
import type { Fournisseur } from "../identity/reglages";
import type { OptionsSortant } from "../identity/sortant";
import type { Journal } from "../journal";
import type { DefinitionRoute, Famille } from "../routes";
import type { CoreModule } from "../core-module";
import { SORTANT_OIDC, oidcConfigurations } from "../identity/oidc/configuration";
import { accountsDeps } from "../accounts/routes";
import { maintenirDecouvertesChaudes } from "../identity/oidc/rechauffement";

export interface DependancesAdminIdentiteOidc {
  readonly base: Base;
  readonly auth: Pick<DependancesAuth, "attributsCookie" | "maintenant">;
  readonly mandataires: readonly Reseau[];
  readonly journal: Journal;
  readonly configurations: FabriqueConfigurations;
  /** Résolution, juge et autorités du client sortant (tests seulement). */
  readonly sortant?: OptionsSortant;
  /** Bornes du test préalable (tests seulement). */
  readonly essai?: OptionsEssai;
}

const SANS_CACHE = { "cache-control": "no-store" };
const ESSAIS_MAX = 2;

function route(
  methode: "GET" | "POST",
  chemin: string,
  traiter: DefinitionRoute["traiter"],
): DefinitionRoute {
  return { methode, chemin, processus: ["admin"], acces: "admin", traiter };
}

export function creerFamilleAdminIdentiteOidc(dep: DependancesAdminIdentiteOidc): Famille {
  const { base } = dep;
  const maintenant = (): number => (dep.auth.maintenant ? dep.auth.maintenant() : Date.now() / 1000);
  const cookieSecure = (): boolean => connexionSecurisee(dep.auth.attributsCookie().https_only === true);
  let essaisEnCours = 0;

  function enregistre(id: string): Fournisseur {
    const f = fournisseurParId(id);
    if (f === undefined) throw new HttpError(404, "Fournisseur introuvable.");
    return f;
  }

  /** Lance l'essai : les étapes du bouton « Tester » d'abord, puis, si toutes passent, le flux d'autorisation lié à cet administrateur. */
  async function lancer(req: FastifyRequest, rep: FastifyReply): Promise<unknown> {
    const f = enregistre(parametreChemin(req));
    if (f.enabled) throw new HttpError(409, "Désactivez le fournisseur avant de l'essayer.");
    const admin = req.utilisateur?.id;
    if (admin === undefined) throw new HttpError(401, "not logged in");
    const publicUrl = lireReglagesAuth().public_url;
    if (publicUrl === "") throw new HttpError(409, "L'adresse publique en https est requise.");
    if (hoteNonCanonique(req, publicUrl))
      return rep.code(409).headers(SANS_CACHE).send({ detail: HOTE_NON_CANONIQUE, canonical: publicUrl });
    if (essaisEnCours >= ESSAIS_MAX)
      throw new HttpError(429, "Deux essais sont déjà en cours, réessayez dans un instant.", {
        "Retry-After": "5",
      });
    essaisEnCours += 1;
    let test: ReturnType<typeof lancerTest>;
    try {
      test = lancerTest(
        f,
        { publicUrl, cookieSecure: cookieSecure(), adminsLocaux: await compterAdminsLocaux(base) },
        {
          ...dep.essai,
          sortant: { ...dep.sortant, ...dep.essai?.sortant },
          oidc: { secretEnregistre: (p) => secretFournisseur(base, p) },
        },
      );
    } catch (e) {
      essaisEnCours -= 1;
      throw e;
    }
    void test.termine.finally(() => {
      essaisEnCours -= 1;
    });
    const r = await test.resultat;
    let url: string | null = null;
    let secret: string | null = null;
    if (r.ok) {
      secret = secretLiaisonOuNeuf(req.headers.cookie);
      try {
        const d = await preparerDepart(
          { base, configurations: dep.configurations, maintenant },
          {
            fournisseur: f,
            publicUrl,
            cible: "app",
            oauthNext: null,
            essaiAdmin: admin,
            secretLiaison: secret,
            adresse: ipDuClient(req, dep.mandataires),
          },
        );
        if (d === "plafond")
          throw new HttpError(429, "Trop de flux en cours : réessayez dans quelques minutes.");
        url = d.url;
      } catch (e) {
        if (!(e instanceof RefusOidc)) throw e;
        dep.journal.warn(`essai SSO ${f.id} : départ impossible (${e.cause_})`);
        throw new HttpError(503, "Le fournisseur est indisponible : vérifiez ses réglages.");
      }
    }
    auditer(req, "admin.auth.provider.trial", {
      provider_id: f.id,
      ok: r.ok,
      failed_step: r.steps.find((e) => e.level === "fail")?.id ?? null,
      started: url !== null,
    });
    void rep.headers({ ...SANS_CACHE, ...(secret === null ? {} : { "set-cookie": enteteLiaison(secret) }) });
    return { ok: r.ok, steps: r.steps, url };
  }

  async function lire(req: FastifyRequest, rep: FastifyReply): Promise<unknown> {
    enregistre(parametreChemin(req));
    void rep.headers(SANS_CACHE);
    return { result: await dernierEssai(base, parametreChemin(req)) };
  }

  return {
    nom: "admin-identite-oidc",
    routes: [
      route("POST", "/api/admin/auth/providers/:id/trial", lancer),
      route("GET", "/api/admin/auth/providers/:id/trial", lire),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-sso",
  wire: {
    scheduler: (ctx) =>
      ctx.cycle.auDemarrage(
        "découvertes des fournisseurs SSO",
        () =>
          maintenirDecouvertesChaudes(
            {
              base: ctx.base,
              configurations: oidcConfigurations(ctx),
              cookieSecure: () => ctx.auth.attributsCookie().https_only === true,
              journal: ctx.journal.child({ domaine: "identite" }),
            },
            ctx.cycle.signalArret,
          ),
        { arrierePlan: true },
      ),
  },
  routes: (ctx) =>
    creerFamilleAdminIdentiteOidc({
      base: ctx.base,
      auth: ctx.auth,
      mandataires: accountsDeps(ctx).mandataires,
      journal: ctx.journal.child({ domaine: "admin" }),
      configurations: oidcConfigurations(ctx),
      ...(ctx.find(SORTANT_OIDC) === undefined ? {} : { sortant: ctx.find(SORTANT_OIDC) }),
    }),
};
