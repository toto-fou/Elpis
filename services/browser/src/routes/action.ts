// SPDX-License-Identifier: MIT
/** services/browser/src/routes/action.ts — /action: one gesture on a target, with the navigation and the downloads it starts. */
import type { Application, Request, Response } from "express";
import type { Locator, Response as PwResponse } from "playwright";

import { screenshotOnFailure } from "../captures.ts";
import type { ServiceContext } from "../context.ts";
import { replyRefusal } from "../destinations.ts";
import { urlRefusal } from "../url_guard.ts";
import { framePath, recordEvent } from "../recording.ts";
import { detailsNavigation } from "../events.ts";
import {
  offset,
  expandTreeItem,
  fichiersUpload,
  performDrag,
  postActionWait,
  revertAfterFailure,
  selectOptionSmart,
  urlAfterFailure,
  WaitAfterError,
} from "../gestures.ts";
import {
  captureAncestors,
  resolveFormInput,
  safeRemoveOverlays,
  scrollIntoViewIfNeeded,
  smartClick,
} from "../interaction.ts";
import type { ClickedElement } from "../interaction.ts";
import {
  ACTION_TIMEOUT_MS,
  NOT_FOUND_GRACE_MS,
  waitForPresence,
  targetCandidates,
  checkByScript,
  describeNode,
  notFoundError,
  findAlternatives,
  resolveRef,
  resolveTarget,
  resolveFallback,
  foundByFallback,
} from "../locator.ts";
import type { ResolvedTarget } from "../locator.ts";
import { authHint, classifyNavOutcome, isErrorPage } from "../nav_util.ts";
import {
  errorDetails,
  interceptors,
  replyError,
  gestureNavigationTracking,
  downloadTracking,
} from "../request.ts";
import { hasTarget, errorCode, describeLocator, paramsOf } from "../result_util.ts";
import type { TargetParams } from "../result_util.ts";
import { OFFICIAL_TRY_MS } from "../sessions.ts";
import { networkQuiet, tolerated } from "../best-effort.ts";

/** Body of /action: the gesture, its target (ref, by_*, fallback selector) and its options (drag fields read by performDrag). */
interface ActionBody extends TargetParams {
  type: string;
  text?: string;
  key?: string;
  url?: string;
  /** Click point {x, y} in the target, from its top left corner (canvas, map). */
  position?: { x: number; y: number };
  timeout?: number;
  option_value?: string;
  option_label?: string;
  target_selector?: string;
  wait_after?: number | string | null;
  value?: string;
  files?: unknown;
  direction?: string;
  amount?: number;
  strict?: boolean;
  to?: TargetParams;
}

/** Target counted before the gesture: by ref, or resolved from by_* (resolveTarget). */
type CountedTarget = Pick<ResolvedTarget, "loc" | "n" | "nameMatch" | "partial" | "params" | "refBase">;

/** Text field filled by script: React keeps its last value in `_valueTracker`. */
type ReactField = (HTMLInputElement | HTMLTextAreaElement) & {
  _valueTracker?: { setValue(v: string): void };
};

/** One way tried to reach the target, listed in the reply. */
interface Attempt {
  via: string;
  ok: boolean;
  ms?: number;
  error?: string;
}

