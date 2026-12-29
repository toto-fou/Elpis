// SPDX-License-Identifier: MIT
/** services/browser/src/routes/login.ts — /login_precheck and /login: login with a secret of the vault that the model never sees (isolated session, typed by the service, judged outcome, documents replaced). */
import { secretForms } from "@elpis/security/secrets";
import type { Application, Request, Response } from "express";
import type { Frame, Locator, Page, Route } from "playwright";
import type { ServiceContext, Session } from "../context.ts";
import { urlRefusal } from "../url_guard.ts";
import { wireTab } from "../events.ts";
import { ACTION_TIMEOUT_MS, NOT_FOUND_GRACE_MS, targetFromParams } from "../locator.ts";
import { interceptors } from "../request.ts";
import { withoutAnsi } from "../result_util.ts";
import type { TargetParams } from "../result_util.ts";
import {
  requestBody,
  pickVisible,
  checkField,
  checkHandle,
  describeField,
  detectFields,
  secretError,
  originOf,
  purgeText,
  fillField,
  requestCarriesSecret,
  checkDefaultButton,
  checkForm,
  clearField,
} from "../secret_util.ts";
import type { FieldDescription, SecretError, Handle } from "../secret_util.ts";
import { closeSession } from "../sessions.ts";
import { tolerated } from "../best-effort.ts";

type Field = "username" | "password";

/** Target of a login field, of the submit button or of wait_for: a ref of pw_find or by_*, and the rank among its matches. */
interface LoginTarget {
  ref?: string;
  by_role?: string;
  by_name?: string;
  by_text?: string;
  by_label?: string;
  by_placeholder?: string;
  by_test_id?: string;
  by_alt?: string;
  by_title?: string;
  by_css?: string;
  nth?: number;
}

/** Body of /login_precheck and /login (origin and values of the secret: /login only). */
interface LoginBody {
  username_target?: LoginTarget;
  password_target?: LoginTarget;
  submit_target?: LoginTarget;
  wait_for?: LoginTarget;
  timeout?: number;
  secret_origin?: string;
  username_value?: string;
  password_value?: string;
}

/** Candidates of a login target. */
interface LoginCandidates {
  candidates: Locator;
  nth: number | null | undefined;
  params: TargetParams;
}

/** Login checked without values: fields and their origins, submit button, target of wait_for, handles to release. */
interface PrepLogin {
  handles: Handle[];
  fields: Partial<Record<Field, Handle>>;
  origins: Partial<Record<Field, string>>;
  detected: Field[];
  submit: Handle | null;
  origin: string | null;
  timeout: number;
  cw: LoginCandidates | null;
}

/** Error caught during a login (coded by secretError, or thrown by Playwright). */
type CaughtError = Partial<SecretError> | null | undefined;

/** HTTP status and body of a login reply. */
interface LoginOutcome {
  status: number;
  corps: Record<string, unknown>;
}

/** Documents that received the secret: replaced, closed, or session closed. */
interface ReplacementReport {
  replaced: number;
  closedCount: number;
  sessionClosed: boolean;
}

/** Network state of a login, shared by the network guard and the watch of its outcome. */
export interface GuardState {
  navigated: boolean;
  inFlight: number;
  answered: number;
  blockedCount: number;
  cutCount: number;
  typing: boolean;
}

/** Outcome of a submit. */
type IssueLogin =
  | "no_change"
  | "navigated"
  | "wait_for"
  | "field_gone"
  | "form_invalid"
  | "login_form_shown_again"
  | "wait_for_missing";

/** What loginIssue watches after the submit. */
interface OutcomeWatch {
  fin: number;
  opened: Page[];
  state: GuardState;
  withSecret: boolean;
  secretOrigin: string | null;
}

