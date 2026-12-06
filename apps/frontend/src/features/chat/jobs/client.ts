// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/jobs/client.ts — routes des tâches de fond : liste, arrêt, interrupteur de réveil, saisie en cours ; JSON validé par les schémas du contrat. */
import { schemaReponseArretJobs, schemaReponseJobs, schemaReponseReveilChat } from "@elpis/contracts";
import type { ReponseArretJobs, ReponseJobs } from "@elpis/contracts";
import type { ClientHttp } from "../../../platform/http/client";
import { valeurOuNull } from "../../../platform/http/resultat";
import type { ApiResult } from "../../../platform/http/resultat";

export interface CorpsArret {
  ids?: string[];
  chat_id?: string;
  all?: boolean;
}

/** `GET /api/jobs` : une conversation, ou tout le compte (`chatId` nul) ; nul si la lecture échoue (l'échec est consigné par le client). */
export async function chargerJobs(http: ClientHttp, chatId: string | null): Promise<ReponseJobs | null> {
  const url = chatId ? "/api/jobs?chat_id=" + encodeURIComponent(chatId) : "/api/jobs?scope=all";
  return valeurOuNull(await http.requete(url, {}, { schema: schemaReponseJobs }));
}

/** `POST /api/jobs/stop`. */
export function arreterJobs(http: ClientHttp, corps: CorpsArret): Promise<ApiResult<ReponseArretJobs>> {
  return http.requete("/api/jobs/stop", { method: "POST" }, { json: corps, schema: schemaReponseArretJobs });
}

/** `PUT /api/saved/chats/:id/wake` : la valeur effective du réglage, ou l'échec. */
export async function reglerReveil(
  http: ClientHttp,
  chatId: string,
  desactive: boolean,
): Promise<ApiResult<boolean>> {
  const r = await http.requete(
    "/api/saved/chats/" + encodeURIComponent(chatId) + "/wake",
    { method: "PUT" },
    { json: { wake_disabled: desactive }, schema: schemaReponseReveilChat },
  );
  return r.type === "ok" ? { ...r, valeur: r.valeur.wake_disabled } : r;
}

/** `POST /api/chat/:id/composing` : prévient le core que l'utilisateur écrit (TTL 20 s côté core). */
export async function signalerSaisie(http: ClientHttp, chatId: string): Promise<boolean> {
  const r = await http.requete("/api/chat/" + encodeURIComponent(chatId) + "/composing", { method: "POST" });
  return r.type === "ok";
}
