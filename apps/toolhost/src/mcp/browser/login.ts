// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/login.ts — `pw_login`: login with a secret attached to the conversation, whose value neither the model nor the sandbox ever sees; fixed order: fields checked without a value, secret chosen without a value and checked against the TLS of the session, then one isolated step of the service (page reloaded, substitute typed, submit, documents replaced), the host relay replacing the substitute by the value that the core resolves on the origin of the fields' frame. */
import { randomBytes } from "node:crypto";

import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { buildLocatorPayload, errPw } from "@elpis/browser";
import type { BrowserClient } from "@elpis/browser";
import type { ContexteAppel } from "@elpis/mcp-tools";

import type { ApplicableSecret } from "../../callback";
import { onPage } from "./call";
import type { ServicesBrowser } from "./call";
import { bindingLifetimeMs, bindToRelay, relayOf } from "./sandbox-service";
import { binding } from "./bindings";
import type { SessionBinding } from "./bindings";
import { applicables, conseilSecret, HORS_APPLICATION, refusSecret, resolutionDifferee } from "./secrets";
import type { pwLoginArgumentsSchema } from "./browser-arguments-schema";
import type { z } from "zod";

type LoginArgs = z.output<typeof pwLoginArgumentsSchema>;

/** Target keys that the service accepts for a login (never xpath). */
const TARGET_KEYS = [
  "ref",
  "by_role",
  "by_name",
  "by_text",
  "by_label",
  "by_placeholder",
  "by_test_id",
  "by_alt",
  "by_title",
  "by_css",
  "nth",
] as const;
const TARGETS = ["username_target", "password_target", "submit_target", "wait_for"] as const;
/** Budget of the login at the service (40 s), replacement of the documents and cap (62 s), plus a margin. */
const LOGIN_TIMEOUT_S = 75;
const TARGET_FIX =
  "Pass a semantic target (label=..., placeholder=..., role=...|name=..., text=..., test_id=..., alt=..., title=..., css=...) or a ref from pw_find, or leave it out to let the fields be detected.";

/** DSL target → keys of the service; `null` when it designates nothing usable for a login. */
function target(dsl: string): Dict | null {
  const [payload] = buildLocatorPayload({ target: dsl });
  const output: Dict = {};
  for (const k of TARGET_KEYS) if ((payload[k] ?? null) !== null) output[k] = payload[k];
  return Object.keys(output).length > 0 && !(Object.keys(output).length === 1 && "nth" in output)
    ? output
    : null;
}

/** A secret is allowed in the bound session unless it requires verified certificates and the session was opened without. */
function tlsRefusal(link: SessionBinding, s: Pick<ApplicableSecret, "name" | "tls">): Dict | null {
  if (s.tls !== "strict" || link.tls !== "insecure") return null;
  return refusSecret(
    "secret_scope_mismatch",
    `Secret '${s.name}' requires verified certificates, but this session was opened for secret '${link.secret}' with certificate checks off.`,
    `Open the login page in a session of its own with pw_session(action="start", url=..., secret="${s.name}"), then call pw_login there.`,
  );
}

/** The web-login secret of the login, without its value: the named one, else the only attached one that covers the origin of the frame (coded refusals otherwise). */
async function loginSecret(
  s: ServicesBrowser,
  origin: string,
  name: string | null,
): Promise<{ secret: ApplicableSecret } | { refus: Dict }> {
  const m = await applicables(s.secrets ?? null, origin, name);
  if (m === null) return { refus: HORS_APPLICATION };
  if ("refus" in m) return m;
  const web = m.valeur.filter((x) => x.kind === "web-login");
  const chosen = web[0];
  if (web.length > 1)
    return {
      refus: refusSecret(
        "secret_ambiguous",
        `Several attached secrets cover ${origin}: ${web.map((x) => x.name).join(", ")}.`,
        `Call pw_login again with secret="<name>", one of: ${web.map((x) => x.name).join(", ")}.`,
      ),
    };
  if (chosen !== undefined) return { secret: chosen };
  return {
    refus:
      name !== null && m.valeur.length
        ? refusSecret(
            "secret_type_mismatch",
            `Secret '${name}' is an http-auth secret: pw_login types web-login secrets only.`,
            "An http-auth secret is applied by pw_session(action='start', url=..., secret=...); pw_login needs a web-login secret.",
          )
        : refusSecret(
            "secret_not_attached",
            `No web-login secret attached to this conversation covers ${origin}.`,
          ),
  };
}

