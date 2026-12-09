// SPDX-License-Identifier: MIT
/** apps/core/src/cli/sauvegarde.ts — `./elpis backup` (shared_infra/ops/backup_cli.py) : archive de la console construite dans backups/ (ou écrite sur la sortie standard, ELPIS_SAUVEGARDE_SUR_SORTIE=1), /work lu par l'hôte d'outils ; code 1 sans la base, 3 sans le /work d'un compte. */
import {
  chmodSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import path from "node:path";

import { statIfPresent } from "@elpis/common";
import { config } from "@elpis/config";
import type { Base } from "@elpis/db";

import { remplacerBase } from "../base";
import { installerMetriquesBoucle } from "../loop/ports";
import { logMetric } from "../observability/metriques-evenements";
import {
  backupIncomplete,
  brancherTravail,
  dossierConstruction,
  estPortee,
  makeBackupZip,
  SCOPES,
} from "../ops/sauvegarde";
import type { PortTravail, Portee } from "../ops/sauvegarde";
import { portTravailHote } from "../ops/travail-hote";
import { LecteurZip } from "../ops/zip-disque";
import { helpExit, parseCommandLine, usageExit } from "./arguments";
import type { CommandText, Exit } from "./arguments";
import { baseALaDemande, journalCli, sortieArguments, sortiesProcessus } from "./commun";
import type { Sorties } from "./commun";
import type { RetenirAudit } from "./journal-cli";

const USAGE = "./elpis backup [-h] [--dest DEST] [{full,db,sandboxes,mcp}]";

export const TEXTE_SAUVEGARDE: CommandText = {
  prog: "./elpis backup",
  usage: USAGE,
  help:
    `usage: ${USAGE}\n\nSauvegarde de l'instance (archive zip).\n\npositional arguments:\n` +
    "  {full,db,sandboxes,mcp}\n\noptions:\n" +
    "  -h, --help            show this help message and exit\n" +
    "  --dest DEST           dossier de destination (défaut : backups/ du dépôt)\n",
};

/** `./elpis backup [--dest DEST] [scope]`: scope and destination, or the help / usage error to print. */
export function lireLigneSauvegarde(argv: readonly string[]): { scope: Portee; dest: string | null } | Exit {
  const lu = parseCommandLine(argv, { dest: { type: "string" } });
  if ("error" in lu) return usageExit(TEXTE_SAUVEGARDE, lu.error);
  if (lu.values["help"] === true) return helpExit(TEXTE_SAUVEGARDE);
  const [scope = "full", ...extra] = lu.positionals;
  if (extra.length) return usageExit(TEXTE_SAUVEGARDE, `unrecognized arguments: ${extra.join(" ")}`);
  if (!estPortee(scope))
    return usageExit(
      TEXTE_SAUVEGARDE,
      `argument scope: invalid choice: '${scope}' (choose from ${SCOPES.join(", ")})`,
    );
  const dest = lu.values["dest"];
  return { scope, dest: typeof dest === "string" ? dest : null };
}

/** Archive CHEMIN recopiée sur le descripteur FD (sortie standard : root la reçoit sous un compte par service). */
function recopier(chemin: string, fd: number): void {
  const source = openSync(chemin, "r");
  try {
    const b = Buffer.allocUnsafe(1 << 20);
    for (let n = readSync(source, b); n > 0; n = readSync(source, b)) {
      for (let fait = 0; fait < n;) fait += writeSync(fd, b, fait, n - fait);
    }
  } finally {
    closeSync(source);
  }
}

interface DependancesSauvegarde {
  readonly sorties?: Sorties;
  /** Base de l'instance ; défaut : celle de la configuration, ouverte au premier usage. */
  readonly base?: Base;
  /** /work des comptes ; défaut : l'hôte d'outils du bac de chaque compte. */
  readonly travail?: PortTravail;
  /** Détails de la ligne du journal de sécurité (`cli.backup`). */
  readonly retenirAudit?: RetenirAudit;
  /** Archive construite dans le dossier temporaire puis écrite sur ce descripteur (sortie standard : 1) ; défaut : 1 si `ELPIS_SAUVEGARDE_SUR_SORTIE=1`. */
  readonly fdSortie?: number;
}

/** `main` de backup_cli : chemin de l'archive sur stdout, fichiers ignorés sur stderr. */
export async function sauvegarder(argv: readonly string[], dep: DependancesSauvegarde = {}): Promise<number> {
  const s = dep.sorties ?? sortiesProcessus;
  const lu = lireLigneSauvegarde(argv);
  if ("code" in lu) return sortieArguments(lu, s);
  const { scope } = lu;
  dep.retenirAudit?.({ scope });
  // Un compte par service : ./elpis (root) reçoit l'archive sur la sortie standard et la range dans backups/, que ce compte n'écrit pas.
  const fdSortie = dep.fdSortie ?? (process.env["ELPIS_SAUVEGARDE_SUR_SORTIE"] === "1" ? 1 : null);
  const versSortie = fdSortie !== null;
  const destBrut = lu.dest;
  const dest = versSortie
    ? mkdtempSync(path.posix.join(dossierConstruction(), "elpis-sauvegarde-"))
    : typeof destBrut === "string" && destBrut
      ? destBrut
      : path.posix.join(config.PROJECT_ROOT, "backups");
  if (!statIfPresent(dest)?.isDirectory()) {
    mkdirSync(dest, { recursive: true });
    chmodSync(dest, 0o700);
  }
  const ouverte = dep.base ? null : baseALaDemande();
  const base = dep.base ?? (ouverte as { base: Base }).base;
  const journal = journalCli();
  const metriques: Promise<void>[] = [];
  installerMetriquesBoucle((type, valeur, tags, userId) => {
    const p = logMetric(base, type, valeur, tags, userId);
    metriques.push(p);
    return p;
  });
  remplacerBase(base);
  brancherTravail(dep.travail ?? portTravailHote(base, journal));
  try {
    const { chemin, nom } = await makeBackupZip(base, scope, { dossier: dest, journal });
    const cible = path.posix.join(dest, nom);
    renameSync(chemin, cible);
    const zf = await LecteurZip.ouvrir(cible);
    let noms: string[];
    try {
      noms = zf.membres.map((m) => m.nom);
      if (noms.includes("backup-warnings.txt"))
        s.erreur((await zf.lireNom("backup-warnings.txt")).toString("utf8"));
    } finally {
      await zf.fermer();
    }
    if (fdSortie !== null) recopier(cible, fdSortie);
    else s.sortie(`${cible}\n`);
    if ((scope === "full" || scope === "db") && !noms.some((n) => n.startsWith("db/"))) {
      s.erreur("sauvegarde incomplète : la base n'y est pas\n");
      return 1;
    }
    if (backupIncomplete(nom)) {
      s.erreur("sauvegarde incomplète : /work d'au moins un compte non sauvegardé\n");
      return 3;
    }
    return 0;
  } finally {
    await Promise.allSettled(metriques);
    installerMetriquesBoucle(null);
    brancherTravail(null);
    remplacerBase(undefined);
    await ouverte?.fermer();
    if (versSortie) rmSync(dest, { recursive: true, force: true });
  }
}
