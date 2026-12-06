// SPDX-License-Identifier: MIT
/** apps/core/src/llm/infill.ts — the editor's fill-in-the-middle completion (`/infill`). */
import { z } from "zod";
import type { Dict } from "@elpis/common";

import { parseByField } from "./engine-replies-schema";
import { llamaPost } from "./llama-http";
import { currentEngine } from "./moteurs";
import { resolveSampling } from "./parametres";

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

/** `/infill` with the model's sampling (profile `infill`) and the FIM stops: `{ok, content, model}` or `{ok:false, error, hint}`. */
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
  if (r["_status"] === 200) {
    const reply = parseByField("/infill", infillSchema, r).value;
    const first = reply?.choices?.[0];
    return {
      ok: true,
      content: reply?.content || first?.text || first?.content || "",
      model: reply?.model ?? (model || ""),
    };
  }
  return {
    ok: false,
    error: r["error"] ?? "Endpoint /infill non disponible.",
    hint: "Vérifiez que le modèle supporte FIM (Fill-In-the-Middle).",
  };
}
