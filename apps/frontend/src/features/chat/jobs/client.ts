// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/jobs/client.ts — background job routes: list, stop, wake-up switch, typing signal; JSON validated by the contract schemas. */
import { schemaReponseArretJobs, schemaReponseJobs, schemaReponseReveilChat } from "@elpis/contracts";
import type { ReponseArretJobs, ReponseJobs } from "@elpis/contracts";
import type { HttpClient } from "../../../platform/http/client";
import { valueOrNull } from "../../../platform/http/result";
import type { ApiResult } from "../../../platform/http/result";

export interface StopBody {
  ids?: string[];
  chat_id?: string;
  all?: boolean;
}

/** `GET /api/jobs`: one conversation, or the whole account (`chatId` null); null if the read fails (the failure is logged by the client). */
export async function loadJobs(http: HttpClient, chatId: string | null): Promise<ReponseJobs | null> {
  const url = chatId ? "/api/jobs?chat_id=" + encodeURIComponent(chatId) : "/api/jobs?scope=all";
  return valueOrNull(await http.request(url, {}, { schema: schemaReponseJobs }));
}

/** `POST /api/jobs/stop`. */
export function stopJobs(http: HttpClient, body: StopBody): Promise<ApiResult<ReponseArretJobs>> {
  return http.request("/api/jobs/stop", { method: "POST" }, { json: body, schema: schemaReponseArretJobs });
}

/** `PUT /api/saved/chats/:id/wake`: the effective setting value, or the failure. */
export async function setWakeEnabled(
  http: HttpClient,
  chatId: string,
  disabled: boolean,
): Promise<ApiResult<boolean>> {
  const r = await http.request(
    "/api/saved/chats/" + encodeURIComponent(chatId) + "/wake",
    { method: "PUT" },
    { json: { wake_disabled: disabled }, schema: schemaReponseReveilChat },
  );
  return r.type === "ok" ? { ...r, value: r.value.wake_disabled } : r;
}

/** `POST /api/chat/:id/composing`: tells the core the user is typing (20 s TTL on the core side). */
export async function reportTyping(http: HttpClient, chatId: string): Promise<boolean> {
  const r = await http.request("/api/chat/" + encodeURIComponent(chatId) + "/composing", { method: "POST" });
  return r.type === "ok";
}