/** `pw_login`: check without a value, secret checked against the TLS of the bound session, then login through the relay; the model only takes over once the tabs that received the secret are replaced, the value is never returned. */
export function pwLogin(s: ServicesBrowser) {
  return async (a: LoginArgs, ctx: ContexteAppel): Promise<unknown> => {
    const sid = a.session_id.trim();
    if (!sid)
      return errPw("session_id_required", "", {
        message: "pw_login needs the session_id of a session opened for a secret.",
        fix: 'Open the login page with pw_session(action="start", url=...) on an origin of an attached secret.',
      });
    return onPage(ctx, s, sid, ({ client }) => login(s, client, a, sid));
  };
}

async function login(s: ServicesBrowser, client: BrowserClient, a: LoginArgs, sid: string): Promise<unknown> {
  const link = binding(client.owner, sid);
  if (link === undefined)
    return refusSecret(
      "secret_session_required",
      "This session was not opened for a vault secret by Elpis (no attached secret covered its start URL, or it was opened before a restart): pw_login needs the TLS policy of the secret's own session.",
      'Open the login page with pw_session(action="start", url=..., secret="<name>"), then call pw_login in that session.',
    );
  const requested = a.secret.trim() || null;
  const name = requested ?? (link.kind === "web-login" ? link.secret : null);
  const payload: Dict & { session_id: string } = { session_id: sid };
  for (const k of TARGETS) {
    const raw = a[k];
    if (!raw.trim()) continue;
    const c = target(raw);
    if (c === null)
      return refusSecret(
        "secret_target_required",
        `${k} does not designate an element a login can use.`,
        TARGET_FIX,
      );
    payload[k] = c;
  }
  const pre = await client.req("POST", "/login_precheck", { json: payload });
  if (!estDict(pre) || pre["ok"] !== true || typeof pre["frame_origin"] !== "string")
    return estDict(pre)
      ? conseilSecret(pre)
      : errPw("secret_login_failed", "", { message: "The login fields could not be checked." });
  const fields = Array.isArray(pre["fields"]) ? pre["fields"] : [];
  const choice = await loginSecret(s, pre["frame_origin"], name);
  if ("refus" in choice) return choice.refus;
  const refusal = tlsRefusal(link, choice.secret);
  if (refusal !== null) return refusal;
  return loginViaRelay(s, client, link, payload, fields, pre["frame_origin"], choice.secret);
}

/** Substitute used once: letters, digits, "." and "-", the same once encoded as a form, as JSON or as multipart. */
function placeholder(): string {
  return `Ep.${randomBytes(8).toString("hex")}-X`;
}

/** The service types a substitute; the host relay replaces it by the value (resolved at the last moment by the core) in the requests to the origins of the secret only, during the login; the value never enters the sandbox. */
async function loginViaRelay(
  s: ServicesBrowser,
  client: BrowserClient,
  link: SessionBinding,
  payload: Dict & { session_id: string },
  fields: unknown[],
  origin: string,
  secret: ApplicableSecret,
): Promise<unknown> {
  const { account } = link.relay;
  const relay = relayOf(account);
  const deferred = resolutionDifferee(s.secrets ?? null, "web-login", origin, secret.name);
  if (deferred === null) return HORS_APPLICATION;
  if (relay === null)
    return errPw("browser_sandbox_unavailable", "", {
      message: "The secret relay of your sandbox browser is not running.",
      fix: 'Open the login page again with pw_session(action="start", url=..., secret=...), then call pw_login.',
    });
  const sub = placeholder();
  const id = `login-${randomBytes(8).toString("hex")}`;
  bindToRelay(account, {
    id,
    nom: secret.name,
    kind: "web-login",
    origins: secret.origins.length ? secret.origins : [origin],
    tls: link.tls,
    placeholder: sub,
    durationMs: bindingLifetimeMs(),
    resoudre: deferred,
  });
  link.relay.ids.push(id);
  relay.arm(id, LOGIN_TIMEOUT_S * 1000);
  const raw = await client
    .req("POST", "/login", {
      json: {
        ...payload,
        secret_origin: origin,
        username_value: fields.includes("username") ? (secret.username ?? "") : "",
        password_value: fields.includes("password") ? sub : "",
      },
      timeout: LOGIN_TIMEOUT_S,
    })
    .catch((e: unknown) => {
      relay.disarm(id);
      throw e;
    });
  const report = relay.disarm(id);
  const advice = conseilSecret(raw);
  if (!estDict(advice)) return advice;
  if (fields.includes("password") && report.substitutions === 0 && advice["ok"] !== true)
    return errPw("secret_not_substituted", "", {
      message:
        report.refus > 0
          ? "The password was not sent to the secret's origin as typed (another origin, outside the login, or in the URL): the relay did not substitute it."
          : "The page never sent the typed password to the secret's origin (it may hash or encrypt it in the page): a vault login is not supported on this site from the sandbox browser.",
      fix: "Tell the user; do not retry on this page.",
      outcome: advice["outcome"] ?? null,
    });
  return client.finishAct({ ...advice, secret: secret.name }, payload.session_id, true, 25);
}
