// SPDX-License-Identifier: MIT
/** apps/core/src/familles/shared-dependencies.ts — objects built once per composition and shared by several route families (accounts, SSO configurations, OAuth). */
import { lireFraicheurs, mandatairesDuJournal } from "@elpis/auth";
import type { DependancesOAuth } from "@elpis/auth";
import { memoKey } from "../core-module";
import type { CoreContext } from "../core-module";
import { FabriqueConfigurations } from "../identite/oidc/configuration";
import { getCategories } from "../outils/categories";
import { ouvrirSessionHistorique } from "../relais/services";
import type { DependancesComptes } from "./comptes";

const ACCOUNTS = memoKey<DependancesComptes>("accounts-dependencies");
const OIDC = memoKey<FabriqueConfigurations>("oidc-configurations");
const OAUTH = memoKey<DependancesOAuth>("oauth-dependencies");

/** Dependencies shared by the account, token, identity and SSO families (one instance per composition). */
export function accountsDeps(ctx: CoreContext): DependancesComptes {
  return ctx.memo(ACCOUNTS, () => {
    const relayJournal = ctx.journal.child({ domaine: "sandbox-relay" });
    return {
      auth: ctx.auth,
      racine: ctx.racine,
      mandataires: mandatairesDuJournal(),
      journal: ctx.journal.child({ domaine: "comptes" }),
      mode: ctx.mode,
      libellesCategories: () =>
        Object.fromEntries(getCategories(true).map((c) => [c.name, c.label || c.name])),
      demarrerHistoriqueFichiers: async (uid) =>
        void (await ouvrirSessionHistorique(uid, { journal: relayJournal })),
    };
  });
}

/** SSO provider configurations shared by the login, console and logout routes and the discovery refresh. */
export function oidcConfigurations(ctx: CoreContext): FabriqueConfigurations {
  return ctx.memo(
    OIDC,
    () =>
      new FabriqueConfigurations({
        base: ctx.base,
        maintenant: () => (ctx.auth.maintenant ? ctx.auth.maintenant() : Date.now() / 1000),
        ...(ctx.options.sortantOidc === undefined ? {} : { sortant: ctx.options.sortantOidc }),
      }),
  );
}

/** OAuth dependencies shared by the authorization server routes and the MCP bridge. */
export function oauthDeps(ctx: CoreContext): DependancesOAuth {
  return ctx.memo(OAUTH, () => ({
    base: ctx.base,
    config: () => ctx.auth.config(),
    fraicheursFournisseurs: async () => lireFraicheurs(ctx.auth),
    localReserveAuxAdmins: ctx.localReserveAuxAdmins,
    avertir: (message, erreur) => ctx.journal.child({ domaine: "comptes" }).warn({ err: erreur }, message),
    maintenant: () => (ctx.auth.maintenant ? ctx.auth.maintenant() : Date.now() / 1000),
  }));
}