// The model never types a secret: /login_precheck checks the fields without a value; /login, alone on its session (any other route answers 409 secret_login_busy), isolates it, reloads the page from the network, types, submits, judges the outcome and replaces the documents that received the secret.
const BUDGET_LOGIN_MS = 40_000;
// Wait for a reaction of the page after the submit (navigation, field removed), except when the request that carries the password is still in flight.
const REACTION_LOGIN_MS = 15_000;
const POST_BUDGET_MS = 15_000;
// Absolute cap of a login from the arrival of the call, post-processing included.
const LOGIN_CEILING_MS = 62_000;
const CLOSE_MS = 4000;
const LOGIN_TARGET_KEYS = [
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
] as const;
const VISIBLE_PASSWORD = "input[type=password i]:not([autocomplete~=new-password i])";
const withTimeout = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([
    promise,
    new Promise<never>((_, rej) =>
      setTimeout(() => rej(Object.assign(new Error("timeout"), { name: "TimeoutError" })), ms),
    ),
  ]);

// Candidates of a login target (ref or by_*); null without a target, secret_target_required when it designates nothing.
async function loginCandidates(
  ctx: ServiceContext,
  req: Request<LoginBody>,
  t: LoginTarget | undefined,
  what: string,
): Promise<LoginCandidates | null> {
  if (!t || typeof t !== "object" || Array.isArray(t)) return null;
  const params: TargetParams = {};
  for (const k of LOGIN_TARGET_KEYS) if (t[k] !== undefined && t[k] !== null && t[k] !== "") params[k] = t[k];
  if (!Object.keys(params).length) return null;
  const c = await targetFromParams(ctx, req.session!.page, params, req.sessionId!, NOT_FOUND_GRACE_MS);
  if (!c) throw secretError("secret_target_required", `${what} matches nothing on this page.`, 400);
  const nth =
    Number.isInteger(t.nth) && t.nth! >= 0 && !String(params.ref || "").includes("#") ? t.nth : null;
  return { candidates: c.list || c.loc, nth, params };
}

async function releaseLogin(p: PrepLogin | null) {
  if (p) for (const h of p.handles) await h.dispose().catch(tolerated("connexion.dispose"));
}

// Fields (targets or detected), forms, button and origin checked without a value; `values` (login) limits the detection to the fields to fill.
async function prepareLogin(
  ctx: ServiceContext,
  req: Request<LoginBody>,
  { fin = Infinity, values = null }: { fin?: number; values?: Record<Field, string> | null } = {},
): Promise<PrepLogin> {
  const b = req.body;
  const timeout = Math.max(
    500,
    Math.min(Number(b.timeout) || ACTION_TIMEOUT_MS, ACTION_TIMEOUT_MS * 2, fin - Date.now()),
  );
  const p: PrepLogin = {
    handles: [],
    fields: {},
    origins: {},
    detected: [],
    submit: null,
    origin: null,
    timeout,
    cw: null,
  };
  try {
    const auto: Field[] = [];
    for (const field of ["username", "password"] as const) {
      const c = await loginCandidates(ctx, req, b[`${field}_target` as const], `${field}_target`);
      if (c && values && !values[field])
        throw secretError(
          "secret_target_required",
          `${field}_target is given but no ${field} value comes with it.`,
          400,
        );
      if (c) {
        const r = await checkField(c.candidates, { field, timeout, nth: c.nth });
        p.handles.push(r.h);
        p.fields[field] = r.h;
        p.origins[field] = r.origin;
      } else if (!values || values[field]) auto.push(field);
    }
    if (auto.length) {
      const d = await detectFields(req.session!.page, { fields: auto, timeout });
      for (const field of auto) if (d[field]) p.handles.push(d[field]);
      for (const field of auto) {
        if (!d[field]) continue;
        p.origins[field] = await checkHandle(d[field], field);
        p.fields[field] = d[field];
        p.detected.push(field);
      }
    }
    if (!Object.keys(p.fields).length)
      throw secretError("secret_target_required", "No login field found on this page.", 400, {
        fix: "Pass username_target and/or password_target (label, placeholder, role and name, or a ref from pw_find).",
      });
    const origins = new Set(Object.values(p.origins));
    if (origins.size > 1)
      throw secretError(
        "secret_scope_mismatch",
        `The login fields are in frames of different origins (${[...origins].join(", ")}): refused.`,
        403,
      );
    p.origin = [...origins][0]!;
    for (const h of Object.values(p.fields)) await checkForm(h, p.origin);
    const cs = await loginCandidates(ctx, req, b.submit_target, "submit_target");
    if (cs) {
      p.submit = await pickVisible(cs.candidates, { timeout, nth: cs.nth, what: "submit_target" });
      p.handles.push(p.submit);
      const fr = await p.submit.ownerFrame();
      if (!fr || originOf(fr.url()) !== p.origin)
        throw secretError(
          "secret_scope_mismatch",
          "submit_target is not on the login fields' origin: refused.",
          403,
        );
      await checkForm(p.submit, p.origin);
    } else await checkDefaultButton(p.fields.password || p.fields.username!, p.origin);
    p.cw = await loginCandidates(ctx, req, b.wait_for, "wait_for");
    return p;
  } catch (e) {
    await releaseLogin(p);
    throw e;
  }
}

