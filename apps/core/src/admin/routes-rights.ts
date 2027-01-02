// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-rights.ts — console: what everyone, each group and each account may do, read and saved as one table. */
import { getAllUsersWithGroups } from "@elpis/auth";
import { bestEffortDetached, HttpError, inParallel } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  configFile,
  desktopTargetsOf,
  parseConfigFile,
  sousVerrouConfigJson,
  writeConfigJson,
} from "@elpis/config";
import type { ConfigFile } from "@elpis/config";
import { EVERY, EVERYONE, rightsChangeBodySchema, rulesOf } from "@elpis/contracts";
import type { Rights, RightsChange, RightsView, Rules, RulesByHolder } from "@elpis/contracts";
import type { Base, Executeur } from "@elpis/db";
import { parseBody } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import { sameValue } from "./config";
import { diffConfig } from "./config-diff";
import { openMachines } from "./machines";
import { sectionDict } from "./securite";
import {
  everyoneRights,
  everyRule,
  networkProfileId,
  networksByOpenness,
  rulesChanged,
  writeRules,
} from "../accounts/rights";
import { auditerRequete } from "../audit-log/auditer";
import type { CoreModule } from "../core-module";
import { t } from "../language";
import { cloudProviderTypes, listSharedConnectors, PROVIDER_PRESETS } from "../llm/connecteurs";
import { BUILTIN_KEY, connectorKey } from "../llm/moteurs";
import { readConfigToRewrite } from "../ops/config-file";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { sandboxDriver } from "../sandbox";
import type { SandboxPort } from "../sandbox";

interface RightsDependencies {
  readonly base: Base;
  readonly sandbox: Pick<SandboxPort, "applyNetworkProfile">;
}

const route = routesOf(["admin"], "admin");

/** Rights of everyone on a new installation. */
const DEFAULTS: Rights = everyoneRights(parseConfigFile({}).file);

/** What each right can be given. */
async function optionsOf(x: Executeur, file: ConfigFile): Promise<RightsView["options"]> {
  const shared = await listSharedConnectors(x);
  return {
    engines: [
      { key: BUILTIN_KEY, label: t("server:engine_access.builtin") },
      ...shared.map(({ id, label, provider_type: type }) => ({
        key: connectorKey(Number(id)),
        label: String(label || type || t("server:engine_access.connector", { id: String(id) })),
      })),
    ],
    networks: networksByOpenness().map(({ id, name, mode }) => ({ id, name, mode })),
    machines: desktopTargetsOf(file).map((machine) => machine.name),
    providers: cloudProviderTypes().map((type) => ({ type, label: PROVIDER_PRESETS[type]?.label ?? type })),
  };
}

/** Refuses a change for a group or an account that is gone, and a value that is not offered. */
async function check(x: Executeur, change: RightsChange, options: RightsView["options"]): Promise<void> {
  const offered: Readonly<Record<string, readonly string[]>> = {
    engines: [EVERY, ...options.engines.map((engine) => engine.key)],
    network: ["", ...options.networks.map((network) => network.id)],
    machines: [EVERY, ...options.machines],
    own_keys: [EVERY, ...options.providers.map((provider) => provider.type)],
  };
  for (const [holder, rules] of Object.entries(change)) {
    const [kind, id] = holder.split(":");
    const table = kind === "group" ? '"groups"' : "users";
    if (id !== undefined && !(await x.get(`SELECT id FROM ${table} WHERE id=?`, [Number(id)])))
      throw new HttpError(404, kind === "group" ? "Group not found" : "User not found");
    for (const [right, value] of Object.entries(rules)) {
      const unknown = [value].flat().find((v) => typeof v === "string" && !offered[right]?.includes(v));
      if (unknown !== undefined) throw new HttpError(400, `Unknown value for ${right}: ${String(unknown)}`);
    }
  }
}

/** The rules once changed; a holder left without any goes. */
function changed(rules: RulesByHolder, change: RightsChange): RulesByHolder {
  const all: Record<string, Rules> = { ...rules };
  for (const [holder, wanted] of Object.entries(change)) {
    const kept = Object.entries({ ...all[holder], ...wanted }).filter(([, value]) => value !== null);
    if (kept.length || holder === EVERYONE) all[holder] = Object.fromEntries(kept);
    else delete all[holder];
  }
  return { ...all, everyone: { ...DEFAULTS, ...all[EVERYONE] } };
}

