// SPDX-License-Identifier: MIT
/** apps/core/test/caracterisation/demarrage-dist.test.ts — démarre les bundles construits (core main et admin, toolhost) sur des ports libres et des dossiers temporaires, attend /health 200 ; ignoré sans ELPIS_SMOKE_DIST=1. */
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

const RACINE = path.resolve(import.meta.dirname, "..", "..", "..", "..");
const actif = process.env["ELPIS_SMOKE_DIST"] === "1";
const enfants: ChildProcess[] = [];
const temporaires: string[] = [];

/** Port libre demandé au système ; jamais un port fixe (8001, 8002 et 8765 servent l'instance d'essai). */
async function portLibre(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

/** Environnement réduit : rien de l'instance courante, tout sous un dossier temporaire propre à ce démarrage. */
function environnement(nom: string, extra: Record<string, string>): NodeJS.ProcessEnv {
  const dossier = mkdtempSync(path.join(tmpdir(), `elpis-smoke-${nom}-`));
  temporaires.push(dossier);
  for (const d of ["home", "sandboxes", "db", "audit"]) mkdirSync(path.join(dossier, d));
  writeFileSync(path.join(dossier, "config.json"), "{}");
  return {
    PATH: process.env["PATH"] ?? "",
    HOME: path.join(dossier, "home"),
    TMPDIR: dossier,
    ELPIS_RACINE: dossier,
    APP_CONFIG_PATH: path.join(dossier, "config.json"),
    APP_DB_PATH: path.join(dossier, "db", "app.db"),
    APP_SANDBOX_DIR: path.join(dossier, "sandboxes"),
    ELPIS_AUDIT_DIR: path.join(dossier, "audit"),
    ELPIS_AUDIT_KEY_PATH: path.join(dossier, "audit", "key"),
    TOOLHOST_CONFIG: path.join(dossier, "config.json"),
    ...extra,
  };
}

async function attendre200(url: string, enfant: ChildProcess, delaiMs = 60_000): Promise<number> {
  const fin = Date.now() + delaiMs;
  for (;;) {
    if (enfant.exitCode !== null) throw new Error(`processus arrêté (code ${enfant.exitCode}) avant ${url}`);
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (r.status === 200) return r.status;
    } catch {
      /* pas encore à l'écoute */
    }
    if (Date.now() > fin) throw new Error(`${url} : pas de 200 en ${delaiMs} ms`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

function lancer(bundle: string, env: NodeJS.ProcessEnv): ChildProcess {
  const e = spawn(process.execPath, [path.join(RACINE, bundle)], { env, stdio: "ignore" });
  enfants.push(e);
  return e;
}

afterAll(async () => {
  for (const e of enfants) e.kill("SIGTERM");
  await Promise.all(
    enfants.map((e) => new Promise((r) => (e.exitCode !== null ? r(null) : e.once("exit", () => r(null))))),
  );
  for (const d of temporaires) rmSync(d, { recursive: true, force: true });
});

describe.skipIf(!actif)("démarrage des bundles construits (dist)", () => {
  it.each(["main", "admin"] as const)(
    "core %s répond 200 sur /api/health",
    async (mode) => {
      const port = await portLibre();
      const env = environnement(`core-${mode}`, { APP_MODE: mode, BIND: `127.0.0.1:${port}` });
      const enfant = lancer("apps/core/dist/main.mjs", env);
      expect(await attendre200(`http://127.0.0.1:${port}/api/health`, enfant)).toBe(200);
    },
    90_000,
  );

  it("toolhost répond 200 sur /health", async () => {
    const port = await portLibre();
    const env = environnement("toolhost", {
      LOCAL_MCP_HOST: "127.0.0.1",
      LOCAL_MCP_PORT: String(port),
      LOCAL_MCP_TRANSPORT: "http",
    });
    const enfant = lancer("apps/toolhost/dist/main.mjs", env);
    expect(await attendre200(`http://127.0.0.1:${port}/health`, enfant)).toBe(200);
  }, 90_000);
});
