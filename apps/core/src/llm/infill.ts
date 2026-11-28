// SPDX-License-Identifier: MIT
/** apps/core/src/llm/infill.ts — complétion de code FIM (`/infill`) de l'éditeur ; un serveur muet est signalé au disjoncteur (la route l'enveloppe de `withLLM`). */
import { z } from "zod";
import type { Dict } from "@elpis/common";

import { journal } from "../journal";
import { parseByField } from "./engine-replies-schema";
import { llamaPost } from "./llama-http";
import { currentEngine } from "./moteurs";
import { BREAKER_TRANSPORT_ERRORS } from "./scheduler/disjoncteur";
import { resolveSampling } from "./parametres";
import { disjoncteur, ErreurPortAbsent } from "./ports";

const log = journal("infill");

const infillSchema = z.object({
  content: z.string().optional(),
  model: z.string().optional(),
  choices: z.array(z.object({ text: z.string().optional(), content: z.string().optional() })).optional(),
});

export const FIM_STOP: readonly string[] = [
  "\n\n\n",
  "<|endoftext|>",
  "<|fim_pad|>",
  "<|file_separator|>",
  "```",
];

/** Panne de transport : comptée par le disjoncteur comme pour un tour de chat (le garde ne voit qu'un succès). */
function signalerServeurMuet(r: Dict, model: string | null): void {
  if (!BREAKER_TRANSPORT_ERRORS.has(String(r["error_type"]))) return;
  try {
    disjoncteur().signalerPanneTransport(currentEngine(), model);
  } catch (e) {
    if (!(e instanceof ErreurPortAbsent)) throw e;
    log.debug("disjoncteur non branché : panne non comptée");
  }
}

/** `/infill` : sampling du modèle (profil `infill`), arrêts propres au FIM ; `{ok, content, model}` ou `{ok:false, error, hint}`. */
export async function llmInfill(
  inputPrefix: string,
  inputSuffix: string,
  model: string | null = null,
): Promise<Dict> {
  const profil = currentEngine().profil;
  const chemin = profil.chemins.infill;
  if (chemin === null)
    return {
      ok: false,
      error: `Complétion de code (FIM) indisponible sur ${profil.libelle}.`,
      hint: "Elle demande un serveur llama.cpp (route /infill).",
    };
  const sampling = await resolveSampling(model, "infill");
  const corps: Dict = {
    input_prefix: inputPrefix,
    input_suffix: inputSuffix,
    ...sampling,
    stop: [...FIM_STOP],
  };
  if (model) corps["model"] = model;
  const r = await llamaPost(chemin, corps, 60.0);
  if (r["_status"] === 0) signalerServeurMuet(r, model);
  if (r["_status"] === 200) {
    const reply = parseByField("/infill", infillSchema, r).value;
    const premier = reply?.choices?.[0];
    return {
      ok: true,
      content: reply?.content || premier?.text || premier?.content || "",
      model: reply?.model ?? (model || ""),
    };
  }
  return {
    ok: false,
    error: r["error"] ?? "Endpoint /infill non disponible.",
    hint: "Vérifiez que le modèle supporte FIM (Fill-In-the-Middle).",
  };
}
