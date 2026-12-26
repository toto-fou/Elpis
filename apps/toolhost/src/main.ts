// SPDX-License-Identifier: MIT
/** apps/toolhost/src/main.ts — entry point of the tool host (`node apps/toolhost/dist/main.mjs`): configuration, gate, routes, MCP facade, graceful shutdown; `--stdio` for a third-party application; `--natif`, `--empreinte` and `--familles-natives` for the launcher; `--familles-relayees` (none) and `--elpis-tools` (no effect) for the `./elpis` and systemd units of before an update. */
import path from "node:path";

import { brancherJournal as brancherJournalCommun } from "@elpis/common";
import { verifierEmpreinteBundle } from "@elpis/common/empreinte";
import { journalRacine } from "@elpis/http";
import { parseFamilies } from "@elpis/mcp";
import {
  stopAudit,
  viderRafalesAudit,
  brancherJournal as brancherJournalSecurite,
  configureAudit,
  defaultAuditDir,
  auditKeyRequired,
  defaultAuditKeyPath,
  startAudit,
} from "@elpis/security";
import { brancherJournal as brancherJournalVerrous, definirProcessus } from "@elpis/locks";
import { reloadConfig } from "@elpis/config";

import { creerAppToolhost } from "./app";
import { fermerBaseHote, ouvrirBaseHote } from "./base-hote";
import { applyEnvironment, isBindAllowed, loadConfig, portedNatives } from "./config";
import { compose } from "./composition";
import { CycleDeVie, DELAI_ARRET_MS } from "./cycle";
import { journal } from "./journal";
import { niveauDuJournal, parseFamiliesArgv } from "./lanceur";
import { avertirFamillesIgnorees, famillesNativesActives } from "./mcp/natives";
import { NATIVE_FACTORIES } from "./mcp/registry";
import { checkBundle } from "./self-check";
import { serveStdio } from "./stdio";

const FORCE_GRACE_MS = 2_000;
/** Exit after a SIGHUP: asks the launcher for a restart (relance.sh, SuccessExitStatus=75), like the core. */
const RESTART_CODE = 75;

/** Exit code of a command, a refusal or the stdio session; `null`: service started, stopped by a signal. */
async function main(argv: readonly string[]): Promise<number | null> {
  const print = (l: string): boolean => process.stdout.write(`${l}\n`);
  if (argv.includes("--natif")) return checkBundle(print);
  if (argv.includes("--familles-relayees")) {
    print("");
    return 0;
  }
  if (argv.includes("--elpis-tools")) {
    process.stderr.write(
      "elpis-tools is retired: nothing to serve (sudo ./elpis service install removes its unit).\n",
    );
    return 0;
  }
  if (argv.includes("--empreinte"))
    return verifierEmpreinteBundle(
      import.meta.dirname,
      path.resolve(import.meta.dirname, "..", "..", ".."),
      print,
    );
  const level = niveauDuJournal(process.env["TOOLHOST_LOG_LEVEL"]);
  if (level !== null) journalRacine.level = level;
  definirProcessus("toolhost");
  brancherJournalCommun(journal);
  brancherJournalSecurite(journal);
  brancherJournalVerrous(journal);
  const log = journal("toolhost");
  const tc = loadConfig();
  const fams = parseFamiliesArgv(argv);
  if (fams !== null) {
    tc.families = parseFamilies(fams, (w) => log.warn(w));
    tc.familles_natives = portedNatives(tc.families);
  }
  if (argv.includes("--familles-natives")) {
    const natives = famillesNativesActives(tc, NATIVE_FACTORIES, log);
    avertirFamillesIgnorees(tc, natives, log);
    print(natives.join(","));
    return 0;
  }
  if (argv.includes("--stdio") || tc.transport === "stdio") return serveStdio(tc, { journal: log });
  applyEnvironment(tc);
  reloadConfig();
  for (const w of tc.warnings) log.warn(w);
  if (!isBindAllowed(tc.host, Boolean(tc.token))) {
    log.error(`REFUSED: bind ${tc.host}:${tc.port} outside loopback without a service token.`);
    return 2;
  }
  await ouvrirBaseHote(journal);
  // Security log: lines signed "toolhost" (not "main"), start and end of the writing of the process.
  try {
    configureAudit({
      service: "toolhost",
      auditDir: defaultAuditDir(process.env),
      hmacKeyPath: defaultAuditKeyPath(process.env),
      cleRequise: auditKeyRequired(process.env),
    });
  } catch (e) {
    log.warn({ err: e }, "[audit] configuration failed: audit runs without HMAC signature");
  }
  startAudit();
  const cycle = new CycleDeVie(journal("cycle"));
  const composition = compose(tc, { journal: log, cycle });
  cycle.alArret("MCP service", () => composition.close());
  cycle.alArret("the host's database", fermerBaseHote);
  cycle.alArret("security log", stopAudit);
  const app = await creerAppToolhost({
    tc,
    familles: composition.families,
    journal: log,
    arretEnCours: () => cycle.arretEnCours,
  });
  await cycle.demarrer();
  await app.listen({ host: tc.host, port: tc.port });
  const served = composition.native?.transports() ?? [];
  const mcp =
    served.map((t) => (t === "http" ? "/mcp[/<famille>]" : "/sse[/<famille>]")).join(" + ") || "no family";
  log.info(
    `tool host: http://${tc.host}:${tc.port}  (MCP ${mcp}, families ${tc.families.join(", ")}${composition.native ? ` of which native ${composition.native.familles.map((f) => f.famille).join(", ")}` : ""}, ` +
      `auth=${tc.token ? "bearer" : "none (loopback)"})`,
  );
  let firstSignal: NodeJS.Signals | null = null;
  const exitCode = (succeeded: boolean): number =>
    firstSignal === "SIGHUP" ? RESTART_CODE : succeeded ? 0 : 1;
  const shutdown = (signal: NodeJS.Signals): void => {
    // Pending burst summaries are written at the signal: a forced stop does not lose them.
    viderRafalesAudit();
    if (firstSignal !== null) {
      log.warn(`${signal} received during shutdown: exiting now`);
      process.exit(exitCode(false));
    }
    firstSignal = signal;
    log.info(`${signal} received: graceful shutdown (up to ${DELAI_ARRET_MS / 1000} s)`);
    cycle.annoncerArret();
    const idleSweep = setInterval(() => app.server.closeIdleConnections(), 500);
    const forceTimer = setTimeout(() => {
      log.warn("shutdown timeout exceeded: connections closed by force");
      app.server.closeAllConnections();
      setTimeout(() => {
        viderRafalesAudit();
        process.exit(exitCode(false));
      }, FORCE_GRACE_MS).unref();
    }, DELAI_ARRET_MS);
    void app
      .close()
      .then(() => cycle.executerArrets())
      .then(() => {
        clearInterval(idleSweep);
        clearTimeout(forceTimer);
        log.info("shutdown complete");
        process.exit(exitCode(true));
      })
      .catch((e: unknown) => {
        log.error({ err: e }, "shutdown failed");
        process.exit(exitCode(false));
      });
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  process.on("SIGHUP", shutdown);
  return null;
}

main(process.argv.slice(2))
  .then((code) => {
    if (code !== null) process.exit(code);
  })
  .catch((e: unknown) => {
    journal("startup").fatal({ err: e }, "startup failed");
    process.exit(1);
  });
