// SPDX-License-Identifier: MIT
/** apps/core/src/tools/todo/mcp.ts — outil MCP `todowrite` (famille todo) : définition figée par le golden, signature pydantic lax, identité de l'appel. */
import golden from "./todo.golden.json" with { type: "json" };
import { getChatId, getUsername, typedToolFromGolden } from "@elpis/mcp-tools";
import type { Golden, ToolDefinition } from "@elpis/mcp-tools";

import { todowrite } from "./ecriture";
import type { DependancesTodo } from "./ecriture";
import { todowriteArgumentsSchema } from "./todo-arguments-schema";

/** Outils de la famille `todo` (`todowrite`) ; compte et chat viennent de l'identité de l'appel (`get_username(ctx, "")`). */
export function outilsTodo(dep: DependancesTodo): ToolDefinition[] {
  return [
    typedToolFromGolden(golden as unknown as Golden, "todowrite", {
      arguments: todowriteArgumentsSchema,
      traiter: (args, ctx) =>
        todowrite(dep, { username: getUsername(ctx, ""), chatId: getChatId(ctx, "") }, args.todos),
    }),
  ];
}
