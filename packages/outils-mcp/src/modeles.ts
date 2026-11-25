// SPDX-License-Identifier: MIT
/** packages/outils-mcp/src/modeles.ts — formes des résultats d'outils (llm_core/tools/_models.py) ; les schémas de sortie publiés viennent des goldens. */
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
