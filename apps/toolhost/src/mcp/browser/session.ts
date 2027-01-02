// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/session.ts — `pw_session`: open (address guard; when an attached secret covers the origin, an ordinary session opened for it with the TLS of its policy and an applied `http-auth`, bound to that secret and resumed for it afterwards; ownership set by the tool), stop, state, list, cleanup; no credential is accepted nor kept. */
import { estDict, integerFromText } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { configFile } from "@elpis/config";
import { regionalTag } from "@elpis/i18n";
import { randomBytes } from "node:crypto";

import { errPw, exactOrigin, parseStartReply, pwOwner, recordPwSessionOwner } from "@elpis/browser";
import type { ContexteAppel } from "@elpis/mcp-tools";

import type { ApplicableSecret } from "../../callback";
import { sessionList, openCall, callUrlRefusal, pageRefusal } from "./call";
import type { Call, ServicesBrowser } from "./call";
import { bind, forget, forgetOwner, secretSession } from "./bindings";
import type { SessionBinding } from "./bindings";
import { bindingLifetimeMs, bindToRelay, forgetAtRelay } from "./sandbox-service";
import { applicables, HORS_APPLICATION, refusSecret, resolutionDifferee, SANS_IDENTIFIANT } from "./secrets";
import { bestEffortQuiet } from "../../best-effort";
import { keepState, savedState, STATE_DAYS } from "./saved-states";
import type { pwSessionArgumentsSchema } from "./browser-arguments-schema";
import type { z } from "zod";

type SessionArgs = z.output<typeof pwSessionArgumentsSchema>;

/** Secret that opens the session: named (`secret=`), else the only attached one that covers the origin (without value). */
interface SessionSecret {
  readonly secret: ApplicableSecret;
  readonly origin: string;
}

/** Service errors for a session that no longer exists. */
export const SESSION_GONE = new Set(["session_not_found", "session_expired"]);

/** `viewport="WxH"` → `{width, height}`, `null` when unreadable. */
function viewportSize(viewport: string): Dict | null {
  const v = viewport.toLowerCase();
  const i = v.indexOf("x");
  const width = i < 0 ? undefined : integerFromText(v.slice(0, i));
  const height = i < 0 ? undefined : integerFromText(v.slice(i + 1));
  return width === undefined || height === undefined ? null : { width, height };
}

/** Secret of the session to open on `url`: `secret=` checked by the core, else the only attached secret that covers the origin (several: `secret_ambiguous`); `null`: an ordinary session; an `http-auth` without user name is refused before any resolution. */
async function pickSessionSecret(
  s: ServicesBrowser,
  url: string,
  requested: string,
): Promise<{ refus: Dict } | { choice: SessionSecret | null; notice?: string }> {
  const name = requested.trim() || null;
  const origin = exactOrigin(url);
  if (!origin)
    return name === null
      ? { choice: null }
      : { refus: refusSecret("secret_scope_mismatch", "Secrets apply to http(s) origins only.") };
  const port = s.secrets ?? null;
  const r = await applicables(port, origin, name);
  if (r === null) return { choice: null };
  if ("refus" in r) {
    if (name !== null || r.refus["error"] !== "secret_unavailable") return r;
    return {
      choice: null,
      notice:
        "The vault did not answer: this session was not opened for a secret, pw_login cannot be used in it.",
    };
  }
  if (r.valeur.length > 1)
    return {
      refus: refusSecret(
        "secret_ambiguous",
        `Several attached secrets apply to ${origin}: ${r.valeur.map((x) => x.name).join(", ")}.`,
        `Start again with secret="<name>", one of: ${r.valeur.map((x) => x.name).join(", ")}.`,
      ),
    };
  const chosen = r.valeur[0];
  if (chosen === undefined) return { choice: null };
  if (chosen.kind === "http-auth" && !chosen.username)
    return {
      refus: refusSecret("secret_username_required", SANS_IDENTIFIANT(chosen.name), FIX_USERNAME),
    };
  return { choice: { secret: chosen, origin } };
}

