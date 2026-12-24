// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/index.ts — `browser` family served by the host: 15 pw_* tools of @elpis/browser on the golden definitions, owner imposed, AX memory in the host's database, vault secrets through the core. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { getUsername, typedToolFromGolden } from "@elpis/mcp-tools";
import type { ContexteAppel, Golden, ToolArgumentsSchema, ToolDefinition } from "@elpis/mcp-tools";
import type { z } from "zod";
import {
  pwA11yArgumentsSchema,
  pwActArgumentsSchema,
  pwChainArgumentsSchema,
  pwDialogArgumentsSchema,
  pwExpectArgumentsSchema,
  pwFindArgumentsSchema,
  pwLoginArgumentsSchema,
  pwMemoryArgumentsSchema,
  pwMockArgumentsSchema,
  pwObserveArgumentsSchema,
  pwPageArgumentsSchema,
  pwRecorderArgumentsSchema,
  pwSessionArgumentsSchema,
  pwVisualArgumentsSchema,
  pwWaitArgumentsSchema,
} from "./browser-arguments-schema";
import goldenBrowser from "./browser.golden.json" with { type: "json" };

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

const GOLDEN = goldenBrowser as unknown as Golden;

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
    name: string,
    schema: S,
    run: (args: z.output<S>, ctx: ContexteAppel, raw: Dict) => Promise<unknown>,
    sessionOf: (args: z.output<S>) => string,
  ) =>
    typedToolFromGolden(GOLDEN, name, {
      arguments: schema,
      traiter: async (args, ctx, raw) => afterTool(s, sessionOf(args), ctx, await run(args, ctx, raw)),
    });
  const sessionId = (a: { readonly session_id: string }): string => a.session_id;
  return [
    tool("pw_session", pwSessionArgumentsSchema, pwSession(s), sessionId),
    tool("pw_find", pwFindArgumentsSchema, pwFind(s), sessionId),
    tool("pw_act", pwActArgumentsSchema, pwAct(s), sessionId),
    tool("pw_page", pwPageArgumentsSchema, pwPage(s), sessionId),
    tool("pw_dialog", pwDialogArgumentsSchema, pwDialog(s), sessionId),
    tool("pw_wait", pwWaitArgumentsSchema, pwWait(s), sessionId),
    tool("pw_expect", pwExpectArgumentsSchema, pwExpect(s), sessionId),
    tool("pw_chain", pwChainArgumentsSchema, pwChain(s), sessionId),
    tool("pw_login", pwLoginArgumentsSchema, pwLogin(s), sessionId),
    tool("pw_mock", pwMockArgumentsSchema, pwMock(s), sessionId),
    tool("pw_recorder", pwRecorderArgumentsSchema, pwRecorder(s), sessionId),
    tool("pw_observe", pwObserveArgumentsSchema, pwObserve(s), sessionId),
    tool("pw_a11y", pwA11yArgumentsSchema, pwA11y(s), sessionId),
    tool("pw_visual", pwVisualArgumentsSchema, pwVisual(s), sessionId),
    tool("pw_memory", pwMemoryArgumentsSchema, pwMemory(s), () => ""),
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
