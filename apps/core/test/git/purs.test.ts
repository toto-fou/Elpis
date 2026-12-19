// SPDX-License-Identifier: MIT
/** apps/core/test/git/purs.test.ts — adresses d'API, appels des fournisseurs, ouverture de PR et URL de comparaison rejoués sur des vecteurs figés. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { forgeOfHost, isLocalServer } from "@elpis/common/repo-url";

import { apiBaseOf, getProvider, PROVIDER_TYPES } from "../../src/git/providers";
import type { PrRequest, CallOptions } from "../../src/git/providers";
import type { Dict } from "@elpis/common";

const V = JSON.parse(readFileSync(new URL("../vecteurs/git.json", import.meta.url), "utf-8")) as {
  types: string[];
  prives: [string, boolean][];
  bases: [string, string, string, string, string][];
  reponses: Dict[];
  appels: [
    string,
    number,
    string,
    string,
    string,
    { sortie?: unknown; erreur?: string; appels: unknown[] },
  ][];
  pr_reponses: Dict[][];
  pr_demandes: Omit<PrRequest, "apiBase" | "token" | "username">[];
  prs: [
    string,
    number,
    number,
    string,
    string,
    { sortie?: unknown; erreur?: string; message?: string; appels: unknown[] },
  ][];
  comparaisons: [string, string, string][];
};

function typeErreur(e: unknown): string {
  return e instanceof Error ? e.name : String(e);
}

describe("fournisseurs (vecteurs)", () => {
  it("registre, adresses d'API et hôtes privés de Gitea", () => {
    expect(PROVIDER_TYPES).toEqual(V.types);
    for (const [h, attendu] of V.prives) expect(isLocalServer(h), h).toBe(attendu);
    for (const [t, h, o, type, base] of V.bases) {
      expect(getProvider(t).providerType, `${t} ${h}`).toBe(type);
      expect(apiBaseOf(t, h, o), `${t} ${h} ${o}`).toBe(base);
    }
  });

  it("test de connexion et dépôts : mêmes appels, mêmes résultats, mêmes exceptions", async () => {
    for (const [t, i, jeton, login, methode, attendu] of V.appels) {
      const appels: unknown[] = [];
      const http = (url: string, options: { headers: Record<string, string> }): Promise<Dict> => {
        appels.push([url, options]);
        return Promise.resolve(V.reponses[i] ?? {});
      };
      const f = getProvider(t);
      const appel = () =>
        methode === "test_connection"
          ? f.testConnection(http, { apiBase: "https://api.x/v1", token: jeton, username: login }, "")
          : f.listRepos(http, { apiBase: "https://api.x/v1", token: jeton, username: login }, "");
      const cas = `${t} ${methode} réponse ${i} ${login}`;
      if (attendu.erreur !== undefined) {
        const erreur = await appel().then(
          () => "aucune",
          (e: unknown) => typeErreur(e),
        );
        expect(erreur, cas).toBe(attendu.erreur);
      } else expect(await appel(), cas).toEqual(attendu.sortie);
      expect(appels, cas).toEqual(attendu.appels);
    }
  });
});

describe("ouverture de PR (vecteurs)", () => {
  it("`create_pr` : mêmes appels (URL, méthode, corps, en-têtes), mêmes résultats, mêmes exceptions", async () => {
    for (const [t, i, j, jeton, login, attendu] of V.prs) {
      const reponses = V.pr_reponses[i] ?? [];
      const appels: unknown[] = [];
      const http = (url: string, options: CallOptions): Promise<Dict> => {
        appels.push([url, options]);
        return Promise.resolve(reponses[Math.min(appels.length, reponses.length) - 1] ?? {});
      };
      const demande = { apiBase: "https://api.x/v1", token: jeton, username: login, ...V.pr_demandes[j]! };
      const cas = `${t} réponses ${i} demande ${j} ${login}`;
      const issue = await getProvider(t)
        .createPr(http, demande)
        .then(
          (sortie) => ({ sortie }),
          (e: unknown) => ({ erreur: typeErreur(e), message: e instanceof Error ? e.message : String(e) }),
        );
      const { appels: _a, ...reste } = attendu;
      expect(issue, cas).toEqual(reste);
      expect(appels, cas).toEqual(attendu.appels);
    }
  });

  it("page de la PR : le type du connecteur prime, sinon la forge que dit l'hôte", () => {
    const c = { owner: "o", repo: "g/r", head: "agent/x", base: "main" };
    for (const [host, t, attendu] of V.comparaisons)
      expect(
        getProvider(t || forgeOfHost(host)).compareUrl({ ...c, web: `https://${host}` }),
        `${host} ${t}`,
      ).toBe(attendu);
  });
});
