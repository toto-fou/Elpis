// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/index.ts — `browser` family served by the host: 15 pw_* tools of @elpis/browser, owner imposed, AX memory in the host's database, vault secrets through the core. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { getUsername, servedTool } from "@elpis/mcp-tools";
import type { ContexteAppel, PublishedTool, ToolArgumentsSchema, ToolDefinition } from "@elpis/mcp-tools";
import type { z } from "zod";
import {
  pwA11yTool,
  pwActTool,
  pwChainTool,
  pwDialogTool,
  pwExpectTool,
  pwFindTool,
  pwLoginTool,
  pwMemoryTool,
  pwMockTool,
  pwObserveTool,
  pwPageTool,
  pwRecorderTool,
  pwSessionTool,
  pwVisualTool,
  pwWaitTool,
} from "./browser-tools";

import { baseHote } from "../../base-hote";
import type { Journal } from "../../journal";
import { ownerOf, subAgentOf } from "./call";
import type { ServicesBrowser } from "./call";
import { binding, forget } from "./bindings";
import { declencheurSecret } from "./secrets";
import type { PortSecrets } from "./secrets";
import { pwAct, pwChain, pwFind } from "./elements";
import { pwA11y, pwMock, pwObserve, pwRecorder, pwVisual } from "./essais";
import { pwLogin } from "./login";
import { pwMemory } from "./memoire";
import { pwDialog, pwExpect, pwPage, pwWait } from "./page";
import { pwSession, SESSION_GONE } from "./session";

export type { ServicesBrowser } from "./call";

/** Result of a pw_* tool: binding forgotten for a gone session; session closed on a trigger: secret detached by the core, plain error. */
async function afterTool(
  s: ServicesBrowser,
  sessionId: string,
  ctx: ContexteAppel,
  r: unknown,
): Promise<unknown> {
  if (sessionId && estDict(r) && r["ok"] === false) {
    const owner = ownerOf(getUsername(ctx), subAgentOf(ctx)).owner;
    const code = typeof r["error"] === "string" ? r["error"] : "";
    if (SESSION_GONE.has(code)) forget(owner, sessionId);
    if (code === "secret_session_closed") {
      const name =
        binding(owner, sessionId)?.secret ?? (typeof r["secret"] === "string" ? r["secret"] : null);
      forget(owner, sessionId);
      return declencheurSecret(s.secrets ?? null, name);
    }
  }
  return r;
}

/** The 15 tools in registration order (`firefox_tools.register`, then `pw_login` after `pw_chain`); results reviewed by `afterTool`. */
export function browserTools(s: ServicesBrowser): ToolDefinition[] {
  const tool = <S extends ToolArgumentsSchema>(
    published: PublishedTool<S>,
    run: (args: z.output<S>, ctx: ContexteAppel, raw: Dict) => Promise<unknown>,
    sessionOf: (args: z.output<S>) => string,
  ) =>
    servedTool(published, async (args, ctx, raw) =>
      afterTool(s, sessionOf(args), ctx, await run(args, ctx, raw)),
    );
  const sessionId = (a: { readonly session_id: string }): string => a.session_id;
  return [
    tool(pwSessionTool, pwSession(s), sessionId),
    tool(pwFindTool, pwFind(s), sessionId),
    tool(pwActTool, pwAct(s), sessionId),
    tool(pwPageTool, pwPage(s), sessionId),
    tool(pwDialogTool, pwDialog(s), sessionId),
    tool(pwWaitTool, pwWait(s), sessionId),
    tool(pwExpectTool, pwExpect(s), sessionId),
    tool(pwChainTool, pwChain(s), sessionId),
    tool(pwLoginTool, pwLogin(s), sessionId),
    tool(pwMockTool, pwMock(s), sessionId),
    tool(pwRecorderTool, pwRecorder(s), sessionId),
    tool(pwObserveTool, pwObserve(s), sessionId),
    tool(pwA11yTool, pwA11y(s), sessionId),
    tool(pwVisualTool, pwVisual(s), sessionId),
    tool(pwMemoryTool, pwMemory(s), () => ""),
  ];
}

/** `browser` family of the host (shape of `FabriqueNative`): AX memory in the database opened at startup (`hostBase`), vault through the core's callbacks (`callback`). */
export const browserFamily = (o: {
  journal: Journal;
  rappel?: PortSecrets | null;
}): { famille: string; outils: ToolDefinition[] } => ({
  famille: "browser",
  outils: browserTools({ ax: baseHote, journal: o.journal, secrets: o.rappel ?? null }),
});
