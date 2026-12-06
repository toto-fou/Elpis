// SPDX-License-Identifier: MIT
/** packages/config/src/instance.ts — réglages du process : objet `config` mutable, calculé au premier import. */
import path from "node:path";

import { realpathLenient } from "@elpis/common";

import { readJsonFile, resolveConfigJsonPath } from "./brut";
import type { ConfigFile } from "./config-file-schema";
import { calculerReglages, propagerEnv } from "./reglages";
import type { Reglages } from "./reglages";

/** Racine du dépôt : `ELPIS_RACINE`, sinon trois niveaux au-dessus de ce fichier (`packages/config/src`). */
export function racineDepot(): string {
  return realpathLenient(process.env["ELPIS_RACINE"] || path.resolve(import.meta.dirname, "..", "..", ".."));
}

function calculerDepuisProcessus(): { reglages: Reglages; file: ConfigFile } {
  const racine = racineDepot();
  const cheminConfig = resolveConfigJsonPath(process.env, racine);
  const { reglages, file } = calculerReglages(process.env, readJsonFile(cheminConfig), racine, cheminConfig);
  propagerEnv(process.env, reglages);
  return { reglages, file };
}

const initial = calculerDepuisProcessus();

export const config: Reglages = initial.reglages;

let bootView: ConfigFile = initial.file;

/** config.json as read at boot, typed by its schema (frozen). */
export function bootConfigFile(): ConfigFile {
  return bootView;
}

/** Recalcule tous les réglages depuis l'env et le disque, dans le même objet `config`. */
export function remplacerConfig(): void {
  const nouveau = calculerDepuisProcessus();
  Object.assign(config, nouveau.reglages);
  bootView = nouveau.file;
}
