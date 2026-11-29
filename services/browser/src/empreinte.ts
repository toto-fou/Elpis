// SPDX-License-Identifier: MIT
/** services/browser/src/empreinte.ts — `node services/browser/dist/empreinte.mjs` : le bundle voisin vient-il des sources du dépôt (`ELPIS_RACINE`, sinon trois niveaux au-dessus) ? Pour l'installeur et le diagnostic, sans charger le service. */
import path from "node:path";

import { verifierEmpreinteBundle } from "@elpis/common/empreinte";

const dossier = import.meta.dirname;
process.exitCode = verifierEmpreinteBundle(dossier, path.resolve(dossier, "..", "..", ".."), (ligne) => {
  process.stdout.write(`${ligne}\n`);
});
