// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/famille-skill.ts — in-process `skill` family, bodies in skills/outils.ts. */
import { getUsername, readMetaField, servedTool, tokenIdentity } from "@elpis/mcp-tools";
import type { ContexteAppel, ToolDefinition } from "@elpis/mcp-tools";

import { skillDelete, skillGet, skillReadFile, skillSave } from "../../skills/outils";
import type { AppelSkill } from "../../skills/outils";
import { skillDeleteTool, skillGetTool, skillReadFileTool, skillSaveTool } from "./skill-tools";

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
    servedTool(skillSaveTool, (a, ctx) => skillSave(a, appelDe(ctx))),
    servedTool(skillDeleteTool, (a, ctx) => skillDelete(a, appelDe(ctx))),
    servedTool(skillGetTool, (a, ctx) => skillGet(a, appelDe(ctx))),
    servedTool(skillReadFileTool, (a, ctx) => skillReadFile(a, appelDe(ctx))),
  ];
}
