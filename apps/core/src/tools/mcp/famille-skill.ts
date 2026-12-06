// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/famille-skill.ts — in-process `skill` family: definitions frozen by the golden, lax signatures, bodies in skills/outils.ts. */
import { getUsername, readMetaField, tokenIdentity, typedToolFromGolden } from "@elpis/mcp-tools";
import type { ContexteAppel, Golden, ToolDefinition } from "@elpis/mcp-tools";
import goldenSkill from "./skill.golden.json" with { type: "json" };

import { skillAddFile, skillGet, skillReadFile, skillSave } from "../../skills/outils";
import type { AppelSkill } from "../../skills/outils";
import {
  skillAddFileArgumentsSchema,
  skillGetArgumentsSchema,
  skillReadFileArgumentsSchema,
  skillSaveArgumentsSchema,
} from "./skill-arguments-schema";

const GOLDEN = goldenSkill as unknown as Golden;

/** Compte de l'appel (jeton client, `_meta`, puis `guest`), login reçu et notifications de l'appel. */
function appelDe(ctx: ContexteAppel): AppelSkill {
  return {
    username: getUsername(ctx),
    login: tokenIdentity() ?? readMetaField(ctx, "username"),
    info: (message) => ctx.info(message),
  };
}

/** The four library tools (ask_user is a core built-in), in registration order. */
export function outilsSkill(): ToolDefinition[] {
  return [
    typedToolFromGolden(GOLDEN, "skill_save", {
      arguments: skillSaveArgumentsSchema,
      traiter: (a, ctx) => skillSave(a, appelDe(ctx)),
    }),
    typedToolFromGolden(GOLDEN, "skill_add_file", {
      arguments: skillAddFileArgumentsSchema,
      traiter: (a, ctx) => skillAddFile(a, appelDe(ctx)),
    }),
    typedToolFromGolden(GOLDEN, "skill_get", {
      arguments: skillGetArgumentsSchema,
      traiter: (a, ctx) => skillGet(a, appelDe(ctx)),
    }),
    typedToolFromGolden(GOLDEN, "skill_read_file", {
      arguments: skillReadFileArgumentsSchema,
      traiter: (a, ctx) => skillReadFile(a, appelDe(ctx)),
    }),
  ];
}