const FIX_USERNAME =
  "Ask the user to add the user name of this secret in Settings › Secrets, then start again; never ask for it or for a password in the chat.";

/** Note attached to a session opened for a `web-login` secret. */
const loginNote = (name: string): string =>
  `Session opened for secret '${name}' (TLS of its policy): call pw_login(session_id, secret="${name}") on its login page; every other tool works as usual.`;

/** Options fixed at context creation: no effect on a resumed session. */
function creationOptions(a: SessionArgs): string[] {
  const names = [
    "record_har",
    "trace",
    "record_video",
    "device",
    "viewport",
    "locale",
    "timezone",
    "color_scheme",
  ] as const;
  return [...names.filter((k) => a[k]), ...(typeof a.touch === "boolean" ? ["touch"] : [])];
}

/** Session already opened by this owner for the same secret, origin and TLS: the address opens in it (no new session, no use of the secret); `null` when there is none or it is gone; with creation options, an unreadable or incomplete session list does not prove its absence: refusal, nothing opened. */
async function reuseSession(
  client: Call["client"],
  choice: SessionSecret,
  url: string,
  ignoredOptions: string[],
): Promise<Dict | null> {
  const sid = secretSession(client.owner, choice.secret.name, choice.origin, choice.secret.tls);
  if (sid === null) return null;
  if (ignoredOptions.length) {
    const live = await client.req("GET", "/sessions");
    if (estDict(live) && live["ok"] === false) return live;
    const list = sessionList(live);
    if (list?.sessions.some((x) => x.fields.session_id === sid))
      return errPw("session_options_need_new_session", "", {
        message: `The session already open for secret '${choice.secret.name}' is reused (one per secret): ${ignoredOptions.join(", ")} can only be set when a session is created, so they were NOT applied and nothing was opened.`,
        fix: `Close that session first (pw_session action='stop', session_id='${sid}') and start again with these options, or drop ${ignoredOptions.join(", ")} to open the url in a new tab of the existing session.`,
      });
    if (list === null || !list.complete)
      return errPw("invalid_response", "", {
        message: `The list of open browser sessions could not be read whole, so whether the session opened for secret '${choice.secret.name}' is still open is unknown: nothing was opened and ${ignoredOptions.join(", ")} were not applied.`,
        fix: `Retry; if this comes back, close that session first (pw_session action='stop', session_id='${sid}') and start again with these options.`,
      });
  }
  const r = await client.req("POST", "/action", { json: { session_id: sid, type: "goto", url } });
  if (estDict(r) && typeof r["error"] === "string" && SESSION_GONE.has(r["error"])) {
    forget(client.owner, sid);
    return null;
  }
  return {
    ...(estDict(r) ? r : {}),
    status: estDict(r) && r["ok"] === false ? r["status"] : "reused",
    session_id: sid,
    reused: true,
    tls: choice.secret.tls,
    secret: choice.secret.name,
    reuse_note: `The session already open for secret '${choice.secret.name}' was reused (one session per secret).`,
    ...(choice.secret.kind === "web-login" ? { secret_note: loginNote(choice.secret.name) } : {}),
  };
}

