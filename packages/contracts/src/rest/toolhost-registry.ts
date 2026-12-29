// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/toolhost-registry.ts — registry of the REST routes served by the tool host (`/api/sandbox/*`, `/api/terminal/*`): method, path, body, success reply; outside main, hence a separate registry. */
import { contractLookup } from "./contrat";
import type { ContratToolhost } from "./contrat";
export type { ContratToolhost } from "./contrat";

import { routes as sandboxFiles } from "./routes/toolhost/bac-fichiers";
import { routes as sandboxSnapshots } from "./routes/toolhost/bac-instantanes";
import { routes as sandboxOffice } from "./routes/toolhost/bac-office";
import { routes as sandboxGit } from "./routes/toolhost/sandbox-git";
import { routes as sandboxTerminal } from "./routes/toolhost/bac-terminal";

/** Domain lists in assembly order, as for `CONTRATS_REST`. */
export const CONTRATS_REST_TOOLHOST: readonly ContratToolhost[] = [
  sandboxFiles,
  sandboxSnapshots,
  sandboxOffice,
  sandboxGit,
  sandboxTerminal,
].flatMap((routes) => routes);

/** Contract of a concrete request of the tool host. */
export const contratToolhostDe = contractLookup(CONTRATS_REST_TOOLHOST);
