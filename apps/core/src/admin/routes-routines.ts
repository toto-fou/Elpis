// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-routines.ts — `/api/admin/routines*`: the routines policy (`routines` section of config.json) and every account's routines, which an administrator can turn on or off. */
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { configFile } from "@elpis/config";
import { routinesSettingsBodySchema } from "@elpis/contracts";
import type { RoutinesSettings } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { intParam, parseBody, parseParams } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import { modifierConfigJson } from "./config-sous-verrou";
import { auditerRequete } from "../audit-log/auditer";
import type { CoreModule } from "../core-module";
import type { Journal } from "../journal";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import { getRoutineInternal, listAllRoutines, setRoutineEnabled } from "../routines/store";

interface AdminRoutinesDeps {
  readonly base: Base;
  readonly journal: Journal;
}

function route(method: DefinitionRoute["methode"], path: string, handle: Traitement): DefinitionRoute {
  return { methode: method, chemin: path, processus: ["admin"], acces: "admin", traiter: handle };
}

/** The section as the console edits it, read from the live view of config.json. */
function currentSettings(): RoutinesSettings {
  const r = configFile().routines;
  return {
    groups: [...r.groups],
    slots_per_account: r.slots_per_account,
    wait_max_minutes: r.wait_max_minutes,
    public_webhooks: r.public_webhooks,
    denied_tool_categories: [...new Set(r.denied_tool_categories)],
  };
}

async function save(dep: AdminRoutinesDeps, req: FastifyRequest): Promise<Dict> {
  const { routines: next } = parseBody(req, routinesSettingsBodySchema);
  const written: RoutinesSettings = {
    ...next,
    groups: [...new Set(next.groups.filter((g) => g > 0))],
    denied_tool_categories: [...new Set(next.denied_tool_categories)],
  };
  await modifierConfigJson((cfg) => {
    cfg["routines"] = written;
  });
  auditerRequete(req, "admin.routines.update", { ...written });
  dep.journal.info(
    `[admin] routines settings saved (slots_per_account=${written.slots_per_account}, wait_max_minutes=${written.wait_max_minutes})`,
  );
  return { ok: true, config: written };
}

async function listAll(base: Base): Promise<Dict> {
  const users = new Map(
    (await base.all<{ id: number; username: string }>("SELECT id, username FROM users")).map((u) => [
      Number(u.id),
      String(u.username),
    ]),
  );
  const items = (await listAllRoutines(base)).map((r) => ({
    id: r.id,
    name: r.name,
    owner_user_id: r.owner_user_id,
    owner: users.get(r.owner_user_id) ?? `#${r.owner_user_id}`,
    cron_expr: r.cron_expr,
    enabled: r.enabled,
    webhook_enabled: r.webhook_enabled,
    trigger_after_id: r.trigger_after_id,
    running_count: r.running_count,
    waiting_count: r.waiting_count,
    last_status: r.last_run?.status ?? null,
    last_started_at: r.last_run?.started_at ?? null,
  }));
  items.sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
  return { items };
}

async function setEnabled(dep: AdminRoutinesDeps, req: FastifyRequest, enabled: boolean): Promise<Dict> {
  const rid = parseParams(req, { path: { routine_id: intParam() } }).path.routine_id;
  const routine = await getRoutineInternal(dep.base, rid);
  if (routine === null || !(await setRoutineEnabled(dep.base, rid, routine.owner_user_id, enabled)))
    throw new HttpError(404, "Routine not found");
  auditerRequete(req, enabled ? "admin.routines.enable" : "admin.routines.disable", {
    routine_id: rid,
    owner_user_id: routine.owner_user_id,
  });
  return { ok: true, enabled };
}

export function createAdminRoutinesFamily(dep: AdminRoutinesDeps): Famille {
  return {
    nom: "admin-routines",
    routes: [
      route("GET", "/api/admin/routines/settings", () => ({ config: currentSettings() })),
      route("POST", "/api/admin/routines/settings", (req) => save(dep, req)),
      route("GET", "/api/admin/routines", () => listAll(dep.base)),
      route("POST", "/api/admin/routines/:routine_id/enable", (req) => setEnabled(dep, req, true)),
      route("POST", "/api/admin/routines/:routine_id/disable", (req) => setEnabled(dep, req, false)),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-routines",
  routes: (ctx) =>
    createAdminRoutinesFamily({ base: ctx.base, journal: ctx.journal.child({ domaine: "admin" }) }),
};