/** `start`: url required and allowed, session opened for the attached secret that covers the origin (TLS of its policy; `http-auth` applied to the context, no HAR nor trace), account group joined for an isolated child's quota, session owner set; the secret is bound to the host relay, which decrypts its origins and resolves the 401 challenges (an `http-auth` binding serves only this session, while it is active), so its value never enters the sandbox. */
async function startSession(a: SessionArgs, s: ServicesBrowser, call: Call): Promise<unknown> {
  const { client, username, scope } = call;
  const url = a.url;
  if (!(url || "").trim())
    return errPw("url_required", "", {
      message: "pw_session(action='start') requires url= — starting IS the navigation.",
      fix: "call pw_session(action='start', url='https://…'). An already-open session is reused and the url opens in a NEW TAB (pw_page action='tabs'/'tab_switch'). On a session you already have, pw_act(action='goto', url='https://…') navigates the current tab.",
    });
  const blocked = await callUrlRefusal(call, url);
  if (blocked !== null) return blocked;
  const state = a.load_state_id ? savedState(username, client.owner, a.load_state_id) : null;
  if (a.load_state_id && state === null)
    return errPw("state_not_found", "", {
      message: `No saved state '${a.load_state_id}' can be loaded for this account: nothing was opened.`,
      fix: `Pass the state_id that save_state returned (a state is kept ${STATE_DAYS} days), or start without load_state_id.`,
    });
  const vault = await pickSessionSecret(s, url, a.secret);
  if ("refus" in vault) return vault.refus;
  const choice = vault.choice;
  if (choice && (a.record_har || a.trace))
    return errPw("recording_with_credentials", "", {
      message: `Secret '${choice.secret.name}' is used in this session: a HAR or a trace would keep its session in clear.`,
      fix: "Start again without record_har and trace.",
    });
  if (choice !== null) {
    const resumed = await reuseSession(client, choice, url, creationOptions(a));
    if (resumed !== null) return resumed;
  }
  const tls = choice?.secret.tls ?? "strict";
  let link: SessionBinding | null = null;
  let serviceBinding: { key: string; origins: string[] } | null = null;
  if (choice !== null) {
    const origins = choice.secret.origins.length ? choice.secret.origins : [choice.origin];
    const deferred =
      choice.secret.kind === "http-auth"
        ? resolutionDifferee(s.secrets ?? null, "http-auth", choice.origin, choice.secret.name)
        : async () => null;
    if (deferred === null) return HORS_APPLICATION;
    const id = `${choice.secret.kind}-${randomBytes(8).toString("hex")}`;
    const bindingKey = choice.secret.kind === "http-auth" ? randomBytes(24).toString("hex") : null;
    if (
      !bindToRelay(username, {
        id,
        nom: choice.secret.name,
        kind: choice.secret.kind,
        origins,
        tls,
        placeholder: null,
        key: bindingKey,
        durationMs: bindingLifetimeMs(),
        resoudre: deferred,
      })
    )
      return errPw("browser_sandbox_unavailable", "", {
        message: "The secret relay of your sandbox browser is not running.",
        fix: "Retry pw_session(action='start', ...).",
      });
    link = {
      secret: choice.secret.name,
      kind: choice.secret.kind,
      origins,
      tls,
      subAgents: choice.secret.subagents,
      relay: { account: username, ids: [id] },
    };
    if (bindingKey !== null) serviceBinding = { key: bindingKey, origins: [...origins] };
  }
  const body: Dict = {
    url,
    record_har: a.record_har,
    owner: client.owner,
    ...(state === null ? {} : { storage_state: state }),
  };
  if (choice !== null) {
    body["tls"] = tls;
    if (serviceBinding !== null) body["relay_binding"] = serviceBinding;
  }
  if (a.device) body["device"] = a.device;
  if (a.viewport) {
    const f = viewportSize(a.viewport);
    if (f !== null) body["viewport"] = f;
  }
  body["default_locale"] = regionalTag(configFile().i18n.default_language);
  for (const k of ["locale", "timezone", "color_scheme"] as const) if (a[k]) body[k] = a[k];
  if (scope === "isolee") body["group"] = pwOwner(username);
  if (a.touch !== null) body["touch"] = a.touch;
  for (const k of ["isolated", "trace", "record_video"] as const)
    if (a[k] && !(k === "isolated" && scope === "compte-delegue")) body[k] = true;
  const started = parseStartReply(await client.req("POST", "/start", { json: body }));
  if (started === null) {
    if (link !== null) forgetAtRelay(username, link.relay.ids);
    return errPw("invalid_response", "", {
      message: "The browser service's reply to start could not be read, so no session was recorded for you.",
      fix: "Retry pw_session(action='start', ...).",
    });
  }
  const result = started.raw;
  const sid = started.fields.session_id;
  const isOpen = !started.fields.error && started.fields.ok !== false;
  if (sid && username && isOpen)
    await bestEffortQuiet("browser: recording the session owner", () => recordPwSessionOwner(sid, username));
  if (link !== null && isOpen && sid) {
    bind(client.owner, sid, link);
    result["secret"] = link.secret;
    if (link.kind === "web-login") result["secret_note"] = loginNote(link.secret);
  } else if (link !== null) forgetAtRelay(username, link.relay.ids);
  if (vault.notice && isOpen) result["secret_warning"] = vault.notice;
  return result;
}

