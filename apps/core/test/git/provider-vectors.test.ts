// SPDX-License-Identifier: MIT
/** apps/core/test/git/provider-vectors.test.ts — API addresses, provider calls, PR opening and compare URL replayed on frozen vectors. */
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

function errorType(e: unknown): string {
  return e instanceof Error ? e.name : String(e);
}

describe("providers (vectors)", () => {
  it("registry, API addresses and private Gitea hosts", () => {
    expect(PROVIDER_TYPES).toEqual(V.types);
    for (const [h, expected] of V.prives) expect(isLocalServer(h), h).toBe(expected);
    for (const [t, h, o, type, base] of V.bases) {
      expect(getProvider(t).providerType, `${t} ${h}`).toBe(type);
      expect(apiBaseOf(t, h, o), `${t} ${h} ${o}`).toBe(base);
    }
  });

  it("connection test and repos: same calls, same results, same exceptions", async () => {
    for (const [t, i, token, login, method, expected] of V.appels) {
      const calls: unknown[] = [];
      const http = (url: string, options: { headers: Record<string, string> }): Promise<Dict> => {
        calls.push([url, options]);
        return Promise.resolve(V.reponses[i] ?? {});
      };
      const f = getProvider(t);
      const call = () =>
        method === "test_connection"
          ? f.testConnection(http, { apiBase: "https://api.x/v1", token: token, username: login }, "")
          : f.listRepos(http, { apiBase: "https://api.x/v1", token: token, username: login }, "");
      const caseName = `${t} ${method} réponse ${i} ${login}`;
      if (expected.erreur !== undefined) {
        const error = await call().then(
          () => "aucune",
          (e: unknown) => errorType(e),
        );
        expect(error, caseName).toBe(expected.erreur);
      } else expect(await call(), caseName).toEqual(expected.sortie);
      expect(calls, caseName).toEqual(expected.appels);
    }
  });
});

describe("PR opening (vectors)", () => {
  it("`create_pr`: same calls (URL, method, body, headers), same results, same exceptions", async () => {
    for (const [t, i, j, token, login, expected] of V.prs) {
      const replies = V.pr_reponses[i] ?? [];
      const calls: unknown[] = [];
      const http = (url: string, options: CallOptions): Promise<Dict> => {
        calls.push([url, options]);
        return Promise.resolve(replies[Math.min(calls.length, replies.length) - 1] ?? {});
      };
      const request = { apiBase: "https://api.x/v1", token: token, username: login, ...V.pr_demandes[j]! };
      const caseName = `${t} réponses ${i} demande ${j} ${login}`;
      const outcome = await getProvider(t)
        .createPr(http, request)
        .then(
          (output) => ({ sortie: output }),
          (e: unknown) => ({ erreur: errorType(e), message: e instanceof Error ? e.message : String(e) }),
        );
      const { appels: _a, ...rest } = expected;
      expect(outcome, caseName).toEqual(rest);
      expect(calls, caseName).toEqual(expected.appels);
    }
  });

  it("PR page: the connector's type wins, otherwise the forge the host says", () => {
    const c = { owner: "o", repo: "g/r", head: "agent/x", base: "main" };
    for (const [host, t, expected] of V.comparaisons)
      expect(
        getProvider(t || forgeOfHost(host)).compareUrl({ ...c, web: `https://${host}` }),
        `${host} ${t}`,
      ).toBe(expected);
  });
});
