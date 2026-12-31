// SPDX-License-Identifier: MIT
/** apps/toolhost/src/stdio.ts — `main.mjs --stdio --families <f>`: native families served on stdio (`_meta` identity, no token, no port). */
import type { Readable, Writable } from "node:stream";

import {
  arreterReadinessCache,
  closeNetwork,
  definirFabriqueAgent,
  networkSettings,
  setProfileSource,
} from "@elpis/sandbox";
import { reloadConfig } from "@elpis/config";
import { AgentClient } from "./files";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Agent } from "undici";

import { fermerBaseHote, ouvrirBaseHote } from "./base-hote";
import { applyEnvironment } from "./config";
import type { ToolhostConfig } from "./config";
import { journal as createJournal } from "./journal";
import type { Journal } from "./journal";
import { avertirFamillesIgnorees, creerServeurNatif, famillesNativesActives } from "./mcp/natives";
import type { FabriqueNative } from "./mcp/natives";
import { NATIVE_FACTORIES } from "./mcp/registry";
import { engine } from "./office/engine/pool";
import { drainSheetBuilds } from "./office/previews/sheets";
import { reviewNetworks } from "./sandbox/internal";
import { CallbackClient } from "./callback";

const SIGNALS: readonly NodeJS.Signals[] = ["SIGTERM", "SIGINT", "SIGHUP"];

interface StdioOptions {
  readonly journal: Journal;
  readonly factories?: Readonly<Record<string, FabriqueNative>>;
  /** JSON-RPC channel (tests); default: stdin and stdout of the process. */
  readonly input?: Readable;
  readonly output?: Writable;
}

/** Serves the native families of `tc.families` on stdio until the input closes; none served: refused (code 2). */
export async function serveStdio(tc: ToolhostConfig, o: StdioOptions): Promise<number> {
  const factories = o.factories ?? NATIVE_FACTORIES;
  const natives = famillesNativesActives(tc, factories, o.journal);
  avertirFamillesIgnorees(tc, natives, o.journal);
  if (natives.length === 0) {
    o.journal.error("stdio: none of the requested families is served (--families <family>)");
    return 2;
  }
  tc.transport = "stdio";
  tc.transports = [];
  applyEnvironment(tc);
  reloadConfig();
  for (const w of tc.warnings) o.journal.warn(w);
  return serveNatives(tc, natives, factories, o);
}

/** Native families on stdio: a session without token (identity from `_meta`, callback to the core for the id) that sees every registered family. */
async function serveNatives(
  tc: ToolhostConfig,
  natives: readonly string[],
  factories: Readonly<Record<string, FabriqueNative>>,
  o: StdioOptions,
): Promise<number> {
  const agent = new Agent({ connect: { timeout: 5_000 }, keepAliveTimeout: 4_000 });
  const callback = new CallbackClient({ appUrl: tc.app_url, jeton: tc.token, journal: o.journal, agent });
  definirFabriqueAgent((bac) => new AgentClient(bac));
  if (callback.enabled) setProfileSource((uid) => callback.networkProfileOf(uid));
  const sweep = setInterval(() => void reviewNetworks(), networkSettings.liveMs);
  await ouvrirBaseHote(createJournal);
  const { serveur: server } = creerServeurNatif(
    { tc, fabriques: factories, rappel: callback, journal: o.journal },
    natives,
  );
  const input = o.input ?? process.stdin;
  const transport = new StdioServerTransport(input, o.output ?? process.stdout);
  const close = (): void => void transport.close();
  const closed = new Promise<void>((done) => {
    transport.onclose = done;
  });
  input.once("end", close);
  for (const s of SIGNALS) process.on(s, close);
  await server.connecter(transport, { famille: null, niveau: null, jetonDefaut: null });
  await closed;
  for (const s of SIGNALS) process.off(s, close);
  clearInterval(sweep);
  closeNetwork();
  arreterReadinessCache();
  await drainSheetBuilds();
  engine.close();
  definirFabriqueAgent(null);
  await fermerBaseHote();
  await agent.destroy();
  return 0;
}
