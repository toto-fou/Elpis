// SPDX-License-Identifier: MIT
/** apps/core/src/main.ts — entry point of a core process (`APP_MODE`, listens on `BIND`, 300 s graceful stop). */
import { config, corsOrigins } from "@elpis/config";
import { stopAudit, startAudit, viderRafalesAudit } from "@elpis/security";

import { creerApp } from "./app";
import { base, demarrerBase } from "./base";
import { composeCore, processService } from "./composition";
import { codeDeSortie, CycleDeVie, DELAI_ARRET_MS } from "./cycle";
import { adresseEcoute, hoteParDefaut } from "./ecoute";
import { sharedLogPath } from "./events";
import { journal } from "./journal";
import { resoudreModeApp } from "./mode";
import { configureProcessLog, processWriter } from "./observability/access-log";
import { drainReplies } from "./ops/drain";
import { configurerSecuriteDuCore } from "./securite";

const FORCED_EXIT_GRACE_MS = 5_000;

async function main(): Promise<void> {
  const log = journal("startup");
  const mode = resoudreModeApp(process.env["APP_MODE"], log);
  configureProcessLog(processService(mode), sharedLogPath());
  const cycle = new CycleDeVie(journal("cycle"));
  configurerSecuriteDuCore();
  await demarrerBase(mode);
  const composition = await composeCore(mode, base(), log, undefined, { cycle });
  // Security log: start and end of this process's writing (a writer without an end stopped abruptly).
  startAudit();
  cycle.alArret("security log", stopAudit);
  cycle.alArret("database", () => base().fermer());
  cycle.alArret("shared log", () => processWriter()?.close());
  const app = await creerApp({
    mode,
    arretEnCours: () => cycle.arretEnCours,
    corsOrigines: corsOrigins(),
    ...composition,
  });
  await cycle.demarrer();
  const { hote: host, port } = adresseEcoute(
    process.env["BIND"],
    mode,
    hoteParDefaut(config.CONFIG_JSON_PATH, log),
  );
  await app.listen({ host, port });
  log.info(`process ${mode} listening on ${host}:${port} (${app.elpis.routes.length} routes)`);

  let stopRequested = false;
  let restart = false;
  /** SIGHUP too: the process stops cleanly (exit 75) and systemd or relance.sh restarts it. */
  const stop = (signal: NodeJS.Signals): void => {
    // Pending burst summaries are written as soon as the signal arrives: a forced stop does not lose them.
    viderRafalesAudit();
    if (stopRequested) {
      log.warn(`${signal} received during shutdown: exiting now`);
      process.exit(codeDeSortie(restart && signal === "SIGHUP", false));
    }
    stopRequested = true;
    restart = signal === "SIGHUP";
    log.info(`${signal} received: graceful shutdown (up to ${DELAI_ARRET_MS / 1000} s)`);
    const force = setTimeout(() => {
      log.warn("shutdown timeout exceeded: connections closed by force");
      app.server.closeAllConnections();
      setTimeout(() => {
        viderRafalesAudit();
        process.exit(codeDeSortie(restart, false));
      }, FORCED_EXIT_GRACE_MS).unref();
    }, DELAI_ARRET_MS);
    void drainReplies(log, (event) => composition.events.systemEvents.announce(event))
      .then(() => {
        cycle.annoncerArret();
        setInterval(() => app.server.closeIdleConnections(), 1_000).unref();
        return app.close();
      })
      .then(() => cycle.executerArrets())
      .then(() => {
        clearTimeout(force);
        log.info("shutdown complete");
        process.exit(codeDeSortie(restart, true));
      })
      .catch((e: unknown) => {
        log.error({ err: e }, "shutdown failed");
        process.exit(codeDeSortie(restart, false));
      });
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.on("SIGHUP", stop);
  // Asked from the console during a stop: already on its way, a second signal would cut the replies being waited for.
  cycle.brancherRedemarrage(() => void (stopRequested || process.kill(process.pid, "SIGHUP")));
}

main().catch((e: unknown) => {
  journal("startup").fatal({ err: e }, "startup failed");
  process.exit(1);
});
