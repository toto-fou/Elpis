// SPDX-License-Identifier: MIT
/** services/browser/src/routes/misc.ts — /evaluate, /save_state, /stop, /trace_export, /health, /wait_for_dynamic, /dialog. */
import fs from "fs";
import path from "path";
import type { Application, Request, Response } from "express";
import type { Frame, Page } from "playwright";
import type { ServiceContext } from "../contexte.ts";
import { recordEvent } from "../enregistrement.ts";
import { DIALOG_DEFAULT_WHEN_UNARMED, makeDialogState } from "../evenements.ts";
import { giveFile } from "../handover.ts";
import { INDICE_PLAFOND, PLAFOND_SORTIE, locatorFromParams, smartResolveLocator } from "../localisateur.ts";
import { RECORDINGS_DIR } from "../settings.ts";
import { detailsErreur, erreurCodee, intercepteurs, repondreErreur } from "../requete.ts";
import type { ErreurCodee } from "../requete.ts";
import { bornerValeur, describeLocator } from "../result_util.ts";
import type { ParamsCible } from "../result_util.ts";
import { groupOccupancy, ownerFromRequest, childSlots } from "../session_util.ts";
import { MAX_SESSIONS_PER_GROUP, SESSION_TTL_MS, closeSession } from "../sessions.ts";
import { isExpectedBrowserError, tolerated, transient } from "../best-effort.ts";

// ======================== EVALUATE JS ========================
// Result of a script held under `max` characters: string cut, list or object reduced to its first items, with what is missing and a hint.
function boundedResult(value: unknown, max: number) {
  const b = bornerValeur(value, max);
  return {
    result: b.value,
    ...(b.truncated
      ? {
          truncated: true,
          omitted: b.omitted,
          hint: `${INDICE_PLAFOND} Return only what you need: .slice(0, N), the fields you need, a count.`,
        }
      : {}),
  };
}

// Timeout of a pw_page eval script, under the client's (10 s): at the deadline the reply goes out and the session is released, the abandoned promise holds nothing.
const EVAL_TIMEOUT_MS = parseInt(process.env.PW_EVAL_TIMEOUT_MS || "8000", 10);

