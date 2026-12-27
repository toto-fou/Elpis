// SPDX-License-Identifier: MIT
/** apps/toolhost/src/app.ts — serveur Fastify de l'hôte d'outils : socle de @elpis/http, porte d'entrée avant le routage, gardes de l'hôte. */
import { HttpError } from "@elpis/common";
import { cheminDecode, creerAppHttp, premierEntete } from "@elpis/http";
import type { DefinitionRoute as DefinitionRouteHttp, Famille as FamilleHttp } from "@elpis/http";
import { originAllowed } from "@elpis/mcp";
import type { FastifyInstance, FastifyRequest } from "fastify";

import type { ToolhostConfig } from "./config";
import type { Journal } from "./journal";
import { familleDuChemin, installerPorte, sansRoute } from "./porte";
import { installPreviewTunnel } from "./preview-tunnel";
import type { OpenTunnel } from "./preview-tunnel";

export type ModeToolhost = "toolhost";
/** `enveloppe` : jeton de service et enveloppe d'identité (porte de l'API) ; `mcp` : portes du service MCP des familles natives. */
export type AccesToolhost = "public" | "enveloppe" | "mcp";
export type DefinitionRoute = DefinitionRouteHttp<ModeToolhost, AccesToolhost>;
export type Famille = FamilleHttp<ModeToolhost, AccesToolhost>;

export interface OptionsAppToolhost {
  readonly tc: ToolhostConfig;
  readonly familles: readonly Famille[];
  readonly journal?: Journal;
  readonly arretEnCours?: () => boolean;
  /** Connection to a server of an account's sandbox; tests: a double. */
  readonly tunnel?: OpenTunnel;
}

/** Défense en profondeur : la porte a déjà posé l'identité de l'enveloppe. */
function gardeEnveloppe(requete: FastifyRequest): void {
  if (requete.identite === null)
    throw new HttpError(401, "identity envelope missing or invalid", { "WWW-Authenticate": "Bearer" });
}

/** Défense en profondeur : Origin et famille déjà contrôlés par la porte. */
function gardeMcp(requete: FastifyRequest): void {
  if (!originAllowed(premierEntete(requete, "origin"))) throw new HttpError(403, "origin not allowed");
  if (familleDuChemin(cheminDecode(requete)) === null) throw new HttpError(404);
}

export async function creerAppToolhost(o: OptionsAppToolhost): Promise<FastifyInstance> {
  return creerAppHttp<ModeToolhost, AccesToolhost>({
    mode: "toolhost",
    familles: o.familles,
    gardes: { enveloppe: gardeEnveloppe, mcp: gardeMcp },
    extensions: [
      (app) => {
        const gate = { jeton: o.tc.token, decalageMaxS: o.tc.identity_max_skew_s };
        installerPorte(app, gate);
        const closeTunnels = installPreviewTunnel(app.server, gate, o.tunnel);
        app.addHook("preClose", (done) => {
          closeTunnels();
          done();
        });
      },
    ],
    introuvable: sansRoute,
    ...(o.journal ? { journal: o.journal } : {}),
    ...(o.arretEnCours ? { arretEnCours: o.arretEnCours } : {}),
    corsOrigines: [],
  });
}
