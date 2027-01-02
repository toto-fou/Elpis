// SPDX-License-Identifier: MIT
/** packages/sandbox/test/index.ts — the `@elpis/sandbox/test` entry: raw executor sections (`executorsSection`, `sandboxConfigOf`, `profilReseauDepuis`, `configuredImage`), the stateful fake docker, the scripted docker CLI, temporary folders, an open network profile and a resolver of made-up names. */
import type { NameResolver } from "../src/egress-names";
import type { ProfilReseau } from "../src/profils";

export {
  configuredImage,
  creerFauxDocker,
  executorsSection,
  profilReseauDepuis,
  sandboxConfigOf,
} from "../src/test";
export type { FauxDocker } from "../src/test";
export { FauxCli, dossierTemporaire } from "./aides";
export type { Regle, ProcessusScripte } from "./aides";

/** Network profile open without any protection but for what `p` says. */
export const networkProfile = (p: Partial<ProfilReseau> = {}): ProfilReseau => ({
  id: "p",
  name: "P",
  description: "",
  mode: "bridge",
  ips: [],
  domains: [],
  ports: [],
  dns: [],
  block_metadata: false,
  block_lan: false,
  block_host: false,
  git_access: "all",
  git_servers: [],
  ...p,
});

/** Resolver of the names of `zone`; any other name has no address. */
export const resolverOf =
  (zone: Readonly<Record<string, readonly string[]>>): NameResolver =>
  async (name) => [...(zone[name] ?? [])];
export { proxyWithoutContainer } from "./egress-program";
