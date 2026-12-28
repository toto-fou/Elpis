// SPDX-License-Identifier: MIT
/** apps/toolhost/test/index.ts — the `@elpis/toolhost/test` entry: the tool host pieces the core tests mount (console routes, host store, terminal socket loop) and the host test helpers. */
export { fermerBaseHote, ouvrirBaseHote } from "../src/base-hote";
export { dockerTimeouts, consoleRoutes } from "../src/sandbox/console";
export { boucleWs, tamponner } from "../src/terminal/ws";
export {
  lignesJournal,
  journalMuet,
  SVC,
  configTest,
  defaultConfig,
  enveloppe,
  entetes,
  hoteTest,
  dossierTemporaire,
} from "./aides";
export type { HoteTest } from "./aides";
export { creerFauxDockerTerminal, FauxPty, lanceurFactice, FausseSocket, attendre } from "./terminal-aides";
export type { FauxDockerTerminal } from "./terminal-aides";
