// SPDX-License-Identifier: MIT
/** packages/sandbox/test/index.ts — the `@elpis/sandbox/test` entry: raw executor sections (`executorsSection`, `profilReseauDepuis`, `configuredImage`), the stateful fake docker, the scripted docker CLI, temporary folders and the guard DNS. */
export { configuredImage, creerFauxDocker, executorsSection, profilReseauDepuis } from "../src/test";
export type { FauxDocker } from "../src/test";
export { DNS_DE_GARDE } from "../src/reseau";
export { FauxCli, dossierTemporaire } from "./aides";
export type { Regle, ProcessusScripte } from "./aides";
