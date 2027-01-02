// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/closed.ts — before a tool runs, the sandbox closed to it as the account's rules ask (`_meta.closed`, told by the core with each call). */
import { journalDe } from "@elpis/common";
import { err, getUsername, tokenIdentity } from "@elpis/mcp-tools";
import type { ContexteAppel, DefinitionOutil, ToolDefinition } from "@elpis/mcp-tools";
import { ExecError } from "@elpis/sandbox";
import { z } from "zod";

import { redactedCause } from "../redacted-cause";
import { toolAccountSandbox } from "./space";

const toldSchema = z.array(z.string());

/** Why the tool may not run, `null` when the sandbox is closed as the call is told. Giving everything back may fail, the tool then finds it closed; a client with a token of its own tells nothing, it could reopen. */
async function notAsTold(ctx: ContexteAppel): Promise<string | null> {
  const told = ctx.meta?.["closed"];
  if (told === undefined) return null;
  try {
    const paths = toldSchema.parse(told);
    if (tokenIdentity() !== null) return null;
    await (await toolAccountSandbox(getUsername(ctx))).close(paths);
    return null;
  } catch (e) {
    journalDe("outils-mcp").warn(`[closed] sandbox not as the account's rules ask: ${redactedCause(e)}`);
    if (Array.isArray(told) && told.length === 0) return null;
    const cause = e instanceof ExecError ? ` ${e.message}` : "";
    return `The call did not run: the sandbox could not be closed as the user's rules ask.${cause}`;
  }
}

/** `tool`, which does not run when what it must not reach could not be closed. */
export function closedFirst(tool: ToolDefinition): ToolDefinition {
  const traiter: DefinitionOutil["traiter"] = async (args, ctx, raw) => {
    const why = await notAsTold(ctx);
    if (why === null) return tool.traiter(args as never, ctx, raw);
    const fix = "Try again; if it fails again, tell the user that their sandbox does not answer.";
    return err("rules_not_applied", why, { fix, retryable: true });
  };
  return { ...tool, traiter } as ToolDefinition;
}
