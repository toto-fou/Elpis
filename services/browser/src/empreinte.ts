// SPDX-License-Identifier: MIT
/** services/browser/src/empreinte.ts — `node services/browser/dist/empreinte.mjs`: does the bundle next to it come from the sources of the repository (`ELPIS_RACINE`, else three levels up)? For the installer and the diagnosis, without loading the service. */
import path from "node:path";

import { verifierEmpreinteBundle } from "@elpis/common/empreinte";

const dossier = import.meta.dirname;
process.exitCode = verifierEmpreinteBundle(dossier, path.resolve(dossier, "..", "..", ".."), (ligne) => {
  process.stdout.write(`${ligne}\n`);
});
