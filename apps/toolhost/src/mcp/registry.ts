// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/registry.ts — the families the host serves itself when `toolhost.json › families` names them. */
import { browserFamily } from "./browser";
import { closedFirst } from "./closed";
import { familleDesktop } from "./desktop";
import { familleFs } from "./fs/famille";
import { gitFamily } from "./git/family";
import type { FabriqueNative } from "./natives";
import { officeFamily } from "./office/family";
import { familleShell } from "./shell/outil";
import { familleSkillRun } from "./skill-run/outil";

/** A family that works in the account's sandbox. */
const inSandbox =
  (make: FabriqueNative): FabriqueNative =>
  (o) => {
    const family = make(o);
    return { ...family, outils: family.outils.map(closedFirst) };
  };

export const NATIVE_FACTORIES: Readonly<Record<string, FabriqueNative>> = {
  browser: inSandbox(browserFamily),
  desktop: familleDesktop,
  fs: inSandbox(familleFs),
  git: inSandbox(gitFamily),
  office: inSandbox(officeFamily),
  shell: inSandbox(familleShell),
  skill_run: inSandbox(familleSkillRun),
};
