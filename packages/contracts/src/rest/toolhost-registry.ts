// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/toolhost-registry.ts — registry of the REST routes served by the tool host (`/api/sandbox/*`, `/api/terminal/*`): method, path, body, success reply; outside main, hence a separate registry. */
import { motif } from "./registre";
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

const PATTERNS = CONTRATS_REST_TOOLHOST.map((r) => ({
  r,
  re: motif(r.chemin),
  isStatic: !r.chemin.includes(":"),
}));

/** Contract of a concrete host request (query string ignored); a fixed path wins over a parameterized one. */
export function contratToolhostDe(method: string, url: string): ContratToolhost | undefined {
  const path = url.split("?")[0] ?? url;
  const candidates = PATTERNS.filter((m) => m.r.methode === method && m.re.test(path));
  return (candidates.find((m) => m.isStatic) ?? candidates[0])?.r;
}
