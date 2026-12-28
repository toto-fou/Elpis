// SPDX-License-Identifier: MIT
/** apps/toolhost/test/aides.ts — hôte de test : configuration en mémoire, journal muet, enveloppes signées. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Journal } from "@elpis/http";
import { FAMILY_NAMES } from "@elpis/mcp";
import { creerIdentite, IDENTITY_HEADER, sign } from "@elpis/security";
import type { FastifyInstance } from "fastify";

import { creerAppToolhost } from "../src/app";
import { compose } from "../src/composition";
import type { Composition, CompositionOptions } from "../src/composition";
import type { ToolhostConfig } from "../src/config";

export const lignesJournal: string[] = [];
export const journalMuet = new Journal({ niveau: "trace", sortie: (l) => lignesJournal.push(l) });
export const SVC = "svc-jeton-de-service-de-test";

/** Configuration of a host with every family, nothing else set. */
export function defaultConfig(): ToolhostConfig {
  return {
    host: "127.0.0.1",
    port: 8765,
    transport: "streamable-http",
    transports: ["http", "sse"],
    token: "",
    token_file: "",
    families: [...FAMILY_NAMES],
    familles_natives: [],
    sandbox_dir: "",
    db_path: "",
    app_url: "",
    pw_dir: "",
    desktop_dir: "",
    identity_max_skew_s: 60,
    source: "defaults",
    path: null,
    warnings: [],
  };
}

export function configTest(partiel: Partial<ToolhostConfig> = {}): ToolhostConfig {
  return { ...defaultConfig(), token: SVC, families: ["fs", "git"], ...partiel };
}

export function enveloppe(uid = 7, username = "hugo", cle = SVC, now?: number): string {
  return sign(creerIdentite({ user_id: uid, username }), cle, now === undefined ? {} : { now });
}

export function entetes(uid = 7, username = "hugo"): Record<string, string> {
  return { authorization: `Bearer ${SVC}`, [IDENTITY_HEADER]: enveloppe(uid, username) };
}

export interface HoteTest {
  app: FastifyInstance;
  composition: Composition;
  fermer(): Promise<void>;
}

export async function hoteTest(
  tc: ToolhostConfig = configTest(),
  options: Partial<CompositionOptions> = {},
): Promise<HoteTest> {
  const composition = compose(tc, { journal: journalMuet, ...options });
  const app = await creerAppToolhost({ tc, familles: composition.families, journal: journalMuet });
  return {
    app,
    composition,
    async fermer() {
      await composition.close();
      app.server.closeAllConnections();
      await app.close();
    },
  };
}

/** Dossier temporaire supprimé par la fonction rendue. */
export function dossierTemporaire(prefixe: string): [string, () => void] {
  const d = mkdtempSync(path.join(tmpdir(), prefixe));
  return [d, () => rmSync(d, { recursive: true, force: true })];
}
