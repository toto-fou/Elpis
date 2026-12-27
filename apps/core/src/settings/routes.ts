// SPDX-License-Identifier: MIT
/** apps/core/src/settings/routes.ts — `/api/settings`: the settings document of the account, read and written, and the subagent templates its window offers. */
import { ipDuClient } from "@elpis/auth";
import { schemaCorpsReglages } from "@elpis/contracts";
import { parseBody } from "@elpis/http";

import { accountsDeps, requestAccountId } from "../accounts/routes";
import type { AccountsDeps } from "../accounts/routes";
import type { CoreModule } from "../core-module";
import type { Famille } from "../routes";
import { reglagesAgents } from "../tools/builtin/task/reglages";
import { agentTemplates } from "../tools/builtin/task/roster";
import { writeAccountSettings, readAccountSettings } from "./document";

const NO_CACHE = { "cache-control": "no-cache" };
const MAX_SETTINGS_BODY = 2 * 1024 * 1024;

export function createSettingsFamily(deps: AccountsDeps): Famille {
  const base = deps.auth.base;
  return {
    nom: "settings",
    routes: [
      {
        methode: "GET",
        chemin: "/api/settings/agent-templates",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          requestAccountId(req);
          const r = reglagesAgents();
          return {
            templates: await agentTemplates(r),
            read_only_policy: r.read_only,
            thinking_policy: r.thinking,
            user_browser_session_allowed: r.user_browser_session_allowed,
          };
        },
      },
      {
        methode: "GET",
        chemin: "/api/settings",
        processus: ["main", "admin"],
        acces: "session",
        traiter: async (req, rep) => {
          const settings = await readAccountSettings(base, requestAccountId(req), deps.journal, deps.mode);
          void rep.headers(NO_CACHE);
          return settings;
        },
      },
      {
        methode: "PUT",
        chemin: "/api/settings",
        processus: ["main", "admin"],
        acces: "session",
        corps: { limite: MAX_SETTINGS_BODY },
        traiter: async (req) => {
          await writeAccountSettings(
            base,
            requestAccountId(req),
            parseBody(req, schemaCorpsReglages),
            deps.mode,
            deps.journal,
            {
              userId: req.utilisateur?.id ?? null,
              username: req.utilisateur?.username ?? null,
              ip: ipDuClient(req, deps.mandataires),
            },
          );
          return { ok: true };
        },
      },
    ],
  };
}

export const module: CoreModule = {
  name: "settings",
  routes: (ctx) => createSettingsFamily(accountsDeps(ctx)),
};
