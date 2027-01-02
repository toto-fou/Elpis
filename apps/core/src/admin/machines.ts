// SPDX-License-Identifier: MIT
/** apps/core/src/admin/machines.ts — who drives the desktop machines of config.json, as the console rewrites it. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { configFile, desktopTargetsOf, parseConfigFile } from "@elpis/config";
import { covers } from "@elpis/contracts";

import { modifierConfigJson } from "./config-sous-verrou";

/** The machines as they are written, in a list or one alone, each with what the desktop reads of it. */
function machinesOf(cfg: Dict) {
  const written: unknown = estDict(cfg["desktop"]) ? cfg["desktop"]["targets"] : [];
  return [written]
    .flat()
    .filter(estDict)
    .flatMap((entry) => {
      const [read] = desktopTargetsOf(parseConfigFile({ desktop: { targets: [entry] } }).file);
      return read === undefined ? [] : [{ entry, read }];
    });
}

/** Opens the listed machines to everyone and closes the others; the accounts they name have rules of their own from then on. */
export function openMachines(cfg: Dict, open: readonly string[]): void {
  for (const { entry, read } of machinesOf(cfg)) {
    const access = covers(open, read.name) ? "all" : "list";
    if (read.access === access && read.allowed_users.length === 0) continue;
    entry["access"] = access;
    delete entry["allowed_users"];
  }
}

/** Takes a deleted account out of the machines that name it: a new account of that name does not drive them. What does not read as a name stays as written. */
export async function forgetOnMachines(username: string): Promise<void> {
  if (!desktopTargetsOf(configFile()).some((machine) => machine.allowed_users.includes(username))) return;
  await modifierConfigJson((cfg) => {
    for (const { entry, read } of machinesOf(cfg))
      if (read.allowed_users.includes(username))
        entry["allowed_users"] = [
          ...read.allowed_users.filter((name) => name !== username),
          ...[entry["allowed_users"]].flat().filter((item) => typeof item !== "string"),
        ];
  });
}
