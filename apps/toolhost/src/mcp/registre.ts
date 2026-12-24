// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/registre.ts — familles portées en TS que l'hôte sert lui-même quand `toolhost.json › families` les nomme. */
import { browserFamily } from "./browser";
import { familleDesktop } from "./desktop";
import { familleFs } from "./fs/famille";
import { gitFamily } from "./git/family";
import type { FabriqueNative } from "./natives";
import { familleOffice } from "./office/famille";
import { familleShell } from "./shell/outil";
import { familleSkillRun } from "./skill-run/outil";

export const FABRIQUES_NATIVES: Readonly<Record<string, FabriqueNative>> = {
  browser: browserFamily,
  desktop: familleDesktop,
  fs: familleFs,
  git: gitFamily,
  office: familleOffice,
  shell: familleShell,
  skill_run: familleSkillRun,
};
