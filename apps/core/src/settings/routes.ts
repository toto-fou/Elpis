// SPDX-License-Identifier: MIT
/** apps/core/src/settings/routes.ts — `/api/settings`: the settings document of the account, read and written, and the subagent templates its window offers. */
import { ipDuClient } from "@elpis/auth";
import { bestEffortDetached } from "@elpis/common";
import { schemaCorpsReglages } from "@elpis/contracts";
import { parseBody } from "@elpis/http";

import { accountsDeps, requestAccountId } from "../accounts/routes";
import type { CoreContext, CoreModule } from "../core-module";
import type { Famille } from "../routes";
import { sandboxDriver } from "../sandbox";
import { reglagesAgents } from "../tools/builtin/task/reglages";
import { agentTemplates } from "../tools/builtin/task/roster";
import { readAccountSettings, writeAccountSettings } from "./document";

const NO_CACHE = { "cache-control": "no-cache" };
const MAX_SETTINGS_BODY = 2 * 1024 * 1024;

function createSettingsFamily(ctx: CoreContext): Famille {
  const deps = accountsDeps(ctx);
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
          const settings = await readAccountSettings(base, requestAccountId(req), deps.journal, ctx.mode);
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
          const uid = requestAccountId(req);
          const body = parseBody(req, schemaCorpsReglages);
          await writeAccountSettings(base, uid, body, ctx.mode, deps.journal, {
            userId: req.utilisateur?.id ?? null,
            username: req.utilisateur?.username ?? null,
            ip: ipDuClient(req, deps.mandataires),
          });
          // What the connections are asked about changes now for a sandbox at work; saving does not wait for it.
          if (body.tool_approvals !== undefined || body.beta_features !== undefined)
            bestEffortDetached("[settings] sandbox not told of its rules", () =>
              sandboxDriver().applyNetworkProfile(uid),
            );
          return { ok: true };
        },
      },
    ],
  };
}

export const module: CoreModule = {
  name: "settings",
  routes: createSettingsFamily,
};
