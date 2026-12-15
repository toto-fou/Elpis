// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/secrets/api.ts — the "Secrets" vault seen from the browser: account routes (`/api/secrets*`), console routes (`/api/admin/secrets*`) and secrets attached to a chat; responses validated by the contracts, refusals worded by their `secret_*` code (the English `detail` for an unknown code). */
import { schemaReponseSecret, schemaReponseSecrets, schemaReponseSecretsChat } from "@elpis/contracts";
import type { CorpsCreationSecret, CorpsMajSecret, Secret } from "@elpis/contracts";

import type { HttpClient } from "../../platform/http/client";
import { legacyErrorMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { secretMessage } from "./format";

/** Owner of the secrets read: the session's account (`compte`) or the instance (console); the values reach `data-secrets-portee`. */
export type VaultScope = "compte" | "instance";

/** Outcome of a call: the value, or the refusal message and its code. */
type SecretsResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string; readonly code: string | null };

function failure<T>(r: ApiResult<unknown>): SecretsResult<T> {
  const error = "error" in r ? r.error : null;
  const raw = error?.raw;
  const code =
    raw && typeof raw === "object" && typeof (raw as Record<string, unknown>)["code"] === "string"
      ? String((raw as Record<string, unknown>)["code"])
      : null;
  const detail = error?.detail ?? null;
  return { ok: false, message: secretMessage(code, detail) ?? (detail || legacyErrorMessage(r)), code };
}

function result<T, U>(r: ApiResult<T>, read: (v: T) => U): SecretsResult<U> {
  return r.type === "ok" ? { ok: true, value: read(r.value) } : failure<U>(r);
}

const JSON_HEADERS = { "Content-Type": "application/json" };
const jsonBody = (method: string, data: unknown): RequestInit => ({
  method,
  headers: JSON_HEADERS,
  body: JSON.stringify(data),
});
const segment = (v: number | string): string => encodeURIComponent(String(v));

export function createSecretsApi(http: HttpClient) {
  const root = (p: VaultScope): string => (p === "instance" ? "/api/admin/secrets" : "/api/secrets");
  const oneSecret = (s: { secret: Secret }): Secret => s.secret;

  return {
    async list(p: VaultScope): Promise<SecretsResult<Secret[]>> {
      const r = await http.request(root(p), {}, { schema: schemaReponseSecrets });
      return result(r, (v) => v.secrets);
    },
    async create(data: CorpsCreationSecret): Promise<SecretsResult<Secret>> {
      const r = await http.request("/api/secrets", jsonBody("POST", data), { schema: schemaReponseSecret });
      return result(r, oneSecret);
    },
    async update(id: number, data: CorpsMajSecret): Promise<SecretsResult<Secret>> {
      const r = await http.request(`/api/secrets/${segment(id)}`, jsonBody("PUT", data), {
        schema: schemaReponseSecret,
      });
      return result(r, oneSecret);
    },
    async rotate(p: VaultScope, id: number, value: string): Promise<SecretsResult<Secret>> {
      const r = await http.request(`${root(p)}/${segment(id)}/rotate`, jsonBody("POST", { value }), {
        schema: schemaReponseSecret,
      });
      return result(r, oneSecret);
    },
    async verify(id: number): Promise<SecretsResult<Secret>> {
      const r = await http.request(
        `/api/secrets/${segment(id)}/verify`,
        { method: "POST" },
        { schema: schemaReponseSecret },
      );
      return result(r, oneSecret);
    },
    async remove(p: VaultScope, id: number): Promise<SecretsResult<true>> {
      const r = await http.request(`${root(p)}/${segment(id)}`, { method: "DELETE" });
      return result(r, () => true as const);
    },
    async attached(chatId: string): Promise<SecretsResult<Secret[]>> {
      const r = await http.request(
        `/api/chats/${segment(chatId)}/secrets`,
        {},
        {
          schema: schemaReponseSecretsChat,
        },
      );
      return result(r, (v) => v.secrets);
    },
    async attach(chatId: string, ids: readonly number[]): Promise<SecretsResult<Secret[]>> {
      const r = await http.request(`/api/chats/${segment(chatId)}/secrets`, jsonBody("PUT", { ids }), {
        schema: schemaReponseSecretsChat,
      });
      return result(r, (v) => v.secrets);
    },
  };
}

export type SecretsApi = ReturnType<typeof createSecretsApi>;
