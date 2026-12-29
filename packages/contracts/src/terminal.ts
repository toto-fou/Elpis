// SPDX-License-Identifier: MIT
/** packages/contracts/src/terminal.ts — terminal WebSocket (`/ws/terminal[/:sid]`): JSON text frames, the output and keys of the PTY in binary; closed with 4001 session expired, 4002 invalid sid, 4003 cross-site, 4004 unknown session, 1011 PTY or host unreachable, 1012 shutdown. */
import { z } from "zod";

/** Accueil : `fresh_shell` vrai si le shell vient d'être lancé (rien à rejouer). */
export const schemaTerminalAccueil = z.object({ type: z.literal("hello"), fresh_shell: z.boolean() });
export const schemaTerminalPong = z.object({ type: z.literal("pong") });
/** Fin du shell : la socket se ferme ensuite en 1000. */
export const schemaTerminalFin = z.object({ type: z.literal("exit") });
/** Envoyé par le relais du core juste avant la fermeture 4001. */
export const schemaTerminalSessionExpiree = z.object({ type: z.literal("session_expired") });
/** Sandbox filling up: share of the quota in use; `closed`: exceeded, the session ends. */
export const schemaTerminalQuota = z.object({
  type: z.literal("quota"),
  percent: z.number().int(),
  closed: z.boolean(),
});

export const schemaTrameTerminalServeur = z.discriminatedUnion("type", [
  schemaTerminalAccueil,
  schemaTerminalPong,
  schemaTerminalFin,
  schemaTerminalSessionExpiree,
  schemaTerminalQuota,
]);

/** Contrôles du client en texte (1024 points de code au plus), le verbe dans `op`. */
export const schemaTerminalRedimensionnement = z.object({
  op: z.literal("resize"),
  rows: z.number().int().positive(),
  cols: z.number().int().positive(),
});
export const schemaTerminalPing = z.object({ op: z.literal("ping") });
export const schemaControleTerminal = z.discriminatedUnion("op", [
  schemaTerminalRedimensionnement,
  schemaTerminalPing,
]);
