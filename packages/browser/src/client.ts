// SPDX-License-Identifier: MIT
/** packages/browser/src/client.ts — client of the browser service: owner imposed on each request, error envelopes, results cut to size, DSL of the targets. */
import { estDict, safeSlice, integerFromText, stringifyExactInts, trimChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { envInt } from "@elpis/config";
import { clipText, err } from "@elpis/mcp-tools";

import { serviceRequest } from "./mode";
import {
  parseInspection,
  parsePageState,
  parseScreenshotReply,
  parseServiceError,
} from "./service-reply-schema";
import type { BrowserService } from "./mode";
import { getPwSessionOwner } from "./session";
import { warnNameOnly } from "./trace";

/** Route of the application that relays a PNG image of the service. */
const SCREENSHOT_URL_PREFIX = "/api/playwright/screenshot/";
const SLUG = /[^a-z0-9]+/gu;

const ANSI = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`, "gu");

/** Text without ANSI sequences (coloured call logs of Playwright). */
export function withoutAnsi(text: string): string {
  return text.replace(ANSI, "");
}

// Messages that carry a piece of data (action, condition, time): a fixed code in place of the slug.
const CODES_MESSAGE: readonly (readonly [RegExp, string])[] = [
  [/^unknown action\b|^action=.* unknown$/u, "unknown_action"],
  [/^condition=.* unknown$/u, "unknown_condition"],
  [/^Timeout \(/u, "timeout"],
  [/^Playwright error \(\d+\)$/u, "service_error"],
  [/^target or selector required/u, "target_required"],
  [/^session_id required/u, "session_id_required"],
  [/^ax memory query failed/u, "ax_memory_error"],
];

/** Code of an error: a clean code is kept, a known pattern (message with data), else the slug of the fixed message. */
export function browserCode(msg: string): string {
  if (/^[a-z][a-z0-9_]{0,39}$/u.test(msg)) return msg;
  for (const [pattern, code] of CODES_MESSAGE) if (pattern.test(msg)) return code;
  const slug = trimChars(msg.toLowerCase().replace(SLUG, "_"), "_").slice(0, 40);
  return slug || "browser_error";
}

/** `_err`: stable code (`browserCode`, deliberately distinct from the slug for data-carrying messages), ANSI-free message, fix hint. */
export function errPw(
  msg: string,
  hint: string | null = "",
  options: { code?: string; message?: string; fix?: string | null; [key: string]: unknown } = {},
): Dict {
  const { code, message, fix, ...context } = options;
  const hintedFix = (fix ? fix : hint) || null;
  return err(code || browserCode(msg), withoutAnsi(message || msg), { ...context, fix: hintedFix });
}

/** Fields of a service error outside the envelope (suggestions, candidates, options…), without the envelope's own keys. */
function serviceContext(c: Record<string, unknown>): Dict {
  const out: Dict = {};
  for (const [k, v] of Object.entries(c))
    if (!["error", "code", "fix", "message", "ok", "status", "owner", "tab_hint"].includes(k)) out[k] = v;
  return out;
}

/** `PLAYWRIGHT_RESULT_BUDGET` read at each call: 24,000 by default, 4,000 at least; an unreadable value is ignored with a warning. */
export function resultBudget(): number {
  return Math.max(4000, envInt(process.env, "PLAYWRIGHT_RESULT_BUDGET") ?? 24000);
}

/** Length of the result as JSON text, or `null` with a warning. */
function jsonLength(obj: unknown): number | null {
  try {
    return JSON.stringify(obj).length;
  } catch (e) {
    warnNameOnly("[browser] result length not measured", e);
    return null;
  }
}

/** Nothing when the result fits the budget; else text fields cut (12 levels deep), then a partial envelope beyond the double. */
export function clipResult(obj: unknown, strCap = 2000): unknown {
  const budget = resultBudget();
  const n = jsonLength(obj);
  if (n === null || n <= budget) return obj;
  const walk = (o: unknown, depth: number): unknown => {
    if (depth > 12) return o;
    if (typeof o === "string") return o.length > strCap ? clipText(o, strCap, { label: "field" }) : o;
    if (estDict(o)) {
      return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, walk(v, depth + 1)]));
    }
    if (Array.isArray(o)) return o.map((v) => walk(v, depth + 1));
    return o;
  };
  const clip = walk(obj, 0);
  const m = jsonLength(clip);
  if (m !== null && m > budget * 2)
    return {
      ok: true,
      _truncated: true,
      note: "page result too large even after clipping — use level='lite', viewport_only=True, or a narrower selector/target",
      partial: safeSlice(JSON.stringify(clip), 0, budget),
    };
  return clip;
}

/** `_avec_proprietaire`, but ENFORCED: `owner` always overrides the one of a caller. */
export function withOwner(
  owner: string,
  body: unknown,
  params: Dict | null,
  method: string,
): [unknown, Dict | null] {
  if (!owner) return [body, params];
  if (method === "GET") return [body, { ...(params ?? {}), owner }];
  if (body === null || body === undefined || estDict(body)) return [{ ...(body ?? {}), owner }, params];
  return [body, params];
}

/** Active tab that the service repeats on an error (`tab_hint`): completed message, active tab and number of tabs; else `{}`. */
export function tabReminder(c: Dict, message: string): Dict {
  if (typeof c["tab_hint"] !== "string" || !c["tab_hint"]) return {};
  return {
    message: `${message} [${c["tab_hint"]}]`,
    active_tab: c["active_tab"] ?? null,
    total_tabs: c["total_tabs"] ?? null,
  };
}

/** A session that is unknown or belongs to another account is refused (the service checks the owner again). */
export async function foreignSessionRefusal(sessionId: unknown, username: string): Promise<Dict | null> {
  if (sessionId === undefined || sessionId === null || sessionId === "") return null;
  let sessionOwner: string | null = null;
  if (typeof sessionId === "string")
    try {
      sessionOwner = await getPwSessionOwner(sessionId);
    } catch (e) {
      warnNameOnly("[browser] session owner lookup failed, session refused", e);
    }
  if (sessionOwner !== null && sessionOwner === username) return null;
  return errPw("not_your_session", "", {
    message:
      sessionOwner === null
        ? "unknown browser session for this account"
        : "this browser session belongs to another user",
    fix: "pw_session(action='start', url=…) opens (or finds) your own",
  });
}

/** JSON body of a service reply; `undefined` (with a warning) when it is not JSON. */
function decodeBody(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (e) {
    warnNameOnly("[browser] response body is not JSON", e);
    return undefined;
  }
}

/** Query of a GET: form encoding, a list gives one pair per item, `null` and absent values are left out; a value is text, a number or a boolean. */
export function encoderParams(params: Dict | null): string {
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {}))
    for (const x of Array.isArray(v) ? v : [v]) {
      if (x === null || x === undefined) continue;
      if (typeof x !== "string" && typeof x !== "number" && typeof x !== "boolean")
        throw new TypeError(`query parameter ${k} is not text, a number or a boolean`);
      query.append(k, String(x));
    }
  return query.toString();
}

export interface BrowserClientOptions {
  /** Owner sent with each request (`pw_owner` of the account); required. */
  owner: string;
  /** `PLAYWRIGHT_TIMEOUT` in seconds, 10 by default. */
  delaiS?: number;
  /** Service of the account's sandbox given by `browserService`, reached through its socket. */
  service: BrowserService;
  /** Step images asked of the service (setting of the account, `_meta.web_captures`). */
  captures?: boolean;
  /** Vision of the turn's model (`_meta.vision`): reduced image asked of the requests that want it. */
  vision?: boolean;
}

export interface RequestOptions {
  json?: unknown;
  params?: Dict | null;
  timeout?: number | null;
  /** Side request of a tool (joined page, current address): never a step image. */
  auxiliary?: boolean;
  /** Request that wants the vision image (`pw_page inspect`). */
  vision?: boolean;
  /** Reply for the host, not for the model: not cut to the result budget. */
  whole?: boolean;
}

/** Image headers from the tool host to the service: the only source of its step and vision images. */
const CAPTURES_HEADER = "x-elpis-captures";
const VISION_HEADER = "x-elpis-vision";

export type Failure = { genre: "connexion" | "delai" | "autre"; message: string };

const TIMEOUT_CODES: ReadonlySet<string> = new Set(["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);
// Connection failures: system errors, undici sockets, name resolution, certificates; the rest is told by its message.
const CONNECTION_CODES: ReadonlySet<string> = new Set([
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_CLOSED",
  "ERR_SOCKET_CONNECTION_TIMEOUT",
]);
const CONNECTION_CODE_PATTERN =
  /^(E(?!RR_)[A-Z_]+|ERR_(TLS|SSL)_[A-Z_]+|CERT_[A-Z_]+|UNABLE_TO_[A-Z_]+|(DEPTH_ZERO_)?SELF_SIGNED_[A-Z_]+)$/u;

/** An undici failure by kind: read timeout, connection impossible ("service absent"), other. */
export function classifyError(e: unknown): Failure {
  const code = (e as { code?: unknown } | null)?.code;
  const message = e instanceof Error ? e.message : String(e);
  if (typeof code === "string" && TIMEOUT_CODES.has(code)) return { genre: "delai", message };
  if (typeof code === "string" && (CONNECTION_CODE_PATTERN.test(code) || CONNECTION_CODES.has(code)))
    return { genre: "connexion", message };
  return { genre: "autre", message };
}

/** Client of a tool call: the owner is set when it is built and added to each request. */
export class BrowserClient {
  readonly owner: string;
  readonly delaiS: number;
  /** Service of the account's sandbox. */
  readonly service: BrowserService;
  readonly captures: boolean;
  readonly vision: boolean;

  constructor(o: BrowserClientOptions) {
    if (!o.owner) throw new Error("browser service client without an owner");
    this.owner = o.owner;
    this.service = o.service;
    this.delaiS = o.delaiS ?? envInt(process.env, "PLAYWRIGHT_TIMEOUT") ?? 10;
    this.captures = o.captures === true;
    this.vision = o.vision === true;
  }

  /** Headers of a request: JSON, step images (except a side request), vision (a request that wants it). */
  private entetes(o: RequestOptions, json: boolean): Record<string, string> {
    const e: Record<string, string> = json ? { "content-type": "application/json" } : {};
    if (this.captures && o.auxiliary !== true) e[CAPTURES_HEADER] = "1";
    if (this.vision && o.vision === true) e[VISION_HEADER] = "1";
    return e;
  }

  /** One request to the service: status and text, or the failure by kind (connection, timeout, other). */
  private async send(
    method: string,
    endpoint: string,
    o: RequestOptions,
  ): Promise<{ status: number; texte: string } | Failure> {
    const t = o.timeout ?? this.delaiS;
    const [body, params] = withOwner(this.owner, o.json ?? null, o.params ?? null, method);
    let path: string;
    let payload: string | undefined;
    try {
      const query = method === "GET" ? encoderParams(params) : "";
      path = `${endpoint}${query ? `?${query}` : ""}`;
      if (method !== "GET" && body !== null) payload = stringifyExactInts(body);
    } catch (e) {
      return { genre: "autre", message: e instanceof Error ? e.message : String(e) };
    }
    if (!(t > 0))
      return {
        genre: "autre",
        message: `Attempted to set connect timeout to ${t}, but the timeout cannot be set to a value less than or equal to 0.`,
      };
    try {
      const r = await serviceRequest(this.service, path, {
        methode: method === "GET" ? "GET" : "POST",
        entetes: this.entetes(o, payload !== undefined),
        ...(payload === undefined ? {} : { corps: payload }),
        delaiMs: t * 1000,
      });
      return { status: r.statut, texte: r.corps.toString("utf8") };
    } catch (e) {
      return classifyError(e);
    }
  }

  /** `_req`: trimmed JSON result, or error envelope (410, the service's stable code at any status, other status, missing service, timeout). */
  async req(method: string, endpoint: string, o: RequestOptions = {}): Promise<unknown> {
    const t = o.timeout ?? this.delaiS;
    const r = await this.send(method, endpoint, o);
    if ("genre" in r) {
      if (r.genre === "connexion")
        return errPw("browser_service_unreachable", "", {
          message: "The browser service of your sandbox did not answer.",
          fix: "Retry: the next pw_* call starts it again. If it keeps failing, tell the user to ask their administrator.",
        });
      if (r.genre === "delai")
        return errPw(
          `Timeout (${t}s)`,
          'no answer in time, but the action may have been performed: check the page (pw_page action="inspect", pw_expect) before you retry it',
        );
      return errPw(r.message, "", { code: "browser_error" });
    }
    if (r.status === 410) return errPw("Session expired", "reopen with pw_session(action='start')");
    if (r.status !== 200) {
      const decoded = decodeBody(r.texte);
      const c = decoded === undefined ? null : parseServiceError(decoded);
      const msg = c !== null && c.fields.error !== "" ? c.fields.error : null;
      const tab =
        c !== null && msg
          ? tabReminder(
              {
                tab_hint: c.fields.tab_hint,
                active_tab: c.raw["active_tab"],
                total_tabs: c.raw["total_tabs"],
              },
              msg,
            )
          : {};
      // Coded error of the service (any status): its code, message, context (suggestions, candidates…) and active tab.
      if (c !== null && msg && c.fields.code)
        return errPw(c.fields.code, "", {
          message: msg,
          fix: c.fields.fix ?? "",
          ...serviceContext(c.raw),
          ...tab,
        });
      if (r.status === 404) return errPw("Session not found", "start one with pw_session(action='start')");
      return errPw(msg || `Playwright error (${r.status})`, msg ? null : safeSlice(r.texte, 0, 500) || null, {
        code: "service_error",
        ...tab,
      });
    }
    try {
      const reply: unknown = JSON.parse(r.texte);
      return o.whole === true ? reply : clipResult(reply);
    } catch (e) {
      return errPw(e instanceof Error ? e.message : String(e), "", { code: "invalid_response" });
    }
  }

  /** `[status, body]` without an envelope (408 "not yet" told from an error); -1 on a transport failure. */
  async reqStatus(method: string, endpoint: string, o: RequestOptions = {}): Promise<[number, Dict]> {
    const r = await this.send(method, endpoint, o);
    if ("genre" in r) {
      if (r.genre === "connexion") return [-1, { error: "connection_refused" }];
      if (r.genre === "delai") return [-1, { error: "client_timeout" }];
      return [-1, { error: r.message }];
    }
    try {
      const body: unknown = JSON.parse(r.texte);
      return [r.status, estDict(body) ? body : { value: body }];
    } catch (e) {
      warnNameOnly("[browser] service response is not JSON", e);
      return [r.status, { error: safeSlice(r.texte || "", 0, 500) }];
    }
  }

  /** Light snapshot of the page joined to the result of a successful action (a bonus: it never fails it). */
  async finishAct(result: unknown, sessionId: string, observe: boolean, maxItems = 25): Promise<unknown> {
    const before = observe ? parsePageState(result) : null;
    if (before !== null && !before.fields.error) {
      try {
        const snap = await this.req("GET", "/smart_inspect", {
          params: {
            session_id: sessionId,
            level: "lite",
            viewport_only: "true",
            max_items: clampItems(maxItems, 25),
          },
          auxiliary: true,
        });
        const after = parsePageState(snap);
        if (after !== null && !after.fields.error) result = { ...before.raw, page_after: snap };
      } catch (e) {
        warnNameOnly("[browser] page observation after the action failed, result kept", e);
      }
    }
    return clipResult(result);
  }

  /** Address of the session's page (`""`: the service gives none), and the error it answered instead. */
  async currentPage(sessionId: string): Promise<{ url: string; error: Dict | null }> {
    const r = await this.req("GET", "/url", { params: { session_id: sessionId }, auxiliary: true });
    const state = parsePageState(r);
    return { url: state?.fields.url ?? "", error: state?.fields.error ? state.raw : null };
  }

  async axGetCurrentUrl(sessionId: string): Promise<string> {
    return (await this.currentPage(sessionId)).url;
  }
}

/** Keys of the target DSL (`role=button|name=Login`). */
export const DSL_KEYS: ReadonlySet<string> = new Set([
  "role",
  "name",
  "text",
  "label",
  "placeholder",
  "test_id",
  "css",
  "xpath",
  "ref",
  "alt",
  "title",
  "nth",
]);

/** A `|` that separates two keys of the DSL: not escaped and followed by a known key then `=` (elsewhere it stays in the value). */
const SEPARATEUR_DSL = new RegExp(String.raw`(?<!\\)\|(?=\s*(?:${[...DSL_KEYS].join("|")})\s*=)`, "giu");

/** Value put in a DSL target: a `|` that would announce a key there is escaped (`\|`). */
export function escapeDsl(value: string): string {
  return value.replace(SEPARATEUR_DSL, "\\|");
}

/** The first `=` separates, keys trimmed and lower case, values kept as they are (`\|` gives `|`), `nth` an integer; a `|` only cuts the target in front of `key=`. */
export function parseTargetDsl(target: string): Dict {
  if (!target) return {};
  const out: Dict = {};
  for (const chunk of target.split(SEPARATEUR_DSL)) {
    const i = chunk.indexOf("=");
    if (i < 0) continue;
    const k = chunk.slice(0, i).trim().toLowerCase();
    const v = chunk.slice(i + 1).replace(/\\\|/gu, "|");
    if (!DSL_KEYS.has(k)) continue;
    if (k !== "nth") out[k] = v;
    else {
      const n = integerFromText(v);
      if (n !== undefined) out[k] = n;
    }
  }
  return out;
}

/** One Playwright selector (ref, test_id, css, xpath, label, placeholder, text, name), else `""`. */
export function dslToSelector(target: string): string {
  const d = parseTargetDsl(target);
  const v = (k: string): string => {
    const x = d[k];
    return typeof x === "string" ? x : "";
  };
  if (v("ref")) return `ref:${v("ref")}`;
  if (v("test_id")) return `[data-testid="${v("test_id")}"]`;
  if (v("css")) return v("css");
  if (v("xpath")) return `xpath=${v("xpath")}`;
  if (v("label")) return `label=${v("label")}`;
  if (v("placeholder")) return `placeholder=${v("placeholder")}`;
  if (v("text")) return v("text");
  if (v("name")) return v("name");
  return "";
}

/** `{wait_after: integer}` when possible, else the raw value, `{}` when empty. */
export function waitPayload(waitAfter: string): Dict {
  if (waitAfter === "") return {};
  return { wait_after: integerFromText(waitAfter) ?? waitAfter };
}

/** Integer held in [1, 200], the default value when it cannot be read. */
export function clampItems(n: number, fallback = 25): number {
  return Number.isFinite(n) ? Math.max(1, Math.min(Math.trunc(n), 200)) : fallback;
}

/** Stable shape of `pw_page(action='screenshot')` (file, address in the application, step); an error goes through as it is. */
export function screenshotResult(r: unknown, o: { fullPage?: boolean; target?: string } = {}): unknown {
  const outcome = parsePageState(r);
  if (outcome?.fields.error) return r;
  const reply = outcome === null ? null : parseScreenshotReply(r);
  if (reply === null)
    return errPw("invalid_response", "", {
      message: "The browser service sent a screenshot reply that could not be read.",
    });
  const file = reply.fields.screenshot ?? null;
  const out: Dict = {
    ok: true,
    action: "screenshot",
    screenshot: file,
    screenshot_url: file ? SCREENSHOT_URL_PREFIX + file : null,
    full_page: o.fullPage ?? false,
  };
  if (o.target) out["target"] = o.target;
  if (reply.fields.screenshot_step !== undefined) out["screenshot_step"] = reply.fields.screenshot_step;
  return out;
}

export interface TargetLocator {
  role?: string;
  name?: string;
  text?: string;
  label?: string;
  placeholder?: string;
  test_id?: string;
  css?: string;
  xpath?: string;
  alt?: string;
  title?: string;
  ref?: string;
  nth?: unknown;
  max?: unknown;
  target?: string;
}

/** The DSL wins over the separate fields; `by_*` body and resolved fields (AX memory). */
export function buildLocatorPayload(o: TargetLocator = {}): [Dict, Dict] {
  const dsl = parseTargetDsl(o.target ?? "");
  const taken = (k: keyof TargetLocator, fallback: unknown): unknown =>
    Object.hasOwn(dsl, k) ? dsl[k] : fallback;
  const r: Record<string, string> = {};
  for (const k of [
    "role",
    "name",
    "text",
    "label",
    "placeholder",
    "test_id",
    "css",
    "xpath",
    "alt",
    "title",
    "ref",
  ] as const) {
    const v = taken(k, o[k] ?? "");
    r[k] = typeof v === "string" ? v : "";
  }
  const nth = taken("nth", o.nth ?? -1);
  const orNull = (v: string | undefined): string | null => (v ? v : null);
  const positiveInteger =
    typeof nth === "boolean" ||
    ((typeof nth === "number" || typeof nth === "bigint") && Number.isInteger(Number(nth)) && nth >= 0);
  const payload: Dict = {
    by_role: orNull(r["role"]),
    by_name: orNull(r["name"]),
    by_text: orNull(r["text"]),
    by_label: orNull(r["label"]),
    by_placeholder: orNull(r["placeholder"]),
    by_test_id: orNull(r["test_id"]),
    by_css: orNull(r["css"]),
    by_xpath: orNull(r["xpath"]),
    by_alt: orNull(r["alt"]),
    by_title: orNull(r["title"]),
    ref: orNull(r["ref"]),
    nth: positiveInteger ? nth : null,
    max: o.max ?? 5,
  };
  const resolved: Dict = {
    role: r["role"],
    name: r["name"],
    text: r["text"],
    label: r["label"],
    placeholder: r["placeholder"],
    test_id: r["test_id"],
    css: r["css"],
    xpath: r["xpath"],
    ref: r["ref"],
    nth,
  };
  return [payload, resolved];
}

/** First non-empty text synonym, trimmed. */
export function first(...candidates: unknown[]): string {
  for (const c of candidates) if (typeof c === "string" && c.trim()) return c.trim();
  return "";
}

/** First non-empty text synonym, NOT trimmed (what is typed can end with a space). */
export function mergeValue(...candidates: unknown[]): string {
  for (const c of candidates) if (typeof c === "string" && c !== "") return c;
  return "";
}

/** `target` (DSL) wins; a raw CSS `selector` becomes `css=…`, a `selector` already in DSL stays as it is. */
export function mergeTarget(target: string, selector: string): string {
  const t = (target || "").trim();
  if (t) return t;
  const s = (selector || "").trim();
  if (!s) return "";
  return Object.keys(parseTargetDsl(s)).length ? s : `css=${s}`;
}

/** DSL → flat `by_*` fields (absent = `null`). */
export function dslToByKw(target: string): Dict {
  const d = parseTargetDsl(target);
  const v = (k: string): unknown => (Object.hasOwn(d, k) ? d[k] : null);
  return {
    by_role: v("role"),
    by_name: v("name"),
    by_text: v("text"),
    by_label: v("label"),
    by_placeholder: v("placeholder"),
    by_test_id: v("test_id"),
    by_css: v("css"),
    by_xpath: v("xpath"),
    by_alt: v("alt"),
    by_title: v("title"),
    ref: v("ref"),
    nth: v("nth"),
  };
}

/** The `{role, name}` nodes an inspection shows; `complete` is false when an item of the page could not be read, so that its absence proves nothing. */
export interface InspectedNodes {
  readonly nodes: { role: string; name: string }[];
  readonly complete: boolean;
}

/** `_ax_extract_nodes_from_inspect`: the nodes of the interactive elements of an inspection (the role, else the type; the name, else the text); `null` when the reply cannot be read, which is not "the page has no node". */
export function axExtractNodesFromInspect(inspection: unknown): InspectedNodes | null {
  const parsed = parseInspection(inspection);
  if (parsed === null) return null;
  const nodes: { role: string; name: string }[] = [];
  for (const e of parsed.items) {
    const role = e.role || e.type;
    if (role) nodes.push({ role, name: e.name || e.text });
  }
  return { nodes, complete: parsed.complete };
}