export function registerActionRoutes(app: Application, ctx: ServiceContext) {
  const { getSession, autoSnapshot } = interceptors(ctx);
  app.post(
    "/action",
    getSession,
    autoSnapshot,
    downloadTracking,
    gestureNavigationTracking,
    async (req: Request<ActionBody>, res: Response): Promise<Response | void> => {
      try {
        const { page } = req.session!;
        const {
          type: rawType,
          selector: rawSelector,
          text,
          key,
          url: targetUrl,
          position,
          timeout = ACTION_TIMEOUT_MS,
          option_value,
          option_label,
          wait_after = null,
          value,
          files,
          direction,
          amount,
        } = req.body;
        const { ref, nth: _nth, ...by } = paramsOf(req.body);
        const strict = req.body.strict === true;
        const nth =
          Number.isInteger(req.body.nth) && req.body.nth! >= 0 && !String(ref || "").includes("#")
            ? req.body.nth!
            : null;
        // Other names of a gesture, read the same by the official path and by the fallback.
        const _TYPE_ALIASES: Record<string, string> = {
          double_click: "dblclick",
          rclick: "right_click",
          select_option: "select",
          scroll_to: "scroll_into_view",
        };
        const type = _TYPE_ALIASES[rawType] || rawType;
        const point = position ?? null;
        if (point && !(Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.y >= 0))
          return res.status(400).json({
            error: "position must be {x, y}: pixels from the top-left corner of the target, 0 or more.",
            code: "invalid_position",
          });
        const atPoint = point ? { position: { x: point.x, y: point.y } } : {};
        let selectedOption: Awaited<ReturnType<typeof selectOptionSmart>> | null = null;
        let officialError: string | null = null; // set when the fallback takes over
        let extra: Record<string, unknown> = {}; // extra fields of the result (expanded, drag…)
        const _t0 = Date.now();

        // NAVIGATION
        if (type === "goto") {
          // An error of goto is classified (classifyNavOutcome): success, partial success (page reached despite a load timeout) or navigation error.
          const _pattern = urlRefusal(targetUrl);
          if (_pattern) return replyRefusal(res, targetUrl, _pattern);
          const prevUrl = page.url();
          let navError: string | null = null,
            gotoResp: PwResponse | null = null;
          try {
            gotoResp = await page.goto(targetUrl!, { waitUntil: "domcontentloaded", timeout: 60000 });
          } catch (e) {
            navError = (e as Error).message;
          }
          // After a failed goto the frame may stay loading, and whatever evaluates in the page would wait for the TCP attempt to end (minutes): those steps are skipped.
          if (!navError) {
            await networkQuiet(page);
            await safeRemoveOverlays(page, false);
          }
          void recordEvent(req.session, { action: "goto", url: targetUrl });
          let landed: string;
          try {
            landed = page.url();
          } catch {
            landed = prevUrl;
          }
          // On a failure Chromium shows its error page in place of the current one: the tab goes back to it.
          let restored = false;
          if (navError) {
            landed = await urlAfterFailure(page, prevUrl);
            if (isErrorPage(landed) && prevUrl && prevUrl !== "about:blank" && !isErrorPage(prevUrl)) {
              landed = await revertAfterFailure(page, landed, req.receivedAt! + 70000);
              restored = !isErrorPage(landed);
            }
          }
          const outcome = classifyNavOutcome(targetUrl!, prevUrl, landed, navError, { restored });
          // A page in 401/407 is behind an HTTP authentication: the hint points to the attached secret (pw_session start), never to a password. Each reply also gives its status (a 404 stays a success), the final address and a doubtful certificate.
          if (outcome.httpStatus === 200)
            Object.assign(outcome.body, await detailsNavigation(gotoResp, targetUrl, landed));
          const hint = authHint(outcome.body.http_status ?? null);
          if (hint) outcome.body.auth_hint = hint;
          return res.status(outcome.httpStatus).json(outcome.body);
        }
        if (type === "back") {
          await page.goBack({ waitUntil: "domcontentloaded" });
          return res.json({ status: "success", url: page.url() });
        }
        if (type === "forward") {
          await page.goForward({ waitUntil: "domcontentloaded" });
          return res.json({ status: "success", url: page.url() });
        }
        if (type === "reload") {
          await page.reload({ waitUntil: "domcontentloaded" });
          return res.json({ status: "success" });
        }

        // Upload: contents checked BEFORE any resolution (a refusal must not go through the fallback).
        let uploadFiles: ReturnType<typeof fichiersUpload> | null = null;
        if (type === "upload") {
          try {
            uploadFiles = fichiersUpload(files);
          } catch (e) {
            return res.status(400).json({ error: (e as Error).message, ...errorDetails(e) });
          }
        }

        // A ref or by_* goes straight to Playwright's official API instead of smartClick, which parses an ambiguous CSS string.
        let officialLocator: Locator | null = null;
        // Target COUNTED before the gesture: absent → fast element_not_found; several → matched + warning, or a strict refusal.
        let target: CountedTarget | null = null;
        let targetParams: TargetParams | null = null;
        // Wait for its presence: the explicit time of the caller (who can lengthen it), else 2 s.
        const graceMs = Number(req.body.timeout) > 0 ? Number(req.body.timeout) : NOT_FOUND_GRACE_MS;
        if (ref) {
          // Form of a ref: "loc_xxx" or "loc_xxx#N" (rank).
          const [baseRef, idxStr] = String(ref).split("#");
          let loc = resolveRef(ctx, baseRef!, page, req.sessionId);
          if (loc && idxStr !== undefined) loc = loc.nth(parseInt(idxStr, 10));
          if (!loc) {
            return res
              .status(404)
              .json({ error: `Ref expired or invalid: ${ref}. Re-call pw_find.`, code: "ref_expired" });
          }
          target = {
            loc,
            n: await waitForPresence(loc, graceMs),
            nameMatch: null,
            params: {},
            refBase: baseRef!,
          };
          if (target.n === 0)
            return res.status(404).json({
              error: `The element of ref ${ref} is no longer on the page. Re-call pw_find.`,
              code: "ref_expired",
            });
        } else if (hasTarget(req.body)) {
          targetParams = by;
          target = await resolveTarget(page, targetParams, graceMs);
        }
        if (target && target.n === 0) {
          if (!(rawSelector && (await foundByFallback(page, rawSelector)))) {
            const e = await notFoundError(page, targetParams, rawSelector);
            return res.status(404).json({ error: e.message, ...errorDetails(e), url: page.url() });
          }
          officialError = "no element matches the official locator";
        } else if (target) {
          const expr = ref ? `ref ${ref}` : describeLocator(target.params, { first: false });
          if (nth !== null && nth >= target.n) {
            return res.status(404).json({
              error: `nth=${nth} but only ${target.n} element(s) match ${expr}.`,
              code: "element_not_found",
              matched: target.n,
              fix: `Use nth between 0 and ${target.n - 1}.`,
            });
          }
          if (target.n > 1 && nth === null && strict) {
            const candidates = await targetCandidates(
              ctx,
              target.loc,
              req.sessionId!,
              target.params,
              target.n,
              {
                refBase: target.refBase,
              },
            );
            return res.status(409).json({
              error: `${target.n} elements match ${expr}; strict=true refuses to pick one.`,
              code: "ambiguous_target",
              matched: target.n,
              candidates,
              fix: "Pass ref= of the right candidate, add |nth=K (0-based) to the target, or use a more precise target.",
            });
          }
          officialLocator = nth !== null ? target.loc.nth(nth) : target.loc.first();
          const notice: string[] = [];
          if (target.n > 1 && nth === null)
            notice.push(
              `${target.n} elements match ${expr}; acted on the first. Pass strict=true to refuse ambiguous targets, or add |nth=K / use a ref from pw_find.`,
            );
          else if (target.n > 1)
            notice.push(
              `${target.n} elements match ${expr}; acted on nth=${nth} (0-based). A position breaks when the list changes: prefer a ref from pw_find or a more precise target.`,
            );
          if (target.nameMatch === "substring") {
            const seen = await officialLocator
              .evaluate(describeNode)
              .catch(tolerated("action.evaluate", null));
            notice.push(
              `No ${by.by_role} is named exactly "${by.by_name}"; matched by substring${seen && seen.name ? ` ("${seen.name}")` : ""}.`,
            );
          }
          extra = {
            ...extra,
            matched: target.n,
            ...(target.nameMatch === "substring" || target.partial! > target.n
              ? { name_match: target.nameMatch }
              : {}),
            ...(notice.length ? { warning: notice.join(" ") } : {}),
          };
        }

        // Gestures on the page itself: press and type without a target go to the element that has the focus.
        if (!officialLocator && !rawSelector) {
          // Scrolling the page: the only way through a virtualized or endless list.
          if (type === "scroll" || type === "scroll_into_view") {
            const dir = direction || "down";
            const amt = amount === undefined ? 500 : amount;
            const [dxs, dys] = offset(dir, amt);
            // window.scrollBy, not mouse.wheel: the wheel scrolls what is under the pointer, which a former click may have left on a panel.
            await page.evaluate(([x, y]: [number, number]) => window.scrollBy(x, y), [dxs, dys] as [
              number,
              number,
            ]);
            await postActionWait(page, wait_after);
            const pos = await page
              .evaluate(() => ({
                y: Math.round(window.scrollY),
                x: Math.round(window.scrollX),
                max_y: Math.round(
                  Math.max(
                    0,
                    Math.max(document.documentElement.scrollHeight, document.body.scrollHeight) -
                      window.innerHeight,
                  ),
                ),
              }))
              .catch(tolerated("action.evaluate", null));
            // When the page itself does not scroll (max_y 0: GWT and desktop-like apps), the largest visible scrollable container does, and it is named.
            let container = null;
            if (pos && pos.max_y === 0) {
              container = await page
                .evaluate(
                  ([x, y]: [number, number]) => {
                    const GEN_ID = /^(gwt-uid-|ext-gen|ext-comp-|x-auto-|yui_|:r|ember\d)/i;
                    const stableId = (el: Element) =>
                      el.id && !/^\d/.test(el.id) && !GEN_ID.test(el.id) && el.id.length < 60;
                    const sel = (el: Element) => {
                      if (stableId(el)) return `#${el.id}`;
                      // Anchored positional path (first stable id or body), the same string as `scrollables` in inspect: the model finds its panel again.
                      const parts: string[] = [];
                      let cur: Element | null = el,
                        d = 0;
                      while (cur && cur.nodeType === 1 && cur.tagName !== "HTML" && d < 40) {
                        const tag = cur.tagName.toLowerCase();
                        if (stableId(cur)) {
                          parts.unshift(`#${cur.id}`);
                          break;
                        }
                        if (tag === "body") {
                          parts.unshift("body");
                          break;
                        }
                        const parent: Element | null = cur.parentElement;
                        if (!parent) {
                          parts.unshift(tag);
                          break;
                        }
                        parts.unshift(`${tag}:nth-child(${Array.from(parent.children).indexOf(cur) + 1})`);
                        cur = parent;
                        d++;
                      }
                      return parts.join(" > ");
                    };
                    const cands: { el: Element; area: number }[] = [];
                    for (const el of document.querySelectorAll(
                      "div, section, main, article, ul, ol, table, tbody, aside, form",
                    )) {
                      let cs;
                      try {
                        cs = getComputedStyle(el);
                      } catch {
                        continue;
                      }
                      if (!/(auto|scroll)/.test(cs.overflowY) || el.scrollHeight <= el.clientHeight + 2)
                        continue;
                      if (cs.visibility === "hidden" || cs.display === "none" || cs.opacity === "0") continue;
                      const r = el.getBoundingClientRect();
                      if (r.width < 40 || r.height < 40 || r.bottom < 0 || r.top > innerHeight) continue;
                      cands.push({ el, area: r.width * r.height });
                    }
                    if (!cands.length) return null;
                    cands.sort((a, b) => b.area - a.area);
                    const el = cands[0]!.el,
                      before = Math.round(el.scrollTop);
                    el.scrollBy(x, y);
                    return {
                      selector: sel(el),
                      before,
                      top: Math.round(el.scrollTop),
                      max: Math.round(el.scrollHeight - el.clientHeight),
                      candidates: cands.length,
                    };
                  },
                  [dxs, dys] as [number, number],
                )
                .catch(tolerated("action.evaluate", null));
            }
            return res.json({
              status: "success",
              strategy: container ? "container-scroll" : "page-scroll",
              direction: dir,
              amount: amt,
              scroll: pos,
              ...(container
                ? {
                    container,
                    note: `page not scrollable — scrolled the largest scrollable panel (${container.selector}); target it explicitly next time: target="css=${container.selector}"`,
                  }
                : {}),
            });
          }
          if (type === "press" && key) {
            await page.keyboard.press(key);
            await postActionWait(page, wait_after);
            return res.json({ status: "success", strategy: "keyboard" });
          }
          if (type === "type" && (text || value)) {
            await page.keyboard.type(text || value!, { delay: 30 });
            await postActionWait(page, wait_after);
            return res.json({ status: "success", strategy: "keyboard" });
          }
        }

        if (officialLocator) {
          // With a fallback `selector` the official try fails fast: otherwise it burns the client's budget and the fallback never runs.
          const officialTimeout = rawSelector ? Math.min(timeout, OFFICIAL_TRY_MS) : timeout;
          const _t = officialTimeout;
          const framesBefore = req.session!._recorder?.recording ? await framePath(officialLocator) : [];
          try {
            if (type === "click") {
              await officialLocator.click({ timeout: _t, ...atPoint });
              // A tree item or a disclosure says whether it opened: a click that only SELECTED it would pass for an expansion.
              const _ae = await officialLocator
                .getAttribute("aria-expanded", { timeout: 500 })
                .catch(tolerated("action.getAttribute", null));
              if (_ae !== null && _ae !== undefined) extra.expanded = _ae === "true";
            } else if (type === "dblclick") {
              await officialLocator.dblclick({ timeout: _t, ...atPoint });
            } else if (type === "right_click") {
              await officialLocator.click({ timeout: _t, button: "right", ...atPoint });
            } else if (type === "hover") {
              await officialLocator.hover({ timeout: _t, ...atPoint });
            } else if (type === "check") {
              await officialLocator.check({ timeout: _t });
            } else if (type === "uncheck") {
              await officialLocator.uncheck({ timeout: _t });
            } else if (type === "focus") {
              await officialLocator.focus({ timeout: _t });
            } else if (
              (type === "scroll_into_view" || type === "scroll") &&
              (direction || amount !== undefined)
            ) {
              // Target + direction = scroll INSIDE that container, not bring it on screen.
              await officialLocator.evaluate(
                (el, [x, y]) => el.scrollBy(x, y),
                offset(direction, amount ?? 500),
              );
            } else if (type === "scroll_into_view" || type === "scroll") {
              await officialLocator.scrollIntoViewIfNeeded({ timeout: _t });
            } else if (type === "fill") {
              await officialLocator.fill(text || value || "", { timeout: _t });
            } else if (type === "type") {
              await officialLocator.click({ timeout: _t });
              await officialLocator.fill(""); // clear first
              await officialLocator.type(text || value || "", { delay: 30, timeout: _t });
            } else if (type === "clear") {
              await officialLocator.fill("", { timeout: _t });
            } else if (type === "press") {
              await officialLocator.press(key!, { timeout: _t });
            } else if (type === "select") {
              if (!option_value && !option_label && !value && !text)
                throw new Error("select requires option_value=, option_label=, value= or text=");
              selectedOption = await selectOptionSmart(officialLocator, {
                option_value,
                option_label,
                value,
                text,
                timeout: _t,
              });
            } else if (type === "upload") {
              await officialLocator.setInputFiles(uploadFiles!, { timeout: _t });
              extra = {
                ...extra,
                uploaded: uploadFiles!.map((f) => ({ name: f.name, size: f.buffer.length })),
              };
            } else if (type === "expand" || type === "collapse") {
              extra = { ...extra, ...(await expandTreeItem(page, officialLocator, type === "expand", _t)) };
            } else if (type === "drag") {
              extra = { ...extra, ...(await performDrag(ctx, page, officialLocator, req.body, _t)) };
            } else {
              return res.status(400).json({
                error: `Action '${type}' is not compatible with the official Playwright API. Use selector= instead of by_*/ref.`,
              });
            }
            await postActionWait(page, wait_after);
            // Ancestors of the locator, for the AX memory of the caller.
            const ancestors = await captureAncestors(officialLocator).catch(
              tolerated("action.captureAncestors", []),
            );
            // Recorder hook (no-op when not recording)
            await recordEvent(
              req.session,
              {
                action: type === "right_click" ? "rclick" : type,
                locator: {
                  role: by.by_role,
                  name: by.by_name,
                  text: by.by_text,
                  label: by.by_label,
                  placeholder: by.by_placeholder,
                  test_id: by.by_test_id,
                  css: by.by_css,
                  xpath: by.by_xpath,
                  alt: by.by_alt,
                  title: by.by_title,
                },
                value: text || value,
                key,
                // The option really chosen, for the replay.
                ...(selectedOption
                  ? {
                      value: selectedOption.value,
                      option_label: selectedOption.label,
                      selected: selectedOption,
                    }
                  : {}),
                ...(uploadFiles ? { files: uploadFiles.map((f) => f.name) } : {}),
                ...(framesBefore.length ? { frames: framesBefore } : {}),
                url: page.url(),
                ref,
              },
              officialLocator,
            );
            return res.json({
              status: "success",
              strategy: ref ? "ref" : "by_official",
              // What was really resolved, and by which way: a success by fallback is told from a direct one.
              resolved_selector: describeLocator(
                ref ? { ref } : { ...target!.params, ...(nth !== null ? { nth } : {}) },
                { first: true },
              ),
              attempts: [{ via: ref ? "ref" : "official", ok: true, ms: Date.now() - _t0 }],
              url: page.url(),
              ...(selectedOption ? { selected: selectedOption } : {}),
              ...extra,
              ancestors,
            });
          } catch (e) {
            // The official locator failed and the caller gave a fallback `selector`: the smart ladder climbs from a text to the ancestor that carries the handler, looks in the iframes and tries aria-label, placeholder and title. `notASelect` is a diagnosis ("not a <select>, use pick"): not tried again.
            if (rawSelector && !(e as { notASelect?: boolean }).notASelect) {
              console.log(
                `[action] official failed (${(e as Error).message.slice(0, 80)}) → falling back to smartResolve on ${rawSelector}`,
              );
              officialLocator = null;
              officialError = (e as Error).message;
            } else {
              const shot = await screenshotOnFailure(ctx, page, req.sessionId);
              return res.status(500).json({ error: (e as Error).message, ...shot, ...errorDetails(e) });
            }
          }
        }

        const selector = rawSelector;
        // Reached AFTER the failure of an official locator: it is said, so that a wrong target does not go unseen.
        const _fb: { fallback_after?: string; attempts?: Attempt[] } = officialError
          ? {
              fallback_after: officialError.slice(0, 200),
              attempts: [{ via: "official", ok: false, error: officialError.slice(0, 120) }],
            }
          : {};
        // Each fallback reply completes the list of tries: the last one is the one that landed (via = strategy of smartResolve).
        const _landed = (via: string, element: ClickedElement | null = null) => ({
          ..._fb,
          attempts: [
            ...(_fb.attempts || []),
            { via: `smart:${via || "selector"}`, ok: true, ms: Date.now() - _t0 },
          ],
          resolved_selector: describeLocator({ selector }, { first: true }),
          ...(element ? { resolved_element: element } : {}),
        });
        // Time of the fallback: the official try already used up to OFFICIAL_TRY_MS, and the client's own limit would replace the error that lists the close elements.
        const _lt = officialError ? Math.min(timeout, 5000) : timeout;

        // Bring on screen (target without direction).
        if (type === "scroll_into_view") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          await scrollIntoViewIfNeeded(locator);
          await postActionWait(page, wait_after);
          return res.json({
            status: "success",
            strategy: "scroll_into_view",
            ..._landed("scroll_into_view"),
          });
        }

        // CLIC SMART (via smartClick)
        if (type === "click") {
          const {
            locator: clickedOn,
            frame,
            element,
            ...result
          } = await smartClick(page, selector!, {
            timeout: _lt,
            params: targetParams,
            position: point,
          });
          const ancestors = clickedOn
            ? await captureAncestors(clickedOn).catch(tolerated("action.captureAncestors", []))
            : [];
          await postActionWait(page, wait_after);
          const frames = req.session!._recorder?.recording && frame ? await framePath(frame) : [];
          await recordEvent(
            req.session,
            { action: "click", selector, url: page.url(), ...(frames.length ? { frames } : {}) },
            clickedOn,
          );
          return res.json({
            status: "success",
            ...result,
            url: page.url(),
            ancestors,
            ..._landed(result.strategy, element),
          });
        }

        // DOUBLE-CLIC
        if (type === "dblclick") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          await scrollIntoViewIfNeeded(locator);
          await locator.dblclick({ timeout: _lt, ...atPoint });
          await postActionWait(page, wait_after);
          return res.json({ status: "success" });
        }

        // CLIC DROIT
        if (type === "right_click") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          await scrollIntoViewIfNeeded(locator);
          await locator.click({ timeout: _lt, button: "right", ...atPoint });
          await postActionWait(page, wait_after);
          return res.json({ status: "success" });
        }

        // HOVER
        if (type === "hover") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          await scrollIntoViewIfNeeded(locator);
          await locator.hover({ timeout: _lt, ...atPoint });
          await postActionWait(page, wait_after);
          return res.json({ status: "success" });
        }

        // FILL: native input, contentEditable, React/Vue/Angular.
        if (type === "fill") {
          const resolved = await resolveFallback(page, selector!, { params: targetParams });
          let loc = resolved.locator;
          let fillMethod = "";

          // A label, span or div: the form field it goes with.
          const inputResolved = await resolveFormInput(page, loc, selector!);
          if (inputResolved) {
            loc = inputResolved.locator;
            fillMethod = `via-${inputResolved.method}→`;
          }

          const errors: string[] = [];

          // 1. contentEditable
          let isCE = false;
          try {
            const info = await loc.evaluate((el: HTMLElement) => ({
              tag: el.tagName.toLowerCase(),
              isCE: el.contentEditable === "true" || el.isContentEditable,
              isInput: ["input", "textarea"].includes(el.tagName.toLowerCase()),
            }));
            isCE = info.isCE;

            if (isCE) {
              await loc.click({ timeout: 3000 });
              await loc.evaluate((el, val: string) => {
                el.focus();
                el.innerHTML = "";
                el.textContent = val;
                ["input", "change", "blur"].forEach((ev) =>
                  el.dispatchEvent(new Event(ev, { bubbles: true })),
                );
              }, text!);
            } else {
              // Tentative fill Playwright
              await scrollIntoViewIfNeeded(loc);
              await loc.fill("", { timeout: 3000 });
              await loc.fill(text!, { timeout: _lt, force: true });
              await loc
                .evaluate((el) => {
                  ["input", "change", "blur"].forEach((ev) =>
                    el.dispatchEvent(new Event(ev, { bubbles: true })),
                  );
                })
                .catch(tolerated("action.evaluate"));
            }
            await postActionWait(page, wait_after);
            await recordEvent(req.session, { action: "fill", selector, value: text, url: page.url() }, loc);
            return res.json({
              status: "success",
              method: `${fillMethod}${isCE ? "contenteditable" : "fill"}`,
            });
          } catch (e) {
            if (e instanceof WaitAfterError) throw e;
            errors.push(`fill: ${(e as Error).message.substring(0, 80)}`);
          }

          // 2. Select all, then type
          try {
            await loc.click({ clickCount: 3, timeout: 3000 });
            await page.keyboard.press("Control+a");
            await page.keyboard.press("Backspace");
            await loc.type(text!, { delay: 30 });
            await postActionWait(page, wait_after);
            await recordEvent(req.session, { action: "fill", selector, value: text, url: page.url() }, loc);
            return res.json({ status: "success", method: `${fillMethod}ctrl-a-type` });
          } catch (e) {
            if (e instanceof WaitAfterError) throw e;
            errors.push(`ctrl+a: ${(e as Error).message.substring(0, 80)}`);
          }

          // 3. JS value and the native setter of React/Vue, on a real field only
          try {
            await loc.evaluate((el: ReactField, val: string) => {
              if (!["INPUT", "TEXTAREA"].includes(el.tagName))
                throw new Error(`<${el.tagName.toLowerCase()}> is not a text field`);
              // React native setter (works with React 16+, 17, 18)
              const nativeInput =
                Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value") ||
                Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
              if (nativeInput?.set) nativeInput.set.call(el, val);
              else el.value = val;
              // Dispatch comprehensive events for React/Vue/Angular
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
              el.dispatchEvent(new Event("blur", { bubbles: true }));
              // React synthetic events
              const tracker = el._valueTracker;
              if (tracker) tracker.setValue("");
            }, text!);
            await postActionWait(page, wait_after);
            await recordEvent(req.session, { action: "fill", selector, value: text, url: page.url() }, loc);
            return res.json({ status: "success", method: `${fillMethod}js-value` });
          } catch (e) {
            if (e instanceof WaitAfterError) throw e;
            errors.push(`js-value: ${(e as Error).message.substring(0, 80)}`);
          }

          // Feature 3+4: Smart retry + screenshot on failure
          const alternatives = await findAlternatives(page, selector!, 3).catch(
            tolerated("action.findAlternatives", []),
          );
          const ss = await screenshotOnFailure(ctx, page, req.sessionId);
          res.status(500).json({ error: `fill failed: ${errors.join(" | ")}`, alternatives, ...ss });
          return;
        }

        // TYPE (frappe humaine)
        if (type === "type") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          await locator.click({ timeout: 3000 });
          await locator.type(text!, { delay: 50 });
          await postActionWait(page, wait_after);
          return res.json({ status: "success" });
        }

        // CLAVIER
        if (type === "press") {
          if (selector) {
            const { locator } = await resolveFallback(page, selector, { params: targetParams });
            await locator.press(key!, { timeout: _lt });
          } else {
            await page.keyboard.press(key!);
          }
          await postActionWait(page, wait_after);
          void recordEvent(req.session, { action: "press", selector, key, url: page.url() });
          return res.json({ status: "success" });
        }

        // SELECT (natif)
        if (type === "select") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          // Same choice as the official path: the <option> are read, then one is selected.
          const picked = await selectOptionSmart(locator, {
            option_value,
            option_label,
            value,
            text,
            timeout: _lt,
          });
          await postActionWait(page, wait_after);
          void recordEvent(req.session, {
            action: "select",
            selector,
            value: picked.value,
            option_label: picked.label,
            selected: picked,
            url: page.url(),
          });
          return res.json({ status: "success", selected: picked, ..._landed("select") });
        }

        // CHECK/UNCHECK
        if (type === "check") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          try {
            await locator.check({ timeout: _lt });
          } catch (e) {
            await checkByScript(locator, true, e);
          }
          void recordEvent(req.session, { action: "check", selector, url: page.url() });
          return res.json({ status: "success" });
        }
        if (type === "uncheck") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          try {
            await locator.uncheck({ timeout: _lt });
          } catch (e) {
            await checkByScript(locator, false, e);
          }
          void recordEvent(req.session, { action: "uncheck", selector, url: page.url() });
          return res.json({ status: "success" });
        }

        // Expand or collapse (tree, accordion).
        if (type === "expand" || type === "collapse") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          const r = await expandTreeItem(page, locator, type === "expand", _lt);
          await postActionWait(page, wait_after);
          return res.json({ status: "success", ...r, ..._landed(type) });
        }

        // Drag and drop (same engine as the official path: dragTo → HTML5 → offset).
        if (type === "drag") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          const r = await performDrag(ctx, page, locator, req.body, _lt);
          await postActionWait(page, wait_after);
          return res.json({ status: "success", ...r, ..._landed("drag") });
        }

        // UPLOAD
        if (type === "upload") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          await locator.setInputFiles(uploadFiles!, { timeout: _lt });
          await recordEvent(
            req.session,
            { action: "upload", selector, files: uploadFiles!.map((f) => f.name), url: page.url() },
            locator,
          );
          return res.json({
            status: "success",
            uploaded: uploadFiles!.map((f) => ({ name: f.name, size: f.buffer.length })),
            ..._landed("upload"),
          });
        }

        // SCROLL
        if (type === "scroll") {
          const { locator } = await resolveFallback(page, selector!, { params: targetParams });
          await locator.evaluate((el, [x, y]) => el.scrollBy(x, y), offset(direction, amount ?? 500));
          return res.json({ status: "success" });
        }

        return res.status(400).json({ error: `Unknown action type: "${type}"` });
      } catch (e) {
        const code = errorDetails(e).code || errorCode((e as Error).message);
        const close_ =
          ["timeout", "element_not_visible", "element_disabled", "click_failed"].includes(code) &&
          req.body.selector
            ? await findAlternatives(req.session!.page, req.body.selector, 3).catch(
                tolerated("action.findAlternatives", []),
              )
            : [];
        replyError(res, e, close_.length ? { alternatives: close_ } : {});
      }
    },
  );
}
