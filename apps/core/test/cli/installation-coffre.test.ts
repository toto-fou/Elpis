// SPDX-License-Identifier: MIT
/** apps/core/test/cli/installation-coffre.test.ts — `exploitation.mjs connecteur save` (assistant `./elpis configure`) : connecteur partagé créé puis mis à jour, clé rangée dans le coffre comme secret d'instance (jamais en clair en base), coffre illisible refusé avec sa cause et sans rien écrire, sauf pour une mise à jour sans clé ; refusé sous root. */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { overrideConfig } from "@elpis/config";
import { ouvrirBase } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { commandeConnecteur } from "../../src/cli/installation";
import { getSharedSecret } from "../../src/llm/connecteurs";
import { listerSecrets } from "../../src/secrets/stockage";

let dossier = "";
let restaurer: () => void = () => undefined;
const envAvant = { ...process.env };

/** Une commande : code de sortie et réponse JSON de la dernière ligne. */
async function connecteur(
  requete: Record<string, unknown>,
): Promise<{ code: number; r: Record<string, unknown> }> {
  let texte = "";
  const code = await commandeConnecteur(JSON.stringify(requete), {
    sortie: (t) => (texte += t),
    erreur: () => undefined,
  });
  return { code, r: JSON.parse(texte.trim().split("\n").at(-1) ?? "{}") as Record<string, unknown> };
}

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-installation-coffre-"));
  mkdirSync(join(dossier, "user_db"));
  restaurer = overrideConfig({
    DB_BACKEND: "sqlite",
    DB_PATH: join(dossier, "user_db", "app.db"),
    CONFIG_JSON_PATH: join(dossier, "config.json"),
    DATA_DIR: dossier,
  });
  process.env["APP_ENCRYPTION_KEY"] = "cle-maitre-de-l-assistant";
  process.env["ELPIS_VAULT_KEY_PATH"] = join(dossier, "absente", "vault.key");
});

afterEach(() => {
  restaurer();
  for (const k of ["APP_ENCRYPTION_KEY", "ELPIS_VAULT_KEY", "ELPIS_VAULT_KEY_PATH"]) {
    if (envAvant[k] === undefined) delete process.env[k];
    else process.env[k] = envAvant[k];
  }
  rmSync(dossier, { recursive: true, force: true });
});

describe("assistant : connecteur cloud partagé", () => {
  it("coffre illisible : refus avec sa cause, rien d'écrit ; puis clé rangée comme secret d'instance, mise à jour par rotation ; sans clé, coffre non requis", async () => {
    const refus = await connecteur({ action: "save", provider: "openai", api_key: "sk-assistant" });
    expect(refus.code).toBe(1);
    expect(String(refus.r["error"])).toMatch(/^vault unavailable: .*(missing|absent)/u);

    const cle = randomBytes(32).toString("base64");
    const avecCle = (): void => {
      delete process.env["ELPIS_VAULT_KEY_PATH"];
      process.env["ELPIS_VAULT_KEY"] = cle;
    };
    avecCle();
    const cree = await connecteur({
      action: "save",
      provider: "openai",
      api_key: "sk-assistant",
      default_model: "m",
    });
    expect(cree).toEqual({ code: 0, r: { ok: true, created: true } });
    expect(process.env["ELPIS_VAULT_KEY"]).toBeUndefined();
    avecCle();
    expect(await connecteur({ action: "save", provider: "openai", api_key: "sk-nouvelle" })).toEqual({
      code: 0,
      r: { ok: true, created: false },
    });
    const base = ouvrirBase({ backend: "sqlite", path: join(dossier, "user_db", "app.db") });
    try {
      const secrets = await listerSecrets(base, null);
      expect(secrets).toHaveLength(1);
      expect(secrets[0]).toMatchObject({ kind: "llm", owner: "instance", name: "llm-openai-1", version: 2 });
      const connecteurs = JSON.stringify(await base.all("SELECT * FROM llm_connectors"));
      expect(connecteurs).not.toContain("sk-assistant");
      expect(connecteurs).not.toContain("sk-nouvelle");
      expect((await getSharedSecret(base, 1))?.["api_key"]).toBe("sk-nouvelle");
    } finally {
      await base.fermer();
    }

    process.env["ELPIS_VAULT_KEY_PATH"] = join(dossier, "absente", "vault.key");
    expect(await connecteur({ action: "save", provider: "openai", default_model: "m2" })).toEqual({
      code: 0,
      r: { ok: true, created: false },
    });
    const apres = ouvrirBase({ backend: "sqlite", path: join(dossier, "user_db", "app.db") });
    try {
      expect(await apres.get("SELECT default_model, secret_id FROM llm_connectors WHERE id = 1")).toEqual({
        default_model: "m2",
        secret_id: 1,
      });
      expect(await apres.get("SELECT version FROM vault_secrets WHERE id = 1")).toEqual({ version: 2 });
    } finally {
      await apres.fermer();
    }
  });

  it("sous root : clé refusée avant d'ouvrir la base, sans clé de repli ni base créées", async () => {
    const root = vi.spyOn(process, "geteuid").mockReturnValue(0);
    try {
      delete process.env["ELPIS_VAULT_KEY_PATH"];
      const r = await connecteur({ action: "save", provider: "openai", api_key: "sk-root" });
      expect(r.code).toBe(1);
      expect(String(r.r["error"])).toMatch(/^refused as root .*without sudo/u);
      expect(existsSync(join(dossier, "user_db", "app.db"))).toBe(false);
      expect(existsSync(join(dossier, "user_db", ".vault.key"))).toBe(false);
    } finally {
      root.mockRestore();
    }
  });
});
