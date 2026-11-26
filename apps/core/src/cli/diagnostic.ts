// SPDX-License-Identifier: MIT
/** apps/core/src/cli/diagnostic.ts — contrôles de `./elpis doctor` faits par le core : dossiers de données sur disque local (verrou_fichier fs-local), réglages lus dans la configuration. */
import { pyPath, rstripPy, stripPy } from "@elpis/common";
import { config, configRag, DB_BACKENDS_RETIRED, pyJoin, pyParent } from "@elpis/config";
import { systemesDistants } from "@elpis/locks";

import type { Sorties } from "./commun";

/** `chemins_de_donnees` : dossiers où vivent des verrous partagés (base, bacs, mémoire, skills, historique, exécution). */
export function cheminsDeDonnees(env: NodeJS.ProcessEnv = process.env): string[] {
  const out = [
    pyParent(config.DB_PATH),
    config.SANDBOX_DIR,
    config.MEMORY_DIR,
    config.SKILLS_DIR,
    config.USER_SKILLS_DIR,
    env["APP_FILE_HISTORY_DIR"] || pyJoin(config.PROJECT_ROOT, "user_db/file_history"),
  ].map(pyPath);
  const execution = stripPy(env["ELPIS_RUNTIME_DIR"] ?? "");
  if (execution) out.push(pyPath(execution));
  return out;
}

/** `python -m shared_infra.runtime.verrou_fichier fs-local [CHEMIN…]` : code 1 et la liste si un dossier est sur un système réseau. */
export function fsLocal(chemins: readonly string[], s: Sorties, montages?: string): number {
  const distants = systemesDistants(chemins.length ? chemins : cheminsDeDonnees(), montages);
  if (distants === null) {
    s.sortie("mount table unreadable\n");
    return 1;
  }
  s.sortie(`${distants.map(([c, fs]) => `${c} sur ${fs}`).join("; ") || "disques locaux"}\n`);
  return distants.length ? 1 : 0;
}

/** Dossiers du RAG que le lanceur donne au core et à l'extracteur : magasin (`RAG_STORE_DIR` > `rag.store_dir` > `<base>/rag`), cache (`RAG_CACHE_DIR` > `<magasin>-cache`). */
export function dossiersRag(env: NodeJS.ProcessEnv = process.env): { magasin: string; cache: string } {
  const magasin = configRag().store_dir;
  const cache = stripPy(env["RAG_CACHE_DIR"] ?? "");
  return { magasin, cache: cache ? pyPath(cache) : `${rstripPy(magasin, "/")}-cache` };
}

/** `config NOM` : réglage texte de la configuration (SANDBOX_DIR, LLAMA_URL, RAG_STORE_DIR, RAG_CACHE_DIR…) ; `base-retiree` : « oui » si le moteur est retiré. */
export function reglage(nom: string, s: Sorties): number {
  if (nom === "base-retiree") {
    s.sortie(`${DB_BACKENDS_RETIRED.includes(config.DB_BACKEND) ? "oui" : "non"}\n`);
    return 0;
  }
  if (nom === "RAG_STORE_DIR" || nom === "RAG_CACHE_DIR") {
    const d = dossiersRag();
    s.sortie(`${nom === "RAG_STORE_DIR" ? d.magasin : d.cache}\n`);
    return 0;
  }
  const v = Object.hasOwn(config, nom) ? (config as unknown as Record<string, unknown>)[nom] : undefined;
  if (typeof v !== "string") {
    s.erreur(`réglage inconnu ou non textuel : ${nom}\n`);
    return 2;
  }
  s.sortie(`${v}\n`);
  return 0;
}
