// SPDX-License-Identifier: MIT
/** apps/core/src/tools/routes.ts — `POST /api/tools/extract-text` : texte d'un fichier envoyé, UTF-8 sinon latin-1, 2 Mo au plus (routes/tools.py). */
import { readFile } from "node:fs/promises";

import { HttpError, messageErreurOs } from "@elpis/common";

import type { Famille } from "../routes";
import { lireFormulaire, parseInput, receivedFile } from "@elpis/http";
import { z } from "zod";
import type { CoreModule } from "../core-module";
import type { Base } from "@elpis/db";
import { getAllUsers } from "@elpis/auth";
import type { CycleDeVie } from "../cycle";
import type { Journal } from "../journal";
import { annulerEnFondDuCompte } from "./builtin/task/fond";
import { fermerNavigateursEnfantsOrphelins } from "./builtin/task/controles";
import { brancherInvalidationOutils, brancherOutilsMcp } from "./mcp/clients";

/** UTF-8 that refuses invalid bytes and keeps a BOM as U+FEFF; a file that is not UTF-8 is read as Latin-1. */
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export const MAX_EXTRACTION = 2 * 1024 * 1024;

/** The text-extraction form: one file part. */
const extractForm = z.object({ file: receivedFile });

export const familleOutils: Famille = {
  nom: "outils",
  routes: [
    {
      methode: "POST",
      chemin: "/api/tools/extract-text",
      processus: ["main"],
      acces: "session",
      traiter: async (req) => {
        const { file } = parseInput("body", extractForm, { file: (await lireFormulaire(req)).get("file") });
        if (file.taille > MAX_EXTRACTION)
          throw new HttpError(
            413,
            `Fichier trop volumineux (plafond : ${Math.floor(MAX_EXTRACTION / (1024 * 1024))} Mo).`,
          );
        let octets: Buffer;
        try {
          octets = await readFile(file.chemin);
        } catch (e) {
          throw new HttpError(500, `Erreur lecture fichier: ${messageErreurOs(e, file.chemin)}`);
        }
        let texte: string;
        try {
          texte = UTF8_STRICT.decode(octets);
        } catch (e) {
          if (!(e instanceof TypeError)) throw e;
          texte = octets.toString("latin1");
        }
        return { ok: true, filename: file.filename, content: texte, size: texte.length };
      },
    },
  ],
};

/** Sessions de navigateur des sous-agents laissées par le process précédent fermées au démarrage de main, en arrière-plan, par le service de chaque bac ; `BROWSER_CHILD_CLEANUP=0` le coupe (tests). */
export function brancherNettoyageNavigateursEnfants(
  cycle: CycleDeVie,
  journal: Journal,
  env: NodeJS.ProcessEnv = process.env,
  base?: Base,
): void {
  if (["0", "false", "no", ""].includes((env["BROWSER_CHILD_CLEANUP"] ?? "1").trim().toLowerCase())) return;
  cycle.auDemarrage(
    "sessions de navigateur des sous-agents du process précédent",
    async () => {
      const n = await fermerNavigateursEnfantsOrphelins(
        base === undefined ? {} : { comptes: async () => await getAllUsers(base) },
      );
      if (n > 0) journal.info(`${n} session(s) de navigateur de sous-agents du process précédent fermée(s)`);
    },
    { modes: ["main"], arrierePlan: true },
  );
}

export const module: CoreModule = {
  name: "tools",
  wire: {
    scheduler: (ctx) => brancherNettoyageNavigateursEnfants(ctx.cycle, ctx.journal, process.env, ctx.base),
    jobs: () => {
      brancherOutilsMcp();
      brancherInvalidationOutils();
    },
  },
  routes: () => familleOutils,
  stopAccount: (_ctx, uid) => annulerEnFondDuCompte(uid),
};