// Script run as an expression when it is one (`document.title`), otherwise as the body of an async function (statements, `return`, `throw`): the error returned is its own.
async function evaluateWithTimeout(frame: Page | Frame, script: string, timeoutMs: number): Promise<unknown> {
  const running = frame.evaluate(async (body) => {
    let fn: () => Promise<unknown>;
    try {
      fn = new Function(`return (async () => { return (${body}\n); })();`) as () => Promise<unknown>;
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      fn = new Function(`return (async () => { ${body}\n })();`) as () => Promise<unknown>;
    }
    return await fn();
  }, script);
  running.catch(tolerated("misc.call"));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          erreurCodee(
            "eval_timeout",
            `The script did not finish within ${Math.round(Math.max(0, timeoutMs) / 1000)} s (a promise that never settles?); it was abandoned and may still run in the page.`,
            {
              fix: "Make the script settle on its own (add a timeout to what it awaits, e.g. Promise.race with a timer), or wait in the page with pw_wait.",
            },
          ),
        ),
      Math.max(0, timeoutMs),
    );
  });
  try {
    return await Promise.race([running, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// The only /health of the service: global state (no URL or session id), plus the sessions of the owner when given.
const _STARTED_AT = Date.now();

/** Body of /evaluate. */
interface EvaluateBody {
  script?: string;
  in_all_frames?: boolean;
}

/** Body of /save_state and /trace_export. */
interface SessionBody {
  session_id: string;
}

/** State of the awaited element as /wait_for_dynamic probes it (also the `baseline` the client sends back). */
interface ProbeState {
  count: number;
  text: string | null;
  attr: string | null;
  visible: boolean;
}

/** Body of /wait_for_dynamic: the condition, and the target (selector, ref or by_*). */
interface WaitDynamicBody extends ParamsCible {
  condition?: string;
  expected_text?: string;
  attribute?: string;
  expected_value?: string;
  timeout?: number;
  poll_interval?: number;
  baseline?: ProbeState | null;
}

/** Body of /dialog. */
interface DialogBody {
  action?: string;
  input_text?: string;
  times?: number | string;
  sticky?: boolean | string;
}

export function registerMiscRoutes(app: Application, ctx: ServiceContext) {
  const { getSession, autoSnapshot } = intercepteurs(ctx);
  const { sessions } = ctx;
  app.post(
    "/evaluate",
    getSession,
    autoSnapshot,
    async (req: Request<EvaluateBody>, res: Response): Promise<Response | void> => {
      try {
        const { script, in_all_frames = false } = req.body;
        const { page } = req.session!;
        if (!script || typeof script !== "string") {
          return res.status(400).json({ error: "script (string) required" });
        }
        const deadline = Date.now() + EVAL_TIMEOUT_MS;
        if (in_all_frames) {
          const results = [];
          for (const frame of page.frames()) {
            if (frame.isDetached()) continue;
            try {
              const r = await evaluateWithTimeout(frame, script, deadline - Date.now());
              results.push({ frame: frame.url(), result: r });
            } catch (e) {
              results.push({ frame: frame.url(), error: (e as Error).message, ...detailsErreur(e) });
            }
          }
          void recordEvent(req.session, { action: "eval", script, url: page.url(), in_all_frames: true });
          const part = Math.floor(PLAFOND_SORTIE / Math.max(1, results.length));
          return res.json({
            results: results.map((x) => ("result" in x ? { ...x, ...boundedResult(x.result, part) } : x)),
          });
        }
        const result = await evaluateWithTimeout(page, script, EVAL_TIMEOUT_MS);
        void recordEvent(req.session, { action: "eval", script, url: page.url() });
        res.json(boundedResult(result, PLAFOND_SORTIE));
      } catch (e) {
        res
          .status((e as ErreurCodee).code === "eval_timeout" ? 408 : 500)
          .json({ error: (e as Error).message, ...detailsErreur(e) });
      }
    },
  );

  // ======================== SAVE STATE ========================
  app.post(
    "/save_state",
    getSession,
    autoSnapshot,
    async (req: Request<SessionBody>, res: Response): Promise<Response | void> => {
      try {
        // Cookies of a session opened for a secret never reach the disk; the others are kept by the tool host.
        if (req.session!.tls || req.session!._aConnecte)
          return res.status(403).json({
            error: "This session was used with a vault secret: its cookies and storage are not saved.",
            code: "secret_session_not_saved",
          });
        const state = await req.session!.context.storageState();
        res.json({ status: "saved", state_id: req.body.session_id, state });
      } catch (e) {
        res.status(500).json({ error: (e as Error).message });
      }
    },
  );

  // ======================== STOP ========================
  app.post("/stop", getSession, async (req: Request, res: Response) => {
    try {
      const s = req.session!;
      // A trace that cannot be written is reported once the session is closed: the close always runs.
      let traceError: unknown = null;
      if (s.traceActive) {
        try {
          await s.context.tracing.stop();
        } catch (e) {
          traceError = e;
        }
      }
      // Same closing as the reaper (screenshots cleaned, session removed); this request already holds the session lock.
      const recordings = await closeSession(ctx, req.sessionId!, "stop", { lockHeld: true });
      if (traceError !== null && !isExpectedBrowserError(traceError))
        throw traceError instanceof Error
          ? traceError
          : new Error("The trace could not be written.", { cause: traceError });
      res.json({ status: "closed", ...(recordings.length ? { recordings } : {}) });
    } catch (e) {
      repondreErreur(res, e);
    }
  });

  // ======================== TRACE EXPORT ========================
  // Stops the tracing and writes a .zip to open with `npx playwright show-trace`.
  app.post(
    "/trace_export",
    getSession,
    async (req: Request<SessionBody>, res: Response): Promise<Response | void> => {
      try {
        if (!req.session!.traceActive)
          return res.json({ ok: false, error: "tracing not active (start the session with trace=true)" });
        const file = `trace_${req.body.session_id}_${Date.now()}.zip`;
        // Among the recordings of the session: a trace its account did not get is given again when the session closes.
        const local = path.join(RECORDINGS_DIR, req.sessionId!, file);
        await req.session!.context.tracing.stop({ path: local });
        req.session!.traceActive = false;
        const given = await giveFile(`downloads/${req.session!.group}`, file, local);
        fs.rmSync(local, { force: true });
        res.json({ ok: true, file: given.path, hint: "Open it with: npx playwright show-trace <file>" });
      } catch (e) {
        res.status(500).json({ error: (e as Error).message });
      }
    },
  );
  app.get("/health", (req: Request, res: Response) => {
    const now = Date.now();
    const owner = ownerFromRequest(req);
    const sessionList = [];
    for (const [sid, s] of sessions) {
      if (!owner || s.owner !== owner) continue;
      sessionList.push({
        id: sid.substring(0, 8) + "…",
        idle_sec: Math.round((now - (s.lastActivity || now)) / 1000),
        age_sec: Math.round((now - (s.createdAt || now)) / 1000),
        url: s.page?.url?.()?.substring(0, 80) || "?",
        tabs: s.tabs?.length || 1,
        active_tab: s.tabs ? s.tabs.indexOf(s.page) : 0,
      });
    }
    // Owner given: slots of the sub-agents in its group (the account and its children with an isolated session).
    const occupancy = owner ? groupOccupancy(sessions, owner) : null;
    res.json({
      ok: true,
      service: "browser",
      status: "running",
      engine: "chromium",
      uptime_sec: Math.round((now - _STARTED_AT) / 1000),
      // `sessions`: those of the owner (list of objects, as /sessions); `session_count`: all those of the account.
      sessions: sessionList,
      session_count: sessions.size,
      ...(occupancy
        ? {
            group_sessions: occupancy.account + occupancy.children,
            max_sessions_per_group: MAX_SESSIONS_PER_GROUP,
            child_slots_left: Math.max(0, childSlots(occupancy, MAX_SESSIONS_PER_GROUP) - occupancy.children),
          }
        : {}),
      session_ttl_min: SESSION_TTL_MS / 60000,
      browser_connected: ctx.navigateur?.isConnected() || false,
    });
  });

  // ======================== WAIT FOR DYNAMIC ELEMENT ========================
  // Waits by polling for an element to appear / disappear / change. The target resolves EXACTLY as /expect (locatorFromParams by_*/ref, then smartResolveLocator on the string), so Playwright syntaxes (`text=`, `label=`, `xpath=`, `css=#x`, ref) work; every reply, 200 or 408, carries `polled_value` (what the element showed last) and `via`; `baseline` is the initial state the client sends back between two polling slices, so text_changes/count_* do not restart from zero.
  app.post(
    "/wait_for_dynamic",
    getSession,
    autoSnapshot,
    async (req: Request<WaitDynamicBody>, res: Response): Promise<Response | void> => {
      try {
        const { page } = req.session!;
        const {
          selector,
          condition = "visible", // visible | hidden | attached | detached | text_contains | text_changes | attribute_changes | count_increases | count_decreases
          expected_text = "",
          attribute = "",
          expected_value = "",
          timeout = 15000,
          poll_interval = 200,
          baseline = null,
          ref,
          by_role,
          by_name,
          by_text,
          by_label,
          by_placeholder,
          by_test_id,
          by_alt,
          by_title,
          by_css,
          by_xpath,
          nth,
        } = req.body;

        const start = Date.now();
        const params = {
          ref,
          by_role,
          by_name,
          by_text,
          by_label,
          by_placeholder,
          by_test_id,
          by_alt,
          by_title,
          by_css,
          by_xpath,
          nth,
        };
        let loc = await locatorFromParams(ctx, page, params, req.sessionId, { first: false });
        let via = loc ? "official" : null;
        if (!loc && selector) {
          const r = await smartResolveLocator(page, selector).catch(
            transient("misc.smartResolveLocator", null),
          );
          if (r && r.locator) {
            loc = r.locator;
            via = `smart:${r.strategy || "selector"}`;
          }
        }
        if (!loc && selector) {
          loc = page.locator(selector);
          via = "raw";
        }
        if (!loc) return res.status(400).json({ error: "selector or by_* params required", condition });
        const first = loc.first();
        const label = selector || describeLocator(params, { first: false }) || "?";

        let polled: ProbeState | null = null;
        let actualAttr: string | null = null;
        const probe = async (): Promise<ProbeState> => {
          const count = await loc.count().catch(transient("misc.count", 0));
          if (!count) {
            actualAttr = null;
            return { count: 0, text: null, attr: null, visible: false };
          }
          const text = (
            (await first.textContent({ timeout: 800 }).catch(transient("misc.textContent", null))) || ""
          )
            .replace(/\s+/g, " ")
            .trim()
            .substring(0, 500);
          let attr = attribute
            ? await first
                .getAttribute(attribute, { timeout: 800 })
                .catch(transient("misc.getAttribute", null))
            : null;
          actualAttr = attr;
          // The value attribute of a password field is never returned (hidden too when the check fails).
          if (
            attr !== null &&
            String(attribute).toLowerCase() === "value" &&
            (await first
              .evaluate((el: HTMLInputElement) => el.type === "password", undefined, { timeout: 800 })
              .catch(tolerated("misc.evaluate", true)))
          )
            attr = "[password value hidden]";
          const visible = await first.isVisible().catch(transient("misc.isVisible", false));
          return { count, text, attr, visible };
        };
        const done = (status: string, extra: object = {}) =>
          res.json({
            status,
            condition,
            selector: label,
            via,
            elapsed_ms: Date.now() - start,
            polled_value: polled,
            ...extra,
          });
        const notYet = (msg: string, extra: object = {}) =>
          res.status(408).json({
            error: msg,
            condition,
            selector: label,
            via,
            elapsed_ms: Date.now() - start,
            polled_value: polled,
            ...extra,
          });

        // Native Playwright case: locator states
        if (["visible", "hidden", "attached", "detached"].includes(condition)) {
          try {
            await first.waitFor({
              state: condition as "visible" | "hidden" | "attached" | "detached",
              timeout,
            });
            polled = await probe();
            const box =
              condition === "visible"
                ? await first.boundingBox().catch(tolerated("misc.boundingBox", null))
                : null;
            return done(condition === "visible" ? "found" : condition, box ? { box } : {});
          } catch {
            polled = await probe();
            return notYet(`Timeout: '${label}' not ${condition} within ${timeout}ms`);
          }
        }
        const KNOWN = [
          "text_contains",
          "text_changes",
          "count_increases",
          "count_decreases",
          "attribute_changes",
        ];
        if (!KNOWN.includes(condition))
          return res.status(400).json({
            error: `unknown condition '${condition}'`,
            hint: "visible|hidden|attached|detached|" + KNOWN.join("|"),
          });

        // Baseline: the client's (previous slice), otherwise the current state
        const initial = baseline && typeof baseline === "object" ? baseline : await probe();
        polled = initial;
        while (Date.now() - start < timeout) {
          const cur = await probe();
          polled = cur;
          // A text inside a hidden element is not displayed: the condition waits until it shows.
          if (condition === "text_contains" && cur.count && cur.text!.includes(expected_text)) {
            // Container without height (floating children): the text can show while the container counts as hidden.
            if (!cur.visible && expected_text)
              cur.visible = await first
                .getByText(expected_text)
                .first()
                .isVisible()
                .catch(transient("misc.isVisible", false));
            if (cur.visible) return done("matched", { text: cur.text });
          }
          if (condition === "text_changes" && cur.count && initial.text !== null && cur.text !== initial.text)
            return done("changed", { from: initial.text, to: cur.text });
          if (condition === "count_increases" && cur.count > (initial.count || 0))
            return done("changed", { from: initial.count || 0, to: cur.count });
          if (condition === "count_decreases" && cur.count < (initial.count || 0))
            return done("changed", { from: initial.count || 0, to: cur.count });
          if (condition === "attribute_changes" && attribute && cur.count) {
            if (expected_value && actualAttr === expected_value)
              return done("matched", { attribute, value: cur.attr });
            if (!expected_value && initial.attr !== null && cur.attr !== initial.attr)
              return done("changed", { attribute, from: initial.attr, to: cur.attr });
          }
          await page.waitForTimeout(poll_interval);
        }
        const elementHidden =
          condition === "text_contains" &&
          polled.count &&
          !polled.visible &&
          polled.text!.includes(expected_text);
        return notYet(
          `Timeout after ${timeout}ms — condition '${condition}' on '${label}' not met${elementHidden ? " (the text is there, but the element is hidden)" : ""}`,
          { baseline: initial },
        );
      } catch (e) {
        res.status(500).json({ error: (e as Error).message });
      }
    },
  );

  // ======================== DIALOG: ARMABLE POLICY ====================
  // Arms a policy and returns at once instead of holding the HTTP reply until a dialog shows (unusable for an agent, which must hand back control to trigger the action that opens it); the global handler reads the policy when it applies.
  app.post(
    "/dialog",
    getSession,
    async (req: Request<DialogBody>, res: Response): Promise<Response | void> => {
      try {
        const s = req.session!;
        s.dialogState = s.dialogState || makeDialogState();
        const st = s.dialogState;
        st.history = st.history || [];
        const { action = "status", input_text = "", times = 1, sticky = false } = req.body;
        // The view tells what applies when nothing is armed, the history, and whether the last dialog followed the armed policy or the default.
        const view = () => ({
          armed: st.pending,
          last: st.last,
          seen: st.count,
          history: st.history.slice(-10),
          last_policy: st.last ? st.last.policy : null,
          default_when_unarmed: DIALOG_DEFAULT_WHEN_UNARMED,
          sticky: !!(st.pending && st.pending.sticky),
        });

        if (action === "status") return res.json({ status: "success", ...view() });
        if (action === "reset") {
          st.pending = null;
          return res.json({ status: "success", ...view() });
        }
        if (action !== "accept" && action !== "dismiss") {
          return res
            .status(400)
            .json({ error: `unknown dialog action "${action}"`, hint: "accept|dismiss|status|reset" });
        }
        st.pending = {
          action,
          input_text: String(input_text || ""),
          remaining: Math.max(1, Math.min(parseInt(String(times), 10) || 1, 20)),
          sticky: sticky === true || sticky === "true",
        };
        res.json({ status: "armed", ...view() });
      } catch (e) {
        res.status(500).json({ error: (e as Error).message });
      }
    },
  );
}
