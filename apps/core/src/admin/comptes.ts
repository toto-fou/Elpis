// SPDX-License-Identifier: MIT
/** apps/core/src/admin/comptes.ts — machines desktop d'un compte et accès aux serveurs d'inférence vus de la console (admin/users.py, groups.py). */
import { getUserGroups, ligneUtilisateur } from "@elpis/auth";
import { comparePointsDeCode, estDict, HttpError, trimWhiteSpace, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  getDesktopTargets,
  lireConfigDisque,
  parseConfigFile,
  reloadDesktopConfigFromDisk,
  sousVerrouConfigJson,
  writeConfigJson,
} from "@elpis/config";
import { schemaCorpsAccesLlm } from "@elpis/contracts";
import type { Executeur } from "@elpis/db";
import type { FastifyRequest } from "fastify";

import { journal } from "../journal";
import { getPolicy, normalizeEngineKeys, resolveAccess, ValeurInvalide } from "../llm/acces-moteurs";
import type { Politique } from "../llm/acces-moteurs";
import { parseBody } from "@elpis/http";

const log = journal("admin");

/** `_desktop_targets_view` : machines déclarées, relues sur disque (une relecture qui échoue garde la vue en mémoire). */
export function vueCiblesBureau(): Dict[] {
  try {
    reloadDesktopConfigFromDisk();
  } catch (e) {
    log.debug({ err: e }, "[admin] relecture de la config desktop en échec");
  }
  return getDesktopTargets(false).map((t) => ({
    name: t.name,
    os: t.os,
    access: t.access,
    allowed_users: [...t.allowed_users],
  }));
}

/** The machines of the desktop section as the reader takes them: a list, or one machine written alone. */
function desktopMachines(cfg: Dict): unknown[] {
  const bureau = cfg["desktop"];
  const machines = estDict(bureau) ? bureau["targets"] : undefined;
  return Array.isArray(machines) ? machines : estDict(machines) ? [machines] : [];
}

/** A machine as the desktop reader reads it: its name (trimmed of white space) and whether its access is a list. */
function readerView(target: Dict): { name: string; isList: boolean } {
  const entry = parseConfigFile({ desktop: { targets: [target] } }).file.desktop.targets[0];
  return { name: trimWhiteSpace(entry?.name ?? ""), isList: entry?.access === "list" };
}

/** The users a machine lists as the desktop reader reads them (each text trimmed of white space, blank text naming nobody), and its items that are not text, kept as stored; `null` when allowed_users is set to something other than a list. */
function listedUsers(target: Dict): { users: string[]; others: unknown[] } | null {
  const v = target["allowed_users"];
  if (v === undefined || v === null || (typeof v === "string" && trimWhiteSpace(v) === ""))
    return { users: [], others: [] };
  if (!Array.isArray(v)) return null;
  const users: string[] = [];
  const others: unknown[] = [];
  for (const u of v) {
    const name = typeof u === "string" ? trimWhiteSpace(u) : null;
    if (name === null) others.push(u);
    else if (name !== "") users.push(name);
  }
  return { users, others };
}

/** `_set_desktop_membership`: `username` added to the machines `noms` whose access the reader reads as a list, removed from the others in every form the reader reads as that name; returns the machines changed. */
export async function definirAccesBureau(username: string, noms: ReadonlySet<string>): Promise<unknown[]> {
  const modifiees = await sousVerrouConfigJson(() => {
    const cfg = structuredClone(lireConfigDisque() ?? {});
    const changees: unknown[] = [];
    const withOthers: unknown[] = [];
    for (const t of desktopMachines(cfg)) {
      if (!estDict(t)) continue;
      const machine = readerView(t);
      if (!machine.isList) continue;
      const nom = t["name"];
      const listed = listedUsers(t);
      if (listed === null) {
        warnThrottled(
          "[admin] desktop machine users left as stored",
          new Error(`machine ${JSON.stringify(nom)}: allowed_users is not a list`),
        );
        continue;
      }
      if (listed.others.length) withOthers.push(nom);
      const actuels = new Set(listed.users);
      const voulus = new Set(actuels);
      if (noms.has(machine.name)) voulus.add(username);
      else voulus.delete(username);
      if (voulus.size !== actuels.size || [...voulus].some((u) => !actuels.has(u))) {
        t["allowed_users"] = [...[...voulus].sort(comparePointsDeCode), ...listed.others];
        changees.push(nom);
      }
    }
    if (withOthers.length)
      log.warn(
        `[admin] desktop machines whose allowed_users hold items that are not text, kept as stored: ${withOthers.map((n) => JSON.stringify(n)).join(", ")}`,
      );
    if (changees.length) writeConfigJson(cfg);
    return changees;
  });
  if (modifiees.length) reloadDesktopConfigFromDisk(true);
  return modifiees;
}

/** `_user_llm_access_view` : réglage propre du compte et accès effectif (hérité des groupes, administrateur = tout). */
export async function vueAccesLlm(base: Executeur, cibleId: number): Promise<Dict> {
  const cible = await ligneUtilisateur(base, cibleId);
  const propre = await getPolicy(base, "user", cibleId);
  const groupes: Politique[] = [];
  for (const g of await getUserGroups(base, cibleId))
    groupes.push(await getPolicy(base, "group", Number(g.id)));
  const res = resolveAccess(propre, groupes, {
    isAdmin: cible !== undefined && Number(cible.is_admin) === 1,
  });
  return {
    engine_keys: propre.engine_keys,
    can_manage_models: propre.can_manage_models,
    effective_engine_keys: res.engine_keys === null ? null : [...res.engine_keys].sort(comparePointsDeCode),
    engine_source: res.engine_source,
    effective_can_manage_models: res.can_manage_models,
    manage_source: res.manage_source,
  };
}

/** `_read_llm_access_body`: a key absent from the body keeps the current value; unknown engines are a 400. */
export async function lireCorpsAccesLlm(
  base: Executeur,
  requete: FastifyRequest,
  actuelle: Politique,
): Promise<{ engine_keys: string[] | null; can_manage_models: unknown }> {
  const data = parseBody(requete, schemaCorpsAccesLlm);
  let keys = actuelle.engine_keys;
  if (data.engine_keys !== undefined) {
    try {
      keys = await normalizeEngineKeys(base, data.engine_keys, { checkExists: true });
    } catch (e) {
      if (e instanceof ValeurInvalide) throw new HttpError(400, e.message);
      throw e;
    }
  }
  const gestion = data.can_manage_models === undefined ? actuelle.can_manage_models : data.can_manage_models;
  return { engine_keys: keys, can_manage_models: gestion };
}