/** Writes what config.json keeps of the rights of everyone, where it changes; the groups it named have rules of their own from then on. */
function keepForEveryone(cfg: Dict, file: ConfigFile, rights: Rights): void {
  for (const [section, key, now, wanted] of [
    ["image", "groups", file.image.groups, rights.images ? [] : [0]],
    ["routines", "groups", file.routines.groups, rights.routines ? [] : [0]],
    ["app", "sandbox_quota_mb", file.app.sandbox_quota_mb, rights.disk],
    ["llm", "allowed_provider_types", file.llm.allowed_provider_types, rights.own_keys],
    ["features", "office_preview", file.features["office_preview"] ?? DEFAULTS.office, rights.office],
  ] as const)
    if (!sameValue(now, wanted)) sectionDict(cfg, section)[key] = wanted;
  openMachines(cfg, rights.machines);
}

/** Tells the running sandboxes of the accounts whose network profile moved. */
async function announceNetworks(
  { base, sandbox }: RightsDependencies,
  before: RulesByHolder,
  after: RulesByHolder,
): Promise<void> {
  const moved = (await getAllUsersWithGroups(base)).filter((account) => {
    const profile = (rules: RulesByHolder) =>
      networkProfileId(rulesOf(rules, account), account.settings.network_profile_id);
    return profile(before) !== profile(after);
  });
  await inParallel(moved, 4, ({ id }) => sandbox.applyNetworkProfile(id));
}

async function save(dep: RightsDependencies, req: FastifyRequest): Promise<RightsView> {
  const { base } = dep;
  const { rules: change } = parseBody(req, rightsChangeBodySchema);
  let undo: (() => void) | undefined;
  const write = base.ecriture((x) =>
    sousVerrouConfigJson(async () => {
      const cfg = readConfigToRewrite();
      const { file } = parseConfigFile(cfg);
      const options = await optionsOf(x, file);
      await check(x, change, options);
      const before = await everyRule(x, file);
      const wanted = changed(before, change);
      const kept = structuredClone(cfg);
      keepForEveryone(kept, file, wanted.everyone);
      const { file: next } = parseConfigFile(kept);
      const now = await everyRule(x, next);
      const { engines, manage_models, network, model_choice } = wanted.everyone;
      const stored: Record<string, Rules> = {
        ...wanted,
        everyone: { engines, manage_models, network, model_choice },
      };
      for (const holder of new Set([...Object.keys(now), ...Object.keys(wanted)]))
        if (!sameValue(now[holder], wanted[holder])) await writeRules(x, holder, stored[holder] ?? {});
      const result = { before, rules: await everyRule(x, next), options };
      if (!sameValue(kept, cfg)) {
        writeConfigJson(kept);
        undo = () => {
          if (sameValue(readConfigToRewrite(), kept)) writeConfigJson(cfg);
        };
      }
      return result;
    }),
  );
  const { before, rules, options } = await write.catch(async (e: unknown) => {
    // The file is written before the base commits: a commit that fails puts it back.
    if (undo) await sousVerrouConfigJson(undo);
    throw e;
  });
  const saved = diffConfig({ rights: before }, { rights: rules });
  if (saved.changes.length) auditerRequete(req, "admin.rights.update", { ...saved });
  rulesChanged(base);
  if (Object.values(change).some(({ network }) => network !== undefined))
    bestEffortDetached("[rights] network profiles not announced to the sandboxes", () =>
      announceNetworks(dep, before, rules),
    );
  return { rules, options };
}

export function rightsFamily(dep: RightsDependencies): Famille {
  const { base } = dep;
  return {
    nom: "admin-rights",
    routes: [
      route("GET", "/api/admin/rights", async (): Promise<RightsView> => {
        const file = configFile();
        return { rules: await everyRule(base, file), options: await optionsOf(base, file) };
      }),
      route("PATCH", "/api/admin/rights", (req) => save(dep, req)),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-rights",
  routes: (ctx) => rightsFamily({ base: ctx.base, sandbox: sandboxDriver() }),
};