/** Refusal for a child on the account's session: `stop` and `cleanup` would close the user's browser. */
function refuseAccountClose(action: string): Dict {
  return errPw("user_session_protected", "", {
    message: `pw_session(action='${action}') is not available to a sub-agent working in the user's own browser session: it would close the user's browser.`,
    fix: "Leave the session open: the harness does not close it either. Return your report.",
  });
}

/** `pw_session`: `start` does not check `session_id` (it finds the owner's instance), the other actions do. */
export function pwSession(s: ServicesBrowser) {
  return async (a: SessionArgs, ctx: ContexteAppel): Promise<unknown> => {
    const action = a.action;
    const opened = await openCall(ctx, s, action === "start" ? null : a.session_id);
    if (opened.refus !== null) return opened.refus;
    if (action === "start") {
      const r = await startSession(a, s, opened.appel);
      const id = estDict(r) ? r["session_id"] : null;
      return (typeof id === "string" && id !== "" ? await pageRefusal(opened.appel, id) : null) ?? r;
    }
    const { client } = opened.appel;
    if (
      opened.appel.scope === "compte-delegue" &&
      (action === "stop" || action === "cleanup" || action === "cleanup_own")
    )
      return refuseAccountClose(action);
    const sid = a.session_id;
    if (action === "stop") forget(client.owner, sid);
    if (action === "stop" || action === "trace_export")
      return client.req("POST", `/${action}`, { json: { session_id: sid } });
    if (action === "save_state") {
      const r = await client.req("POST", "/save_state", { json: { session_id: sid }, whole: true });
      if (estDict(r) && r["ok"] === false) return r;
      // Nothing of that reply goes to the model: it holds the cookies of the session.
      if (
        estDict(r) &&
        estDict(r["state"]) &&
        keepState(opened.appel.username, client.owner, sid, r["state"])
      )
        return { status: "saved", state_id: sid };
      return errPw("state_not_saved", "", {
        message: "The cookies and storage of this session could not be saved on the server.",
        fix: "Retry once; if it fails again, tell the user to ask their administrator.",
      });
    }
    if (action === "list") {
      const r = await client.req("GET", "/sessions");
      const f = a.url_filter.toLowerCase();
      const list = f ? sessionList(r) : null;
      if (list === null || !estDict(r)) return r;
      const kept = list.sessions
        .filter(({ fields }) => [fields.url, fields.origin ?? ""].some((t) => t.toLowerCase().includes(f)))
        .map((s) => s.raw);
      // A session that does not read is left out: `complete: false` says the list may lack it.
      return {
        ...r,
        sessions: kept,
        filtered_count: kept.length,
        ...(list.complete ? {} : { complete: false }),
      };
    }
    if (action === "cleanup" || (action === "cleanup_own" && opened.appel.scope === "isolee"))
      forgetOwner(client.owner);
    if (action === "cleanup") return client.req("POST", "/cleanup");
    if (action === "cleanup_own")
      return opened.appel.scope === "isolee"
        ? client.req("POST", "/cleanup")
        : errPw("not_a_subagent", "", {
            message:
              "pw_session(action='cleanup_own') closes the private sessions of a sub-agent: it is reserved to the harness.",
            fix: "use action='cleanup' to close your own sessions.",
          });
    if (action === "health") return client.req("GET", "/health");
    return errPw(
      `unknown action ${JSON.stringify(action)}`,
      "use: start|stop|save_state|list|cleanup|health",
    );
  };
}
