// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/jobs/client.ts — background job routes: list, stop, wake-up switch, typing signal; JSON validated by the contract schemas. */
import { schemaReponseArretJobs, schemaReponseJobs, schemaReponseReveilChat } from "@elpis/contracts";
import type { ReponseArretJobs, ReponseJobs } from "@elpis/contracts";
import type { HttpClient } from "../../../platform/http/client";
import type { ApiResult } from "../../../platform/http/result";

export interface StopBody {
  ids?: string[];
  chat_id?: string;
  all?: boolean;
}

/** `GET /api/jobs`: one conversation, or the whole account (`chatId` null). */
export function loadJobs(http: HttpClient, chatId: string | null): Promise<ApiResult<ReponseJobs>> {
  const url = chatId ? "/api/jobs?chat_id=" + encodeURIComponent(chatId) : "/api/jobs?scope=all";
  return http.get(url, schemaReponseJobs);
}

/** `POST /api/jobs/stop`. */
export function stopJobs(http: HttpClient, body: StopBody): Promise<ApiResult<ReponseArretJobs>> {
  return http.post("/api/jobs/stop", body, schemaReponseArretJobs);
}

/** `PUT /api/saved/chats/:id/wake`: the effective setting value, or the failure. */
export async function setWakeEnabled(
  http: HttpClient,
  chatId: string,
  disabled: boolean,
): Promise<ApiResult<boolean>> {
  const r = await http.put(
    "/api/saved/chats/" + encodeURIComponent(chatId) + "/wake",
    { wake_disabled: disabled },
    schemaReponseReveilChat,
  );
  return r.type === "ok" ? { ...r, value: r.value.wake_disabled } : r;
}

/** `POST /api/chat/:id/composing`: tells the core the user is typing (20 s TTL on the core side). */
export async function reportTyping(http: HttpClient, chatId: string): Promise<boolean> {
  const r = await http.post("/api/chat/" + encodeURIComponent(chatId) + "/composing");
  return r.type === "ok";
}