// Reply to a login error: a coded error as it is, else a generic failure (never a Playwright message, which may quote what was typed).
function loginError(e: CaughtError): LoginOutcome {
  if (e && e.code && e.status)
    return { status: e.status, corps: { error: e.message, code: e.code, ...(e.details || {}) } };
  if (e && e.name === "TimeoutError")
    return { status: 408, corps: { error: "Timed out during login.", code: "secret_login_failed" } };
  return {
    status: 500,
    corps: { error: "Login failed: the page could not be driven.", code: "secret_login_failed" },
  };
}

// Identity (frame + load) of the main document: it changes at each real navigation.
async function mainId(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { frameTree } = await cdp.send("Page.getFrameTree");
    return `${frameTree.frame.id}:${frameTree.frame.loaderId}`;
  } finally {
    await cdp.detach().catch(tolerated("connexion.detach"));
  }
}

// Each tab that received the secret is replaced by a new one, loaded by GET on its address when that carries no secret, history emptied (no way back replays the POST); else it is closed, then the session.
async function replaceDocuments(
  s: Session,
  entries: ReadonlySet<Page>,
  finPost: number,
  forms: string[],
): Promise<ReplacementReport> {
  const report: ReplacementReport = { replaced: 0, closedCount: 0, sessionClosed: false };
  const borne = () => Math.max(300, Math.min(4000, finPost - Date.now()));
  for (const old of entries) {
    if (old.isClosed()) continue;
    let target: string | null = null;
    try {
      const u = old.url();
      if (/^https?:/i.test(u) && purgeText(u, forms) === u) target = u;
    } catch {
      target = null;
    }
    const fresh = await withTimeout(s.context.newPage(), borne()).catch(
      tolerated("connexion.avecDelai", null),
    );
    if (fresh) {
      wireTab(s, fresh);
      const i = s.tabs.indexOf(old);
      if (i >= 0) s.tabs[i] = fresh;
      else s.tabs.push(fresh);
      if (s.page === old) s.page = fresh;
    }
    old.__elpisClosedByService = true;
    try {
      await withTimeout(old.close(), borne());
    } catch {
      report.sessionClosed = true;
      return report;
    }
    if (!fresh) {
      report.closedCount++;
      continue;
    }
    report.replaced++;
    if (target)
      await withTimeout(fresh.goto(target, { waitUntil: "commit" }), borne()).catch(
        tolerated("connexion.avecDelai"),
      );
    await withTimeout(
      s.context
        .newCDPSession(fresh)
        .then((cdp) =>
          cdp
            .send("Page.resetNavigationHistory")
            .finally(() => cdp.detach().catch(tolerated("connexion.detach"))),
        ),
      borne(),
    ).catch(tolerated("connexion.avecDelai"));
  }
  if (!s.tabs.some((t) => !t.isClosed())) {
    try {
      const np = await withTimeout(s.context.newPage(), 3000);
      wireTab(s, np);
      s.tabs.push(np);
      s.page = np;
    } catch {
      report.sessionClosed = true;
    }
  }
  return report;
}

// A visible password field on the origin of the secret (login form shown again).
async function visiblePassword(page: Page, secretOrigin: string | null) {
  for (const f of page.frames()) {
    if (f.isDetached() || originOf(f.url()) !== secretOrigin) continue;
    if (
      (await withTimeout(f.locator(VISIBLE_PASSWORD).filter({ visible: true }).count(), 1000).catch(
        tolerated("connexion.avecDelai", 0),
      )) > 0
    )
      return true;
  }
  return false;
}

