// SPDX-License-Identifier: MIT
/** apps/core/src/relay/host-replies-schema.ts — replies of a tool host to the relay's own calls: the sandbox choice it applied and the history session it opened (RELAYED data: a reply that does not read counts as no reply). */
import { z } from "zod";

const sandboxChoiceSchema = z.object({
  ok: z.literal(true),
  mode: z.literal("docker"),
  network_profile_id: z.string(),
});

/** The network profile a `POST /api/sandbox/me` reply says it applied, `null` for any other reply. */
export function appliedNetworkProfile(reply: unknown): string | null {
  const parsed = sandboxChoiceSchema.safeParse(reply);
  return parsed.success ? parsed.data.network_profile_id : null;
}

const historySessionSchema = z.object({ ok: z.literal(true), id: z.string().min(1) });

/** The id of the history session a host opened, `null` for any other reply. */
export function historySessionId(reply: unknown): string | null {
  const parsed = historySessionSchema.safeParse(reply);
  return parsed.success ? parsed.data.id : null;
}
