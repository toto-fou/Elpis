// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/registry.ts — the families the host serves itself when `toolhost.json › families` names them. */
import { browserFamily } from "./browser";
import { familleDesktop } from "./desktop";
import { familleFs } from "./fs/famille";
import { gitFamily } from "./git/family";
import type { FabriqueNative } from "./natives";
import { officeFamily } from "./office/family";
import { familleShell } from "./shell/outil";
import { familleSkillRun } from "./skill-run/outil";

export const NATIVE_FACTORIES: Readonly<Record<string, FabriqueNative>> = {
  browser: browserFamily,
  desktop: familleDesktop,
  fs: familleFs,
  git: gitFamily,
  office: officeFamily,
  shell: familleShell,
  skill_run: familleSkillRun,
};
