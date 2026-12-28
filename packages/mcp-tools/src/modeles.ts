// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/modeles.ts — shapes of the tool results, as the code builds them; what is published of them is in each `<family>-tools.ts`. */
import { estDict } from "@elpis/common";

type Opt<T> = T | null | undefined;

/** `ErrEnvelope` : forme de `err()`, contexte supplémentaire permis. */
export interface ErrEnvelope {
  ok: false;
  error: string;
  message?: Opt<string>;
  fix?: Opt<string>;
  next_action?: Opt<string>;
  retryable?: Opt<boolean>;
  [extra: string]: unknown;
}

/** Enveloppe d'échec `{ok: false}` (dict dont `ok` est exactement `False`). */
export function estEnveloppeErreur(v: unknown): v is ErrEnvelope {
  return estDict(v) && v["ok"] === false;
}
