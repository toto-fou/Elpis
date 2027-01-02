// SPDX-License-Identifier: MIT
/** packages/sandbox/test/egress-program.ts — the program of the proxy's container as the build makes it, with the bounds of its relays read from `RELAY_SETTINGS`. */
import path from "node:path";

import { build } from "esbuild";

import { proxySettings } from "../src/egress-proxy";
import { dossierTemporaire } from "./aides";

const PROGRAM = `import { relaySettings } from "@elpis/security/relay-socket";
  import "./egress-main";
  Object.assign(relaySettings, JSON.parse(process.env.RELAY_SETTINGS || "{}"));`;

/** Written in `folder`, or another program `contents` beside the sources; its path. */
export async function egressProgram(folder: string, contents = PROGRAM): Promise<string> {
  const outfile = path.join(folder, "egress.mjs");
  await build({
    stdin: { contents, resolveDir: path.join(import.meta.dirname, "..", "src") },
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    outfile,
  });
  return outfile;
}

/** The proxy as a program of this machine instead of a container; gives the way back. */
export async function proxyWithoutContainer(): Promise<() => void> {
  const [folder, remove] = dossierTemporaire("egress-program-");
  const program = await egressProgram(folder);
  const { command } = proxySettings;
  proxySettings.command = (sockets) => [process.execPath, [program, sockets]];
  return () => {
    proxySettings.command = command;
    remove();
  };
}
