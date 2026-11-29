// SPDX-License-Identifier: MIT
/** packages/sandbox/src/outils-hote.ts — recherche d'un exécutable du PATH et décodage UTF-8 tolérant, sans appel Docker (feuille partagée). */
import { accessSync, constants, statSync } from "node:fs";
import path from "node:path";

const DECODEUR_REMPLACE = new TextDecoder("utf-8", { ignoreBOM: true });

/** `shutil.which(nom)` : premier exécutable (fichier, droit d'exécution) du PATH, sinon `null`. */
export function which(nom: string, chemins = process.env["PATH"] ?? ""): string | null {
  for (const dossier of chemins.split(path.delimiter)) {
    const candidat = path.join(dossier || ".", nom);
    try {
      if (!statSync(candidat).isFile()) continue;
      accessSync(candidat, constants.X_OK);
      return candidat;
    } catch {
      continue;
    }
  }
  return null;
}

/** `bytes.decode("utf-8", errors="replace")`. */
export function decoderRemplace(octets: Buffer): string {
  return DECODEUR_REMPLACE.decode(octets);
}
