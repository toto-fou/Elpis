// SPDX-License-Identifier: MIT
/** apps/core/src/cli/journal-cli.ts — ligne du journal de sécurité d'une commande `./elpis` (sauvegarde, base, vérification du journal), sans jamais changer son code de sortie. */
import { existsSync } from "node:fs";
import { userInfo } from "node:os";

import { racineDepot } from "@elpis/config";
import {
  arreterAudit,
  auditEvent,
  configureAudit,
  auditCleRequise,
  defaultAuditKeyPath,
  demarrerAudit,
} from "@elpis/security";

import { dossierAudit } from "./audit";

/** Détails de la ligne à écrire ; `action` la fixe quand la commande ne la connaît qu'après analyse de ses arguments. */
export type RetenirAudit = (details: Record<string, unknown>, action?: string) => void;

export interface ReglagesAuditCli {
  env?: NodeJS.ProcessEnv;
  racine?: string;
  /** Compte du système qui a lancé la commande (défaut : `SUDO_USER`, sinon le compte courant). */
  utilisateurOs?: string;
}

/** Écrit l'événement de la commande (service `cli`, sans compte applicatif), jamais dans un dossier à créer (il le serait en root) ; un échec est dit sur stderr, le code de sortie ne change pas. */
function ecrire(action: string, details: Record<string, unknown>, code: number, r: ReglagesAuditCli): void {
  try {
    const env = r.env ?? process.env;
    const dossier = dossierAudit(env, r.racine ?? racineDepot());
    if (!existsSync(dossier)) {
      process.stderr.write(
        `journal de sécurité : ${dossier} absent, ligne ${action} non écrite (sudo ./elpis audit setup)\n`,
      );
      return;
    }
    configureAudit({
      service: "cli",
      auditDir: dossier,
      hmacKeyPath: defaultAuditKeyPath(env),
      cleRequise: auditCleRequise(env),
    });
    demarrerAudit();
    auditEvent({
      userId: null,
      username: null,
      action,
      outcome: code === 0 ? "success" : "failure",
      details: { ...details, os_user: r.utilisateurOs ?? (env["SUDO_USER"] || userInfo().username) },
    });
    arreterAudit();
  } catch (e) {
    // l'audit ne change pas le code de sortie, mais son échec est dit
    process.stderr.write(
      `journal de sécurité : ligne ${action} non écrite (${e instanceof Error ? e.name : "erreur"}) ; voir ./elpis doctor\n`,
    );
  }
}

/** Exécute la commande ; si elle a déclaré ses détails (`retenir`), une ligne `action` (ou celle donnée à `retenir`) est écrite après coup, outcome selon le code de sortie. */
export async function avecAuditCli(
  action: string | null,
  executer: (retenir: RetenirAudit) => Promise<number>,
  r: ReglagesAuditCli = {},
): Promise<number> {
  const lu: { action: string | null; details: Record<string, unknown> | null } = { action, details: null };
  const retenir: RetenirAudit = (d, a) => {
    lu.details = { ...lu.details, ...d };
    if (a !== undefined) lu.action = a;
  };
  let code = 1;
  try {
    code = await executer(retenir);
    return code;
  } finally {
    if (lu.details !== null && lu.action !== null) ecrire(lu.action, lu.details, code, r);
  }
}
