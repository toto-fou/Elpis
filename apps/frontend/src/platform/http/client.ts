// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/http/client.ts — typed REST client: session generation, statuses sorted into `ApiResult`, JSON validated by Zod. */
import type { ZodType } from "zod";

import type { SessionManager } from "../../features/auth/session";
import { noteServerTime } from "../clock";
import { log } from "../log";
import { decodeError } from "./result";
import type { ApiResult } from "./result";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface CallOptions {
  /** A 401 does not end the session (sign-in: credentials refused). */
  readonly ignore401?: boolean;
  /** JSON body: sets `Content-Type: application/json` (unless the caller set it) and serializes the value; wins over `init.body`. */
  readonly json?: unknown;
}

interface RequestOptions<T> extends CallOptions {
  /** Schema of the response; absent: body ignored (204 or an answer of no interest). */
  readonly schema?: ZodType<T>;
}

type Reader<T> = (response: Response) => Promise<T>;

/** Path of a URL without its query string (safe to log). */
function pathOf(url: string): string {
  return url.split(/[?#]/)[0] ?? "";
}

function isAbortError(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";
}

export class HttpClient {
  readonly #fetch: Fetch;
  readonly session: SessionManager;

  constructor(session: SessionManager, fetchImpl?: Fetch) {
    this.session = session;
    this.#fetch = fetchImpl ?? ((u, i) => globalThis.fetch(u, i));
  }

  /** One JSON request, never replayed; the answer of a past generation is returned as `stale`, with no effect on the session. */
  async request<T = undefined>(
    url: string,
    init: RequestInit = {},
    opts: RequestOptions<T> = {},
  ): Promise<ApiResult<T>> {
    const { schema } = opts;
    if (!schema) return this.#call(url, init, opts, () => Promise.resolve(undefined as T));
    return this.#call(url, init, opts, (res) => res.text()).then((r) => this.#decode(url, r, schema));
  }

  /** The same request by verb, for a call without header, signal or body of its own. */
  get<T = undefined>(url: string, schema?: ZodType<T>): Promise<ApiResult<T>> {
    return this.request(url, {}, schema ? { schema } : {});
  }
  delete<T = undefined>(url: string, schema?: ZodType<T>): Promise<ApiResult<T>> {
    return this.request(url, { method: "DELETE" }, schema ? { schema } : {});
  }
  readonly post = this.#sender("POST");
  readonly put = this.#sender("PUT");
  readonly patch = this.#sender("PATCH");
  #sender(method: string) {
    return <T = undefined>(url: string, json?: unknown, schema?: ZodType<T>): Promise<ApiResult<T>> =>
      this.request(url, { method }, { ...(json !== undefined && { json }), ...(schema && { schema }) });
  }

  /** Text body of the response (the error detail of a plain-text 4xx is in `error.raw`). */
  text(url: string, init: RequestInit = {}, opts: CallOptions = {}): Promise<ApiResult<string>> {
    return this.#call(url, init, opts, (res) => res.text());
  }

  /** Binary body of the response; the headers (`X-Mtime`, `Content-Range`…) are in the result's `headers`. */
  bytes(url: string, init: RequestInit = {}, opts: CallOptions = {}): Promise<ApiResult<Blob>> {
    return this.#call(url, init, opts, (res) => res.blob());
  }

  /** The `Response` itself, body unread, after the status and session checks (partial reading of a stream). */
  response(url: string, init: RequestInit = {}, opts: CallOptions = {}): Promise<ApiResult<Response>> {
    return this.#call(url, init, opts, (res) => Promise.resolve(res), false);
  }

  async #call<T>(
    url: string,
    init: RequestInit,
    opts: CallOptions,
    read: Reader<T>,
    checkAfter = true,
  ): Promise<ApiResult<T>> {
    const generation = this.session.generation;
    let res: Response;
    try {
      res = await this.#fetch(url, { credentials: "same-origin", ...this.#withBody(init, opts) });
    } catch (e) {
      return this.#thrown(e, generation);
    }
    noteServerTime(res.headers?.get("date"));
    if (!this.session.isCurrent(generation)) return { type: "stale" };
    if (res.status === 401 && !opts.ignore401) {
      this.session.signalExpiry(generation);
      return { type: "expired", status: 401 };
    }
    if (!res.ok) return this.#failure(url, res, generation);
    let value: T;
    try {
      value = await read(res);
    } catch (e) {
      return this.#thrown(e, generation);
    }
    if (checkAfter && !this.session.isCurrent(generation)) return { type: "stale" };
    return { type: "ok", status: res.status, value, headers: res.headers };
  }

  /** A fetch or body read that threw: stale once the session has changed, else an abort or a network loss. */
  #thrown(e: unknown, generation: number): ApiResult<never> {
    if (!this.session.isCurrent(generation)) return { type: "stale" };
    if (isAbortError(e)) return { type: "aborted" };
    return { type: "network", reason: e instanceof Error ? e.message : String(e) };
  }

  #withBody(init: RequestInit, opts: CallOptions): RequestInit {
    if (!("json" in opts)) return init;
    const headers = new Headers(init.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    return { ...init, headers, body: JSON.stringify(opts.json) };
  }

  /** Decodes the text read by `request`: unreadable JSON or off-schema is returned as `invalid` and logged (once a minute per route). */
  #decode<T>(url: string, r: ApiResult<string>, schema: ZodType<T>): ApiResult<T> {
    if (r.type !== "ok") return r;
    let raw: unknown;
    try {
      raw = JSON.parse(r.value);
    } catch (e) {
      log.warn(`[http] unreadable JSON from ${pathOf(url)}`, e);
      return { type: "invalid", status: r.status, reason: "unreadable JSON" };
    }
    const v = schema.safeParse(raw);
    if (!v.success) {
      log.warnThrottled(
        `http:schema:${pathOf(url)}`,
        `[http] response from ${pathOf(url)} does not match its schema`,
        v.error.message,
      );
      return { type: "invalid", status: r.status, reason: v.error.message };
    }
    return { type: "ok", status: r.status, value: v.data, headers: r.headers };
  }

  async #failure<T>(url: string, res: Response, generation: number): Promise<ApiResult<T>> {
    const text = await res.text().catch((e: unknown) => {
      log.debug(`[http] error body unreadable from ${pathOf(url)}`, e);
      return "";
    });
    if (!this.session.isCurrent(generation)) return { type: "stale" };
    log.warnThrottled(`http:${res.status}:${pathOf(url)}`, `[http] HTTP ${res.status} from ${pathOf(url)}`);
    const error = decodeError(text, res.headers.get("content-type"));
    if (res.status === 401) return { type: "rejected", status: 401, error };
    if (res.status === 403) {
      const mustChangePassword = error.detail === "must_change_password";
      if (mustChangePassword) this.session.requirePasswordChange();
      return { type: "forbidden", status: 403, error, mustChangePassword };
    }
    if (res.status === 409) return { type: "conflict", status: 409, error };
    if (res.status >= 500) return { type: "server", status: res.status, error };
    return { type: "rejected", status: res.status, error, headers: res.headers };
  }
}
