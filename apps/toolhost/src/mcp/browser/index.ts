// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/index.ts — famille `browser` servie par l'hôte : 15 outils pw_* de @elpis/browser sur les définitions du golden, propriétaire imposé, mémoire AX dans la base de l'hôte, secrets du coffre par le core. */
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
import { proprietaireDe, sousAgentDe } from "./appel";
import type { ServicesBrowser } from "./appel";
import { liaison, oublier } from "./liaisons";
import { declencheurSecret } from "./secrets";
import type { PortSecrets } from "./secrets";
import { pwAct, pwChain, pwFind } from "./elements";
import { pwA11y, pwMock, pwObserve, pwRecorder, pwVisual } from "./essais";
import { pwLogin } from "./login";
import { pwMemory } from "./memoire";
import { pwDialog, pwExpect, pwPage, pwWait } from "./page";
import { pwSession, SESSION_DISPARUE } from "./session";

export type { ServicesBrowser } from "./appel";

const GOLDEN = goldenBrowser as unknown as Golden;

/** Résultat d'un outil pw_* : liaison oubliée pour une session disparue ; session fermée sur un déclencheur : secret détaché par le core, erreur en clair. */
async function apresOutil(
  s: ServicesBrowser,
  sessionId: string,
  ctx: ContexteAppel,
  r: unknown,
): Promise<unknown> {
  if (sessionId && estDict(r) && r["ok"] === false) {
    const owner = proprietaireDe(getUsername(ctx), sousAgentDe(ctx)).owner;
    const code = typeof r["error"] === "string" ? r["error"] : "";
    if (SESSION_DISPARUE.has(code)) oublier(owner, sessionId);
    if (code === "secret_session_closed") {
      const nom = liaison(owner, sessionId)?.secret ?? (typeof r["secret"] === "string" ? r["secret"] : null);
      oublier(owner, sessionId);
      return declencheurSecret(s.secrets ?? null, nom);
    }
  }
  return r;
}

/** Les 15 outils dans l'ordre d'enregistrement (`firefox_tools.register`, puis `pw_login` après `pw_chain`) ; résultats revus par `apresOutil`. */
export function outilsBrowser(s: ServicesBrowser): ToolDefinition[] {
  const tool = <S extends ToolArgumentsSchema>(
    name: string,
    schema: S,
    run: (args: z.output<S>, ctx: ContexteAppel, raw: Dict) => Promise<unknown>,
    sessionOf: (args: z.output<S>) => string,
  ) =>
    typedToolFromGolden(GOLDEN, name, {
      arguments: schema,
      traiter: async (args, ctx, raw) => apresOutil(s, sessionOf(args), ctx, await run(args, ctx, raw)),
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

/** Famille `browser` de l'hôte (forme de `FabriqueNative`) : mémoire AX dans la base ouverte au démarrage (`baseHote`), coffre par les rappels du core (`rappel`). */
export const familleBrowser = (o: {
  journal: Journal;
  rappel?: PortSecrets | null;
}): { famille: string; outils: ToolDefinition[] } => ({
  famille: "browser",
  outils: outilsBrowser({ ax: baseHote, journal: o.journal, secrets: o.rappel ?? null }),
});