// Error message shown by the page (alert, live region), purged and bounded, to explain a failure before the documents are replaced.
async function messagePage(page: Page, forms: string[]) {
  const texts = await withTimeout(
    page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          "[role=alert], [aria-live=assertive], [aria-live=polite], .error, .alert",
        ),
      )
        .map((e) => (e.innerText || "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 3),
    ),
    1500,
  ).catch(tolerated("connexion.avecDelai", []));
  return purgeText(texts.join(" | "), forms).substring(0, 300);
}

// Outcome after the submit: navigation, tab, wait_for target, field removed, invalid form or nothing (the request that carries the password answered without effect for 3 s, window over); then password shown again for 1 s or target absent.
async function loginIssue(page: Page, p: PrepLogin, tracking: OutcomeWatch): Promise<IssueLogin> {
  const { fin, opened, state, withSecret, secretOrigin } = tracking;
  const observe = p.fields.password || p.fields.username!;
  const start = Date.now();
  const finReaction = Math.min(fin, start + REACTION_LOGIN_MS);
  const lim = () => Math.max(300, Math.min(2000, fin - Date.now()));
  let issue: IssueLogin = "no_change";
  while (Date.now() < fin) {
    if (state.navigated || opened.length) {
      issue = "navigated";
      break;
    }
    if (
      p.cw &&
      (await withTimeout(p.cw.candidates.filter({ visible: true }).count(), lim()).catch(
        tolerated("connexion.avecDelai", 0),
      )) > 0
    ) {
      issue = "wait_for";
      break;
    }
    const seen = await withTimeout(
      observe.evaluate((el) => ({
        gone: !el.isConnected || el.getClientRects().length === 0,
        invalide: Boolean(
          (el as HTMLInputElement).form && (el as HTMLInputElement).form!.querySelector(":invalid"),
        ),
      })),
      lim(),
    ).catch((e: unknown) => ({ gone: !(e instanceof Error && e.name === "TimeoutError"), invalide: false }));
    if (seen.gone) {
      issue = "field_gone";
      break;
    }
    if (seen.invalide && !state.inFlight && !state.answered && Date.now() - start > 1000) {
      issue = "form_invalid";
      break;
    }
    if (
      !state.inFlight &&
      ((state.answered && Date.now() - state.answered > 3000) || Date.now() >= finReaction)
    )
      break;
    await page.waitForTimeout(150).catch(tolerated("connexion.waitForTimeout"));
  }
  for (
    const t = Math.min(fin, Date.now() + 1000);
    issue === "field_gone" && !state.navigated && Date.now() < t;
  )
    await page.waitForTimeout(100).catch(tolerated("connexion.waitForTimeout"));
  if (issue === "field_gone" && state.navigated) issue = "navigated";
  if (issue === "navigated" || issue === "field_gone")
    await page
      .waitForLoadState("domcontentloaded", { timeout: Math.max(300, Math.min(3000, fin - Date.now())) })
      .catch(tolerated("connexion.waitForLoadState"));
  if (issue === "no_change" || issue === "form_invalid" || issue === "wait_for" || opened.length)
    return issue;
  const limite = p.cw ? fin : Math.min(fin, Date.now() + 1500);
  let since = 0;
  while (Date.now() < limite) {
    if (
      p.cw &&
      (await withTimeout(p.cw.candidates.filter({ visible: true }).count(), lim()).catch(
        tolerated("connexion.avecDelai", 0),
      )) > 0
    )
      return "wait_for";
    if (withSecret && (await visiblePassword(page, secretOrigin))) {
      since ||= Date.now();
      if (Date.now() - since >= 1000) return "login_form_shown_again";
    } else since = 0;
    await page.waitForTimeout(150).catch(tolerated("connexion.waitForTimeout"));
  }
  return p.cw ? "wait_for_missing" : issue;
}

