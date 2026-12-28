// SPDX-License-Identifier: MIT
/** apps/core/src/tools/todo/mcp.ts — `todowrite` MCP tool (todo family) on the identity of the call. */
import { getChatId, getUsername, servedTool } from "@elpis/mcp-tools";
import type { ToolDefinition } from "@elpis/mcp-tools";

import { todowrite } from "./ecriture";
import type { DependancesTodo } from "./ecriture";
import { todowriteTool } from "./todo-tools";

/** Outils de la famille `todo` (`todowrite`) ; compte et chat viennent de l'identité de l'appel (`get_username(ctx, "")`). */
export function outilsTodo(dep: DependancesTodo): ToolDefinition[] {
  return [
    servedTool(todowriteTool, (args, ctx) =>
      todowrite(dep, { username: getUsername(ctx, ""), chatId: getChatId(ctx, "") }, args.todos),
    ),
  ];
}
