// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/routes-jetons.ts — Paramètres › Connexions : jetons personnels du compte connecté (accounts/routes_tokens.py). */
import { creerJeton, ErreurJeton, listerJetons, politique, regenererJeton, revoquerJeton } from "@elpis/auth";
import { bestEffort, estDict, HttpError, warnThrottled, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { schemaCorpsCreationJeton } from "@elpis/contracts";
import { serviceUpstream } from "@elpis/mcp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";

import { urlDeBase } from "./aides";
import { auditerRequete } from "../audit-log/auditer";
import { t } from "../language";
import type { Famille } from "../routes";
import { requestAccountId } from "./routes";
import type { AccountsDeps } from "./routes";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import type { CoreModule } from "../core-module";
import { accountsDeps } from "./routes";

/** Famille d'outils → catégorie portée par ses outils (`mcp/families.py`, FAMILY_CATEGORY). */
const CATEGORIE_DE_FAMILLE: Readonly<Record<string, string>> = {
  fs: "fs",
  shell: "shell",
  git: "git",
  chart: "chart",
  office: "office",
  memory: "memory",
  skill: "skill",
  skill_run: "skill",
  todo: "task",
  browser: "browser",
  desktop: "desktop",
};

const SCHEMA_TTL_S = 60;
const SCHEMA_DELAI_MS = 15_000;
const SCHEMA_FIN_MS = 2_000;
const CLES_OUTIL = ["name", "title", "description", "inputSchema", "outputSchema", "annotations"];
const schemas = new Map<string, [number, Dict[]]>();

/** `list_family_tools` : `tools/list` de `/mcp/<famille>` avec le jeton de service, session close par DELETE comme `async with Client`, 15 s, cache 60 s. */
async function outilsDeFamille(family: string): Promise<Dict[]> {
  const deja = schemas.get(family);
  if (deja && deja[0] > performance.now() / 1000) return deja[1];
  const [base, jeton] = serviceUpstream();
  if (!base || !jeton) throw new HttpError(503, "Shared tool service not configured.");
  const transport = new StreamableHTTPClientTransport(new URL(`${trimEndChars(base, "/")}/${family}`), {
    requestInit: { headers: { Authorization: `Bearer ${jeton}` } },
  });
  const client = new Client({ name: "elpis-tokens-schema", version: "1.0.0" });
  let minuterie: NodeJS.Timeout | undefined;
  let outils: unknown[];
  try {
    const delai = new Promise<never>((_, echec) => {
      minuterie = setTimeout(() => echec(new Error("timed out")), SCHEMA_DELAI_MS);
    });
    outils = await Promise.race([
      (async () => {
        await client.connect(transport);
        return (await client.request({ method: "tools/list", params: {} }, ListToolsResultSchema))
          .tools as unknown[];
      })(),
      delai,
    ]);
  } catch (e) {
    warnThrottled("[accounts] tool service schema fetch failed", e);
    throw new HttpError(502, "Tool service unreachable.");
  } finally {
    clearTimeout(minuterie);
    let borne: NodeJS.Timeout | undefined;
    await Promise.race([
      bestEffort("[accounts] tool service session end", () => transport.terminateSession()),
      new Promise<void>((fin) => {
        borne = setTimeout(fin, SCHEMA_FIN_MS);
      }),
    ]);
    clearTimeout(borne);
    await bestEffort("[accounts] tool service client close", () => client.close());
  }
  const items = outils
    .map((t) =>
      estDict(t) ? Object.fromEntries(CLES_OUTIL.filter((k) => t[k] != null).map((k) => [k, t[k]])) : {},
    )
    .filter((t) => typeof t["name"] === "string" && t["name"] !== "");
  schemas.set(family, [performance.now() / 1000 + SCHEMA_TTL_S, items]);
  return items;
}

const TOKEN_PATH = { path: { token_id: intParam() } } as const;

export function creerFamilleJetons(dep: AccountsDeps): Famille {
  const base = dep.auth.base;
  return {
    nom: "jetons",
    routes: [
      {
        methode: "GET",
        chemin: "/api/tokens",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const tokens = await listerJetons(base, uid);
          const pol = politique(dep.auth.config());
          const url = urlDeBase(req);
          let libelles: Readonly<Record<string, string>> = {};
          try {
            libelles = dep.libellesCategories?.() ?? {};
          } catch {
            libelles = {};
          }
          return {
            tokens,
            policy: {
              ...pol,
              families: pol.tools_families.map((f) => ({
                name: f,
                label: libelles[CATEGORIE_DE_FAMILLE[f] ?? f] || f,
              })),
            },
            bridge_url: `${url}/api/mcp-bridge`,
            tools_url: `${url}/api/tools`,
          };
        },
      },
      {
        methode: "POST",
        chemin: "/api/tokens",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const corps = parseBody(req, schemaCorpsCreationJeton);
          const type = corps.kind ?? "tools";
          const jours = corps.days;
          try {
            const [token, item] = await creerJeton(
              dep.auth,
              uid,
              type,
              corps.name?.trim() || t("server:tool_token.default_name"),
              corps.families ?? [],
              jours === "" || jours === null ? undefined : jours,
            );
            auditerRequete(req, "token.create", {
              token_id: item.id,
              name: item.name,
              type: item.kind,
              expires_at: item.expires_at,
            });
            return { token, item };
          } catch (e) {
            if (e instanceof ErreurJeton) throw new HttpError(422, e.message);
            throw e;
          }
        },
      },
      {
        methode: "POST",
        chemin: "/api/tokens/:token_id/regenerate",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const { token_id } = parseParams(req, TOKEN_PATH).path;
          let sortie: Awaited<ReturnType<typeof regenererJeton>>;
          try {
            sortie = await regenererJeton(dep.auth, uid, token_id);
          } catch (e) {
            if (e instanceof ErreurJeton) throw new HttpError(422, e.message);
            throw e;
          }
          if (!sortie) throw new HttpError(404, "Token not found.");
          auditerRequete(req, "token.regenerate", { token_id, new_token_id: sortie[1].id });
          return { token: sortie[0], item: sortie[1] };
        },
      },
      {
        methode: "GET",
        chemin: "/api/tokens/schema/:family",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          requestAccountId(req);
          const { family } = parseParams(req, { path: { family: textParam() } }).path;
          if (!politique(dep.auth.config()).tools_families.includes(family))
            throw new HttpError(404, "Unknown tool family.");
          return { family, tools: await outilsDeFamille(family) };
        },
      },
      {
        methode: "DELETE",
        chemin: "/api/tokens/:token_id",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const { token_id } = parseParams(req, TOKEN_PATH).path;
          if (!(await revoquerJeton(base, uid, token_id))) throw new HttpError(404, "Token not found.");
          auditerRequete(req, "token.delete", { token_id });
          return { ok: true };
        },
      },
    ],
  };
}

export const module: CoreModule = { name: "tokens", routes: (ctx) => creerFamilleJetons(accountsDeps(ctx)) };