// Network guard of /login: no service worker script registered; while typing, any request to another origin is cut; then a request that carries the password (address, body, headers) only leaves as a POST to its origin, without following a 307/308 elsewhere.
export function networkGuard(forms: string[], secretOrigin: string | null, state: GuardState) {
  return async (route: Route) => {
    const rq = route.request();
    if (rq.headers()["service-worker"] === "script")
      return route.abort("blockedbyclient").catch(tolerated("connexion.abort"));
    const withSecret = requestCarriesSecret(rq.url(), requestBody(rq), forms);
    if (state.typing && originOf(rq.url()) !== secretOrigin) {
      if (withSecret) state.blockedCount++;
      else state.cutCount++;
      return route.abort("blockedbyclient").catch(tolerated("connexion.abort"));
    }
    if (!withSecret) return route.fallback().catch(tolerated("connexion.fallback"));
    const block = (reason: string) => {
      state.blockedCount++;
      return route.abort(reason).catch(tolerated("connexion.abort"));
    };
    if (rq.method() !== "POST" || originOf(rq.url()) !== secretOrigin || urlRefusal(rq.url()))
      return block("blockedbyclient");
    state.inFlight++;
    // The request follows the browser's way to the host relay, which alone replaces the substitute by the value.
    rq.response()
      .catch(tolerated("connexion.response", null))
      .finally(() => {
        state.inFlight--;
        state.answered = Date.now();
      });
    return route.fallback().catch(tolerated("connexion.fallback"));
  };
}

// Body of a login outcome: success (200), request that carries the password blocked (403 secret_scope_mismatch), else failure (422 secret_login_failed).
function loginOutcome(
  issue: IssueLogin,
  { blocked, docChange, p, opened }: { blocked: boolean; docChange: boolean; p: PrepLogin; opened: Page[] },
): LoginOutcome {
  const common = {
    outcome: issue,
    navigated: docChange,
    fields: Object.keys(p.fields),
    detected: p.detected,
    ...(opened.length ? { opened_tab: true } : {}),
  };
  if (blocked)
    return {
      status: 403,
      corps: {
        ok: false,
        ...common,
        outcome: "blocked",
        code: "secret_scope_mismatch",
        error:
          "A request carrying the secret was blocked (not a POST, another origin, or a redirect to another origin): this page does not allow a safe login.",
        fix: "Ask the user to check the login page; do not retry on this page.",
      },
    };
  if (["navigated", "field_gone", "wait_for"].includes(issue))
    return { status: 200, corps: { ok: true, status: "submitted", ...common } };
  const reasons: Partial<Record<IssueLogin, string>> = {
    no_change:
      "nothing changed after submission (credentials refused, extra field, captcha or two-factor step)",
    login_form_shown_again: "the login form came back after submission (credentials refused?)",
    wait_for_missing: "the page changed but the wait_for target never appeared",
    form_invalid:
      "the browser refused to submit the form (a field is invalid, e.g. a username that is not an e-mail address)",
  };
  return {
    status: 422,
    corps: {
      ok: false,
      ...common,
      code: "secret_login_failed",
      error: `The login did not succeed: ${reasons[issue] || issue}. The fields were cleared.`,
      fix: "Look at the page (pw_page inspect). If a login field was not detected, pass username_target/password_target.",
    },
  };
}

// Isolation before anything is typed (the field only receives the substitute, useless outside the window and the origin of the secret): logs without body nor the request that carries the password, mocks suspended, network guard, service workers of the origin removed, page reloaded from the network (no former script stays); each step done adds its way back to `undo`.
async function isolateLogin(
  s: Session,
  page: Page,
  {
    guard,
    forms,
    origin,
    fin,
    undo,
  }: {
    guard: (route: Route) => Promise<void>;
    forms: string[];
    origin: string;
    fin: number;
    undo: (() => unknown)[];
  },
) {
  s.networkLog.forms = forms;
  if (s.dialogState) s.dialogState.forms = forms;
  s._mocksSuspended = true;
  undo.push(() => {
    s.networkLog.forms = null;
    if (s.dialogState) s.dialogState.forms = null;
    s._mocksSuspended = false;
  });
  await s.context.route("**/*", guard);
  undo.push(() => s.context.unroute("**/*", guard));
  const cdp = await s.context.newCDPSession(page);
  try {
    await cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: "service_workers" });
    const before = await mainId(page);
    await page.reload({ waitUntil: "domcontentloaded", timeout: Math.max(500, fin - Date.now()) });
    if ((await mainId(page)) === before)
      throw secretError(
        "secret_login_failed",
        "The login page could not be loaded again from the network: nothing was typed.",
        422,
      );
  } finally {
    await cdp.detach().catch(tolerated("connexion.detach"));
  }
  await Promise.race([
    page.waitForLoadState("networkidle").catch(tolerated("connexion.waitForLoadState")),
    page.waitForTimeout(Math.max(0, Math.min(3000, fin - Date.now() - 20000))),
  ]);
}

