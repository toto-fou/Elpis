// SPDX-License-Identifier: MIT
/** apps/core/test/index.ts — the `@elpis/core/test` entry: the core pieces the tool host tests plug into (store swap, MCP clients, connectors, secrets, chat store, zip, pages) and the core test helpers. */
export { remplacerBase } from "../src/base";
export { upsertChat, mergeMetaJson } from "../src/chat/stockage";
export { createConnector, getConnector, listConnectors } from "../src/git/connecteurs";
export { buildCallMeta } from "../src/loop/dispatch-outils";
export { portTravailHote } from "../src/ops/travail-hote";
export { EcrivainZip, LecteurZip } from "../src/ops/zip-disque";
export { creerFamilleInterneToolhost } from "../src/relay/http-routes";
export { runChatKey } from "../src/routines/planificateur";
export { creerFamilleSecrets } from "../src/secrets/routes";
export { creerSecret, modifierSecret } from "../src/secrets/stockage";
export {
  ClientMcpHttp,
  ClientMcpParFamille,
  pickToolPayload,
  resoudreClientMcp,
} from "../src/tools/mcp/clients";
export { Pages } from "../src/web/pages";
export { appTest, journalMuet } from "./aides";
export { FauxLan } from "./faux-lan";
export type { ReponseScriptee } from "./faux-lan";
