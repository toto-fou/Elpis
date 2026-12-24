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
import { FABRIQUES_NATIVES } from "./mcp/registre";
import { verifierNatifs } from "./natif";
import { servirStdio } from "./stdio";

const FORCE_GRACE_MS = 2_000;
/** Exit after a SIGHUP: asks the launcher for a restart (relance.sh, SuccessExitStatus=75), like the core. */
const RESTART_CODE = 75;

/** Exit code of a command, a refusal or the stdio session; `null`: service started, stopped by a signal. */
async function main(argv: readonly string[]): Promise<number | null> {
  const print = (l: string): boolean => process.stdout.write(`${l}\n`);
  if (argv.includes("--natif")) return verifierNatifs(print);
  if (argv.includes("--familles-relayees")) {
    print("");
    return 0;
  }
  if (argv.includes("--elpis-tools")) {
    process.stderr.write(
      "elpis-tools est retiré : rien à servir (sudo ./elpis service install retire son unité).\n",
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
    const natives = famillesNativesActives(tc, FABRIQUES_NATIVES, log);
    avertirFamillesIgnorees(tc, natives, log);
    print(natives.join(","));
    return 0;
  }
  if (argv.includes("--stdio") || tc.transport === "stdio") return servirStdio(tc, { journal: log });
  applyEnvironment(tc);
  reloadConfig();
  for (const w of tc.warnings) log.warn(w);
  if (!isBindAllowed(tc.host, Boolean(tc.token))) {
    log.error(`REFUS : bind ${tc.host}:${tc.port} hors loopback sans jeton de service.`);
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
    log.warn({ err: e }, "[audit] configuration impossible : audit sans signature HMAC");
  }
  startAudit();
  const cycle = new CycleDeVie(journal("cycle"));
  const composition = compose(tc, { journal: log, cycle });
  cycle.alArret("service MCP", () => composition.close());
  cycle.alArret("base de l'hôte", fermerBaseHote);
  cycle.alArret("journal de sécurité", stopAudit);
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
    served.map((t) => (t === "http" ? "/mcp[/<famille>]" : "/sse[/<famille>]")).join(" + ") ||
    "aucune famille";
  log.info(
    `hôte d'outils : http://${tc.host}:${tc.port}  (MCP ${mcp}, familles ${tc.families.join(", ")}` +
      `${composition.native ? ` dont natives ${composition.native.familles.map((f) => f.famille).join(", ")}` : ""}, ` +
      `auth=${tc.token ? "bearer" : "aucune (loopback)"})`,
  );
  let firstSignal: NodeJS.Signals | null = null;
  const exitCode = (succeeded: boolean): number =>
    firstSignal === "SIGHUP" ? RESTART_CODE : succeeded ? 0 : 1;
  const shutdown = (signal: NodeJS.Signals): void => {
    // Pending burst summaries are written at the signal: a forced stop does not lose them.
    viderRafalesAudit();
    if (firstSignal !== null) {
      log.warn(`${signal} reçu pendant l'arrêt : sortie immédiate`);
      process.exit(exitCode(false));
    }
    firstSignal = signal;
    log.info(`${signal} reçu : arrêt gracieux (jusqu'à ${DELAI_ARRET_MS / 1000} s)`);
    cycle.annoncerArret();
    const idleSweep = setInterval(() => app.server.closeIdleConnections(), 500);
    const forceTimer = setTimeout(() => {
      log.warn("délai d'arrêt dépassé : connexions fermées de force");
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
        log.info("arrêt terminé");
        process.exit(exitCode(true));
      })
      .catch((e: unknown) => {
        log.error({ err: e }, "arrêt en échec");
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
    journal("startup").fatal({ err: e }, "démarrage impossible");
    process.exit(1);
  });
