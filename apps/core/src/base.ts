// SPDX-License-Identifier: MIT
/** apps/core/src/base.ts — base de l'application : ouverture depuis la config, garde de génération, initialisation au démarrage (migrations du coffre appliquées par main seulement), puis suites du coffre et un compactage sous le verrou de schéma. */
import { config } from "@elpis/config";
import {
  compactAfterMigrations,
  createGenerationGuard,
  startDb as demarrerBaseCommune,
  MIGRATIONS_DB,
  cleanUpUnderLock,
  takeSchemaLock,
  walCheckpoint,
} from "@elpis/db";
import type { Base, Migration, InitReport } from "@elpis/db";

import { journal } from "./journal";
import type { ModeApp } from "./mode";
import { purgeOldMetrics } from "./observability/metriques-evenements";
import { repriseAxDuCore } from "./secrets/import-ax";
import { MIGRATION_MCP, reprendreMcpAuDemarrage } from "./secrets/migration-mcp";
import { portsMigrationsDuCore, reprendreAuDemarrage, retirerCleImagesParLaConsole } from "./secrets/reprise";

/** Implémentations des migrations du registre (`MIGRATIONS_TS` de @elpis/db) que main applique avec les ports du core ; admin, l'hôte d'outils et les commandes les lui laissent. */
export const MIGRATIONS_DU_CORE: readonly Migration[] = [...MIGRATIONS_DB, MIGRATION_MCP];

export { createGenerationGuard, publishedGeneration, dbSettings } from "@elpis/db";

let courante: Base | undefined;

export function base(): Base {
  if (!courante) throw new Error("application database is not open");
  return courante;
}

/** Pour les tests : pose (ou retire) la base du process. */
export function remplacerBase(nouvelle: Base | undefined): void {
  courante = nouvelle;
}

/** Purge des `metric_events` hors rétention (0 = illimitée), puis WAL compacté. */
async function nettoyer(b: Base): Promise<void> {
  if (config.METRICS_RETENTION_DAYS > 0) await purgeOldMetrics(b, config.METRICS_RETENTION_DAYS);
  await walCheckpoint(b);
}

/** `_run_startup_cleanup` : purge et WAL par un seul process (`.startup_cleanup.lock`, délai nul) ; déjà pris → on passe (faux). */
export function nettoyerAuDemarrage(b: Base): Promise<boolean> {
  return cleanUpUnderLock(b, nettoyer, journal);
}

/** Anciens identifiants AX de la base du core repris dans le coffre ; une panne n'empêche pas le démarrage, les lignes restantes attendent le suivant. */
async function reprendreAx(b: Base): Promise<void> {
  const log = journal("secrets");
  try {
    const bilan = await repriseAxDuCore(b);
    if (bilan.retirees || bilan.gardees)
      log.info(
        `legacy AX credentials: ${bilan.retirees} row(s) imported or dropped, ${bilan.gardees} kept for the next startup`,
      );
    if (!bilan.propre) log.warn("legacy AX credentials: WAL busy, file cleaned at the next startup");
  } catch (e) {
    log.warn(`former AX credentials not taken over: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Compactage unique des `tables` (anciennes valeurs hors du fichier) ; une erreur est journalisée, jamais bloquante. */
async function compacter(b: Base, tables: readonly string[]): Promise<void> {
  const log = journal("coffre");
  try {
    const propre = await compactAfterMigrations(b, tables);
    log.info(
      `database compacted after the vault migrations (${b.dialecte === "sqlite" ? "VACUUM" : `VACUUM FULL ${tables.join(", ")}`})`,
    );
    if (!propre) log.warn("compaction: WAL held by another process, truncated at the next checkpoint");
  } catch (e) {
    log.warn(
      `compaction after the vault migrations failed (${e instanceof Error ? e.message : String(e)}): ` +
        "former values may stay in free pages until the next VACUUM",
    );
  }
}

/** Suites du coffre au démarrage de main, après les migrations et sous le verrou de schéma (un seul process) : anciennes clés LLM et du moteur d'images, secrets MCP et anciens identifiants AX restés hors du coffre ; chacune ne fait rien sans reste, efface sous `secure_delete` et journalise après validation ; puis un seul compactage des tables des migrations appliquées et de celles dont une suite a retiré d'anciennes valeurs. */
async function reprendreCoffreAuDemarrage(b: Base, rapport: InitReport): Promise<void> {
  const verrou = await takeSchemaLock(journal);
  try {
    const tables = new Set(rapport.aCompacter);
    for (const t of await reprendreAuDemarrage(b, rapport, journal("coffre"))) tables.add(t);
    for (const t of await reprendreMcpAuDemarrage(b, rapport, journal("coffre"))) tables.add(t);
    await reprendreAx(b);
    if (tables.size) await compacter(b, [...tables]);
  } finally {
    await verrou?.rendre();
  }
}

/** `init_db` : droits des fichiers SQLite, schéma et migrations sous verrou (rapport journalisé) ; main seul applique les migrations du coffre (journal de sécurité écrit après validation), puis nettoyage et suites du coffre ; la console, l'ancienne clé d'images de config.json en comptes séparés. */
export async function demarrerBase(mode: ModeApp): Promise<InitReport> {
  const { base: nouvelle, rapport } = await demarrerBaseCommune({
    garde: createGenerationGuard({ journal }),
    ...(mode === "main"
      ? { apres: nettoyerAuDemarrage, migrations: MIGRATIONS_DU_CORE, ports: portsMigrationsDuCore() }
      : {}),
    journal,
  });
  courante = nouvelle;
  if (mode === "main") await reprendreCoffreAuDemarrage(nouvelle, rapport);
  else await retirerCleImagesParLaConsole(nouvelle, journal("coffre"));
  return rapport;
}