export function registerLoginRoutes(app: Application, ctx: ServiceContext) {
  const { getSession } = interceptors(ctx);
  app.post("/login_precheck", getSession, async (req: Request<LoginBody>, res: Response) => {
    let p: PrepLogin | null = null;
    try {
      p = await prepareLogin(ctx, req);
      const targets: Record<string, FieldDescription> = {};
      for (const [field, h] of Object.entries(p.fields)) targets[field] = await describeField(h);
      res.json({
        ok: true,
        frame_origin: p.origin,
        fields: Object.keys(p.fields),
        detected: p.detected,
        submit: Boolean(p.submit),
        targets,
      });
    } catch (e) {
      const r = loginError(e as CaughtError);
      res.status(r.status).json(r.corps);
    } finally {
      await releaseLogin(p);
    }
  });

  app.post("/login", getSession, async (req: Request<LoginBody>, res: Response): Promise<Response | void> => {
    const s = req.session!;
    const b = req.body;
    const secretOrigin = originOf(b.secret_origin);
    const uv = typeof b.username_value === "string" ? b.username_value : "";
    const pv = typeof b.password_value === "string" ? b.password_value : "";
    const forms = secretForms(pv);
    if (s._recorded)
      return res.status(400).json({
        error:
          "This session records a HAR or a trace: open a session without recording to log in with a vault secret.",
        code: "recording_with_credentials",
      });
    const fin = req.receivedAt! + BUDGET_LOGIN_MS - 500;
    // Flag of the session, apart from the lock and the HTTP connection (a client that leaves gives the lock back): cleared at the very end of the post-processing.
    s._connexionEnCours = true;
    s._hasLoggedIn = true;
    const state = { navigated: false, inFlight: 0, answered: 0, blockedCount: 0, cutCount: 0, typing: false };
    const guard = networkGuard(forms, secretOrigin, state);
    const typingPhase = (oui: boolean) => {
      state.typing = oui;
    };
    const entries = new Set<Page>();
    const opened: Page[] = [];
    const onPage = (pg: Page) => {
      opened.push(pg);
    };
    const undo: (() => unknown)[] = [];
    let p: PrepLogin | null = null,
      withSecret = false,
      tape = false,
      output: LoginOutcome,
      message = "";
    let post: ReplacementReport = { replaced: 0, closedCount: 0, sessionClosed: false };
    s.context.on("page", onPage);
    try {
      try {
        if (!secretOrigin)
          throw secretError(
            "secret_scope_mismatch",
            "secret_origin must be an http(s) origin (scheme://host[:port]).",
            400,
          );
        if (!uv && !pv)
          throw secretError(
            "secret_target_required",
            "Nothing to type: username_value and password_value are both empty.",
            400,
          );
        if (pv && !forms.length)
          throw secretError(
            "secret_login_failed",
            "A password shorter than 3 characters cannot be guarded or purged: login refused.",
            400,
          );
        if (pv) await isolateLogin(s, s.page, { guard, forms, origin: secretOrigin, fin, undo });
        const prep = prepareLogin(ctx, req, { fin, values: { username: uv, password: pv } });
        try {
          p = await withTimeout(prep, Math.max(500, fin - Date.now()));
        } catch (e) {
          prep.then(releaseLogin, tolerated("connexion.preparerLogin"));
          throw e;
        }
        if (p.origin !== secretOrigin)
          throw secretError(
            "secret_scope_mismatch",
            `The login fields are on ${p.origin}, not on the secret's origin (${secretOrigin}): nothing was typed.`,
            403,
          );
        withSecret = Boolean(p.fields.password);
        if (withSecret)
          for (const h of Object.values(p.fields))
            entries.add((await withTimeout(h.ownerFrame(), 3000))!.page());
        const page = s.page;
        const onNav = (f: Frame) => {
          if (f === page.mainFrame()) state.navigated = true;
        };
        page.on("framenavigated", onNav);
        try {
          for (const field of ["username", "password"] as const) {
            const h = p.fields[field];
            if (!h) continue;
            if ((await checkHandle(h, field)) !== secretOrigin)
              throw secretError(
                "secret_scope_mismatch",
                "The field's frame left the secret's origin: nothing more was typed.",
                403,
              );
            await checkForm(h, secretOrigin);
            tape = true;
            if (withSecret) typingPhase(true);
            await fillField(h, field === "password" ? pv : uv, {
              field,
              timeout: p.timeout,
              deadline: fin,
            });
          }
          const observe = p.fields.password || p.fields.username!;
          const beforeId = await withTimeout(mainId(page), 2000).catch(tolerated("connexion.avecDelai", ""));
          const t = Math.max(500, Math.min(p.timeout, fin - Date.now()));
          if (state.typing) await page.waitForTimeout(150).catch(tolerated("connexion.waitForTimeout"));
          typingPhase(false);
          if (p.submit) await p.submit.click({ timeout: t, noWaitAfter: true });
          else await observe.press("Enter", { timeout: t, noWaitAfter: true });
          const issue = await loginIssue(page, p, { fin, opened, state, withSecret, secretOrigin });
          const afterId = await withTimeout(mainId(page), 2000).catch(() => beforeId);
          const blocked =
            issue !== "wait_for" && (state.blockedCount > 0 || /^chrome-error:/.test(page.url()));
          output = loginOutcome(issue, {
            blocked,
            docChange: beforeId !== "" && afterId !== beforeId,
            p,
            opened,
          });
        } finally {
          typingPhase(false);
          page.off("framenavigated", onNav);
        }
      } catch (e) {
        output = loginError(e as CaughtError);
        console.warn(
          `[login] ${req.sessionId!.substring(0, 8)}… ${purgeText(
            withoutAnsi(String(e && (e as Error).message)),
            forms,
          )
            .split("\n")[0]!
            .substring(0, 200)}`,
        );
      }
      s.context.off("page", onPage);
      if (p && tape && output.status !== 200) {
        message = await messagePage(s.page, forms);
        for (const h of Object.values(p.fields)) await clearField(h);
      }
      await releaseLogin(p).catch(tolerated("connexion.libererLogin"));
      if (withSecret && entries.size) {
        try {
          post = await replaceDocuments(
            s,
            entries,
            Math.max(
              Date.now() + 4000,
              Math.min(Date.now() + POST_BUDGET_MS, req.receivedAt! + LOGIN_CEILING_MS),
            ),
            forms,
          );
        } catch {
          post = { replaced: 0, closedCount: 0, sessionClosed: true };
        }
        if (post.sessionClosed)
          await withTimeout(
            closeSession(ctx, req.sessionId!, "login_echec_ferme", { lockHeld: true }),
            CLOSE_MS,
          ).catch(tolerated("connexion.avecDelai"));
      }
    } finally {
      for (const back of undo.reverse())
        await Promise.resolve().then(back).catch(tolerated("connexion.then"));
      s._connexionEnCours = false;
    }
    let url = "",
      title = "";
    if (!post.sessionClosed) {
      try {
        url = s.page.url();
        title = await withTimeout(s.page.title(), 1500).catch(tolerated("connexion.avecDelai", ""));
      } catch {
        url = "";
      }
    }
    const body = {
      ...output.corps,
      ...(message ? { page_message: message } : {}),
      ...(post.sessionClosed
        ? {
            ok: false,
            outcome: "session_closed",
            session_closed: true,
            code: "secret_login_failed",
            error:
              "The documents that received the secret could not be replaced: the session was closed for safety.",
            fix: "Start a new session.",
          }
        : {}),
      url: purgeText(url, forms).substring(0, 300),
      title: purgeText(title, forms).substring(0, 200),
      documents_replaced: post.replaced,
      ...(post.closedCount
        ? {
            page_closed: true,
            warning:
              "A document that received the secret could not be replaced: its page was closed for safety.",
          }
        : {}),
    };
    res.status(post.sessionClosed ? 422 : output.status).json(body);
  });
}
