// SPDX-License-Identifier: MIT
/** services/browser/src/routes/action.ts — /action : un geste sur une cible, avec la navigation et les téléchargements qu'il déclenche. */
import type { Application, Request, Response } from "express";
import type { Locator, Response as ReponsePw } from "playwright";

import { screenshotOnFailure } from "../captures.ts";
import type { ServiceContext } from "../contexte.ts";
import { repondreRefus } from "../destinations.ts";
import { refusUrl } from "../url_guard.ts";
import { cheminCadres, recordEvent } from "../enregistrement.ts";
import { detailsNavigation } from "../evenements.ts";
import {
  decalage,
  expandTreeItem,
  fichiersUpload,
  performDrag,
  postActionWait,
  revenirApresEchec,
  selectOptionSmart,
  urlApresEchec,
  WaitAfterError,
} from "../gestes.ts";
import {
  captureAncestors,
  resolveFormInput,
  safeRemoveOverlays,
  scrollIntoViewIfNeeded,
  smartClick,
} from "../interaction.ts";
import type { ElementClique } from "../interaction.ts";
import {
  ACTION_TIMEOUT_MS,
  NOT_FOUND_GRACE_MS,
  attendrePresence,
  candidatsCible,
  cocherParScript,
  decrireNoeud,
  erreurIntrouvable,
  findAlternatives,
  resolveRef,
  resoudreCible,
  resoudreRepli,
  trouveParRepli,
} from "../localisateur.ts";
import type { CibleResolue } from "../localisateur.ts";
import { authHint, classifyNavOutcome, estPageErreur } from "../nav_util.ts";
import {
  detailsErreur,
  intercepteurs,
  repondreErreur,
  suiviNavigationGeste,
  suiviTelechargements,
} from "../requete.ts";
import { aUneCible, codeErreur, describeLocator, paramsDe } from "../result_util.ts";
import type { ParamsCible } from "../result_util.ts";
import { OFFICIAL_TRY_MS } from "../sessions.ts";
import { networkQuiet, tolerated } from "../best-effort.ts";

/** Corps de /action : le geste, sa cible (ref, by_*, sélecteur de repli) et ses options (champs de glisser lus par performDrag). */
interface CorpsAction extends ParamsCible {
  type: string;
  text?: string;
  key?: string;
  url?: string;
  /** Point de clic {x, y} dans la cible. */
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
  to?: ParamsCible;
}

/** Cible comptée avant le geste : par ref, ou résolue depuis by_* (resoudreCible). */
type CibleComptee = Pick<CibleResolue, "loc" | "n" | "nameMatch" | "partial" | "params" | "refBase">;

/** Champ texte rempli par script : React garde sa dernière valeur dans `_valueTracker`. */
type ChampReact = (HTMLInputElement | HTMLTextAreaElement) & {
  _valueTracker?: { setValue(v: string): void };
};

/** Une voie tentée pour atteindre la cible, listée dans la réponse. */
interface Tentative {
  via: string;
  ok: boolean;
  ms?: number;
  error?: string;
}

export function registerActionRoutes(app: Application, ctx: ServiceContext) {
  const { getSession, autoSnapshot } = intercepteurs(ctx);
  // ======================== ACTIONS ========================
  app.post(
    "/action",
    getSession,
    autoSnapshot,
    suiviTelechargements,
    suiviNavigationGeste,
    async (req: Request<CorpsAction>, res: Response): Promise<Response | void> => {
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
        const { ref, nth: _nth, ...by } = paramsDe(req.body);
        const strict = req.body.strict === true;
        const nth =
          Number.isInteger(req.body.nth) && req.body.nth! >= 0 && !String(ref || "").includes("#")
            ? req.body.nth!
            : null;
        // Le chemin « locator officiel » et le chemin « selector » n'ont jamais
        // parlé le même dialecte : le premier accepte double_click/rclick/
        // scroll_into_view, le second ne connaît que dblclick/right_click/
        // scroll. Tant que le repli n'existait pas, ça ne se voyait pas. Une
        // seule table d'alias, appliquée en entrée.
        const _TYPE_ALIASES: Record<string, string> = {
          double_click: "dblclick",
          rclick: "right_click",
          select_option: "select",
          scroll_to: "scroll_into_view",
        };
        const type = _TYPE_ALIASES[rawType] || rawType;
        // Point de clic dans la cible ({x, y} depuis son coin haut gauche : canvas, carte), pour click, dblclick, rclick et hover.
        const point = position ?? null;
        if (point && !(Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.y >= 0))
          return res.status(400).json({
            error: "position must be {x, y}: pixels from the top-left corner of the target, 0 or more.",
            code: "invalid_position",
          });
        const auPoint = point ? { position: { x: point.x, y: point.y } } : {};
        let selectedOption: Awaited<ReturnType<typeof selectOptionSmart>> | null = null;
        let officialError: string | null = null; // renseigné quand on retombe sur smartResolve
        let extra: Record<string, unknown> = {}; // champs additionnels du résultat (expanded, drag…)
        const _t0 = Date.now();

        // NAVIGATION
        if (type === "goto") {
          // BUG FIX (Playwright 500 sur http://IP:port) : on ne laisse plus
          // l'exception de goto remonter au catch externe (500 opaque). On la
          // capture et on classe le résultat (cf. nav_util.classifyNavOutcome) :
          // succès, succès partiel (page atteinte malgré un timeout de
          // load-state), ou erreur de navigation propre (502).
          const _motif = refusUrl(targetUrl);
          if (_motif) return repondreRefus(res, targetUrl, _motif);
          const prevUrl = page.url();
          let navError: string | null = null,
            gotoResp: ReponsePw | null = null;
          try {
            gotoResp = await page.goto(targetUrl!, { waitUntil: "domcontentloaded", timeout: 60000 });
          } catch (e) {
            navError = (e as Error).message;
          }
          // ROBUSTESSE : après un goto en ERREUR (ex. timeout sur IP black-hole
          // non-routable), la frame reste « loading » et les opérations qui
          // font page.evaluate (safeRemoveOverlays) ou attendent le réseau
          // BLOQUENT jusqu'à l'abandon TCP de l'OS (~minutes). On saute donc
          // ces étapes quand navError, et on lit page.url() de façon défensive.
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
          // Échec : Chromium engage sa page d'erreur à la place de la page courante ; on revient à celle-ci.
          let restored = false;
          if (navError) {
            landed = await urlApresEchec(page, prevUrl);
            if (estPageErreur(landed) && prevUrl && prevUrl !== "about:blank" && !estPageErreur(prevUrl)) {
              landed = await revenirApresEchec(page, landed, req.recuA! + 70000);
              restored = !estPageErreur(landed);
            }
          }
          const outcome = classifyNavOutcome(targetUrl!, prevUrl, landed, navError, { restored });
          // GUIDAGE MODÈLE : une page en 401/407 est protégée par une auth HTTP ; l'indice renvoie au secret attaché (pw_session start), jamais à un mot de passe.
          // Toute réponse rend aussi son statut (un 404 reste un succès), l'adresse finale et un certificat douteux.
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

        // Upload : contenus validés AVANT toute résolution (un refus ne doit pas passer par le repli).
        let uploadFiles: ReturnType<typeof fichiersUpload> | null = null;
        if (type === "upload") {
          try {
            uploadFiles = fichiersUpload(files);
          } catch (e) {
            return res.status(400).json({ error: (e as Error).message, ...detailsErreur(e) });
          }
        }

        // ── Résolution prioritaire : ref ou by_* (API officielle) ──
        // Si on a un ref ou des params by_*, on utilise un Locator officiel
        // au lieu de passer par smartClick (qui parse une chaîne CSS ambiguë).
        // → Fiabilité maximale, mappe direct sur l'API Playwright.
        let officialLocator: Locator | null = null;
        // Cible COMPTÉE avant le geste : absente → element_not_found rapide ; plusieurs → matched + warning, ou refus strict.
        let cible: CibleComptee | null = null;
        let cibleParams: ParamsCible | null = null;
        // Attente de présence : le délai explicite de l'appelant (qui peut l'allonger), sinon 2 s.
        const graceMs = Number(req.body.timeout) > 0 ? Number(req.body.timeout) : NOT_FOUND_GRACE_MS;
        if (ref) {
          // Format ref : "loc_xxx" ou "loc_xxx#N" (index)
          const [baseRef, idxStr] = String(ref).split("#");
          let loc = resolveRef(ctx, baseRef!, page, req.sessionId);
          if (loc && idxStr !== undefined) loc = loc.nth(parseInt(idxStr, 10));
          if (!loc) {
            return res
              .status(404)
              .json({ error: `Ref expired or invalid: ${ref}. Re-call pw_find.`, code: "ref_expired" });
          }
          cible = {
            loc,
            n: await attendrePresence(loc, graceMs),
            nameMatch: null,
            params: {},
            refBase: baseRef!,
          };
          if (cible.n === 0)
            return res.status(404).json({
              error: `The element of ref ${ref} is no longer on the page. Re-call pw_find.`,
              code: "ref_expired",
            });
        } else if (aUneCible(req.body)) {
          cibleParams = by;
          cible = await resoudreCible(page, cibleParams, graceMs);
        }
        if (cible && cible.n === 0) {
          if (!(rawSelector && (await trouveParRepli(page, rawSelector)))) {
            const e = await erreurIntrouvable(page, cibleParams, rawSelector);
            return res.status(404).json({ error: e.message, ...detailsErreur(e), url: page.url() });
          }
          officialError = "no element matches the official locator";
        } else if (cible) {
          const expr = ref ? `ref ${ref}` : describeLocator(cible.params, { first: false });
          if (nth !== null && nth >= cible.n) {
            return res.status(404).json({
              error: `nth=${nth} but only ${cible.n} element(s) match ${expr}.`,
              code: "element_not_found",
              matched: cible.n,
              fix: `Use nth between 0 and ${cible.n - 1}.`,
            });
          }
          if (cible.n > 1 && nth === null && strict) {
            const candidates = await candidatsCible(ctx, cible.loc, req.sessionId!, cible.params, cible.n, {
              refBase: cible.refBase,
            });
            return res.status(409).json({
              error: `${cible.n} elements match ${expr}; strict=true refuses to pick one.`,
              code: "ambiguous_target",
              matched: cible.n,
              candidates,
              fix: "Pass ref= of the right candidate, add |nth=K (0-based) to the target, or use a more precise target.",
            });
          }
          officialLocator = nth !== null ? cible.loc.nth(nth) : cible.loc.first();
          const avis: string[] = [];
          if (cible.n > 1 && nth === null)
            avis.push(
              `${cible.n} elements match ${expr}; acted on the first. Pass strict=true to refuse ambiguous targets, or add |nth=K / use a ref from pw_find.`,
            );
          else if (cible.n > 1)
            avis.push(
              `${cible.n} elements match ${expr}; acted on nth=${nth} (0-based). A position breaks when the list changes: prefer a ref from pw_find or a more precise target.`,
            );
          if (cible.nameMatch === "substring") {
            const vu = await officialLocator.evaluate(decrireNoeud).catch(tolerated("action.evaluate", null));
            avis.push(
              `No ${by.by_role} is named exactly "${by.by_name}"; matched by substring${vu && vu.name ? ` ("${vu.name}")` : ""}.`,
            );
          }
          extra = {
            ...extra,
            matched: cible.n,
            ...(cible.nameMatch === "substring" || cible.partial! > cible.n
              ? { name_match: cible.nameMatch }
              : {}),
            ...(avis.length ? { warning: avis.join(" ") } : {}),
          };
        }

        // ── Actions page-level (sans cible) ──
        // press, type sans cible → utilise page.keyboard (focus actuel)
        if (!officialLocator && !rawSelector) {
          // DÉFILEMENT DE PAGE. `scroll_into_view` sans cible n'était traité
          // NULLE PART : la requête traversait tout le handler pour finir en
          // 400 « Type d'action inconnu ». Il n'existait donc aucun moyen de
          // faire défiler la page — bloquant sur toute liste virtualisée ou
          // à défilement infini (audit 2026-08-08).
          if (type === "scroll" || type === "scroll_into_view") {
            const dir = direction || "down";
            const amt = amount === undefined ? 500 : amount;
            const [dxs, dys] = decalage(dir, amt);
            // window.scrollBy, PAS mouse.wheel : la molette fait défiler ce
            // qui se trouve SOUS LE CURSEUR. Si la souris est restée sur un
            // panneau à ascenseur après un clic, un « défile la page »
            // faisait défiler ce panneau — non déterministe, et invisible
            // dans le résultat (constaté en repassant les outils en direct).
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
            // Audit tools web 2026-09-05 — sur une appli GWT/desktop-like la
            // PAGE ne défile pas (max_y:0) : tout se passe dans un
            // ScrollPanel. Mesuré `scroll page down 800 → y:0 max_y:0` avec
            // deux panneaux internes défilables. On défile alors le plus
            // grand conteneur défilable visible, et on le NOMME.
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
                      // Chemin positionnel ancré (premier id stable ou body) —
                      // la MÊME chaîne que `scrollables` dans inspect, pour que
                      // le modèle retrouve son panneau d'un appel à l'autre.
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
                        const par: Element | null = cur.parentElement;
                        if (!par) {
                          parts.unshift(tag);
                          break;
                        }
                        parts.unshift(`${tag}:nth-child(${Array.from(par.children).indexOf(cur) + 1})`);
                        cur = par;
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

        // Si on a un Locator officiel, on l'utilise directement sur l'action
        if (officialLocator) {
          // When a fallback `selector` is given, the official try must
          // FAIL FAST: otherwise it burns the 10 s budget, the tool client
          // cuts, and the fallback, which would have found it, never runs.
          // Measured on a field in an <iframe>: tool-side timeout while
          // smartResolveLocator resolves it (audit 2026-08-08).
          const officialTimeout = rawSelector ? Math.min(timeout, OFFICIAL_TRY_MS) : timeout;
          const _t = officialTimeout;
          const cadresAvant = req.session!._recorder?.recording ? await cheminCadres(officialLocator) : [];
          try {
            if (type === "click") {
              await officialLocator.click({ timeout: _t, ...auPoint });
              // Un treeitem / disclosure dit s'il s'est ouvert : sans ça un
              // clic « réussi » qui n'a fait que SÉLECTIONNER passait pour
              // un dépliage (audit tools web 2026-09-05).
              const _ae = await officialLocator
                .getAttribute("aria-expanded", { timeout: 500 })
                .catch(tolerated("action.getAttribute", null));
              if (_ae !== null && _ae !== undefined) extra.expanded = _ae === "true";
            } else if (type === "dblclick") {
              await officialLocator.dblclick({ timeout: _t, ...auPoint });
            } else if (type === "right_click") {
              await officialLocator.click({ timeout: _t, button: "right", ...auPoint });
            } else if (type === "hover") {
              await officialLocator.hover({ timeout: _t, ...auPoint });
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
              // Cible + direction = défiler DANS ce conteneur (liste
              // virtualisée, panneau à ascenseur), pas l'amener à l'écran.
              await officialLocator.evaluate(
                (el, [x, y]) => el.scrollBy(x, y),
                decalage(direction, amount ?? 500),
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
                error: `Action '${type}' incompatible avec API Playwright officielle. Utilise selector= au lieu de by_*/ref.`,
              });
            }
            await postActionWait(page, wait_after);
            // AX Memory: captures the locator's ancestor chain
            // to build the multi-level DOM hierarchy on the caller side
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
                // L'option RÉELLEMENT choisie — le rejeu n'écrit plus
                // selectOption('') (audit tools web 2026-09-05).
                ...(selectedOption
                  ? {
                      value: selectedOption.value,
                      option_label: selectedOption.label,
                      selected: selectedOption,
                    }
                  : {}),
                ...(uploadFiles ? { files: uploadFiles.map((f) => f.name) } : {}),
                ...(cadresAvant.length ? { frames: cadresAvant } : {}),
                url: page.url(),
                ref,
              },
              officialLocator,
            );
            return res.json({
              status: "success",
              strategy: ref ? "ref" : "by_official",
              // Ce que le service a RÉELLEMENT résolu, et par quel chemin :
              // un succès par repli n'est plus indiscernable d'un succès
              // direct (audit tools web 2026-09-05).
              resolved_selector: describeLocator(
                ref ? { ref } : { ...cible!.params, ...(nth !== null ? { nth } : {}) },
                { first: true },
              ),
              attempts: [{ via: ref ? "ref" : "official", ok: true, ms: Date.now() - _t0 }],
              url: page.url(),
              ...(selectedOption ? { selected: selectedOption } : {}),
              ...extra,
              ancestors: ancestors,
            });
          } catch (e) {
            // ── REPLI sur l'échelle « smart » ──────────────────────────
            // Un locator officiel qui échoue renvoyait un 500 sec. Or
            // l'échelle smartResolveLocator sait faire ce que l'API
            // officielle ne fait pas : remonter du texte vers l'ancêtre
            // porteur du handler (applis GWT/GXT en <div>), chercher DANS
            // les iframes, retomber sur aria-label/placeholder/title. Elle
            // était morte depuis la couche outil, qui n'envoie que des
            // by_* (audit 2026-08-08). On l'utilise maintenant comme
            // second souffle quand — et seulement quand — l'appelant a
            // joint un `selector` de repli.
            //
            // `notASelect` est une erreur de DIAGNOSTIC (« ce n'est pas un
            // <select>, utilise pick ») : la répéter via l'autre chemin ne
            // ferait que la rendre plus confuse.
            if (rawSelector && !(e as { notASelect?: boolean }).notASelect) {
              console.log(
                `[action] official KO (${(e as Error).message.slice(0, 80)}) → repli smartResolve sur ${rawSelector}`,
              );
              officialLocator = null;
              officialError = (e as Error).message;
            } else {
              const shot = await screenshotOnFailure(ctx, page, req.sessionId);
              return res.status(500).json({ error: (e as Error).message, ...shot, ...detailsErreur(e) });
            }
          }
        }

        // ── Sinon, fallback sur le code existant (selector= chaîne) ──
        const selector = rawSelector;
        // Quand on arrive ici APRÈS l'échec d'un locator officiel, on le dit :
        // sans ça, un succès par repli est indiscernable d'un succès direct et
        // personne ne voit que la cible demandée était mauvaise.
        const _fb: { fallback_after?: string; attempts?: Tentative[] } = officialError
          ? {
              fallback_after: officialError.slice(0, 200),
              attempts: [{ via: "official", ok: false, error: officialError.slice(0, 120) }],
            }
          : {};
        // Chaque réponse de repli complète la liste des tentatives : la dernière
        // est celle qui a atterri (via = stratégie smartResolve).
        const _landed = (via: string, element: ElementClique | null = null) => ({
          ..._fb,
          attempts: [
            ...(_fb.attempts || []),
            { via: `smart:${via || "selector"}`, ok: true, ms: Date.now() - _t0 },
          ],
          resolved_selector: describeLocator({ selector }, { first: true }),
          ...(element ? { resolved_element: element } : {}),
        });
        // Budget du repli : l'essai officiel a déjà consommé jusqu'à
        // OFFICIAL_TRY_MS. Sans plafond ici, une cible RÉELLEMENT absente
        // dépassait le budget du client, qui rendait « Timeout (10s) » à la
        // place de l'erreur serveur — laquelle liste les éléments proches.
        const _lt = officialError ? Math.min(timeout, 5000) : timeout;

        // AMENER À L'ÉCRAN (cible + pas de direction)
        if (type === "scroll_into_view") {
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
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
            locator: cliqueSur,
            cadre,
            element,
            ...result
          } = await smartClick(page, selector!, {
            timeout: _lt,
            params: cibleParams,
            position: point,
          });
          const ancestors = cliqueSur
            ? await captureAncestors(cliqueSur).catch(tolerated("action.captureAncestors", []))
            : [];
          await postActionWait(page, wait_after);
          const cadres = req.session!._recorder?.recording && cadre ? await cheminCadres(cadre) : [];
          await recordEvent(
            req.session,
            { action: "click", selector, url: page.url(), ...(cadres.length ? { frames: cadres } : {}) },
            cliqueSur,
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
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          await scrollIntoViewIfNeeded(locator);
          await locator.dblclick({ timeout: _lt, ...auPoint });
          await postActionWait(page, wait_after);
          return res.json({ status: "success" });
        }

        // CLIC DROIT
        if (type === "right_click") {
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          await scrollIntoViewIfNeeded(locator);
          await locator.click({ timeout: _lt, button: "right", ...auPoint });
          await postActionWait(page, wait_after);
          return res.json({ status: "success" });
        }

        // HOVER
        if (type === "hover") {
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          await scrollIntoViewIfNeeded(locator);
          await locator.hover({ timeout: _lt, ...auPoint });
          await postActionWait(page, wait_after);
          return res.json({ status: "success" });
        }

        // FILL — gère input natif, contentEditable, React/Vue/Angular
        if (type === "fill") {
          const resolved = await resoudreRepli(page, selector!, { params: cibleParams });
          let loc = resolved.locator;
          let fillMethod = "";

          // ── Smart label→input resolution ──
          // If the resolved element is a label/span/div (not an input),
          // try to find the associated form input
          const inputResolved = await resolveFormInput(page, loc, selector!);
          if (inputResolved) {
            loc = inputResolved.locator;
            fillMethod = `via-${inputResolved.method}→`;
          }

          const errors: string[] = [];

          // Tentative 1 : vérifier si contentEditable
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

          // Tentative 2 : Sélectionner tout + type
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

          // Tentative 3 : JS value + React/Vue native setter, sur un vrai champ seulement
          try {
            await loc.evaluate((el: ChampReact, val: string) => {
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
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          await locator.click({ timeout: 3000 });
          await locator.type(text!, { delay: 50 });
          await postActionWait(page, wait_after);
          return res.json({ status: "success" });
        }

        // CLAVIER
        if (type === "press") {
          if (selector) {
            const { locator } = await resoudreRepli(page, selector, { params: cibleParams });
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
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          // Même résolution sans essai-erreur que la branche officielle : on
          // lit les <option> puis on choisit. L'ancien code enchaînait deux
          // selectOption avec le timeout PLEIN chacun (10 s + 10 s).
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
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          try {
            await locator.check({ timeout: _lt });
          } catch (e) {
            await cocherParScript(locator, true, e);
          }
          void recordEvent(req.session, { action: "check", selector, url: page.url() });
          return res.json({ status: "success" });
        }
        if (type === "uncheck") {
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          try {
            await locator.uncheck({ timeout: _lt });
          } catch (e) {
            await cocherParScript(locator, false, e);
          }
          void recordEvent(req.session, { action: "uncheck", selector, url: page.url() });
          return res.json({ status: "success" });
        }

        // DÉPLIER / REPLIER (arbre, accordéon)
        if (type === "expand" || type === "collapse") {
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          const r = await expandTreeItem(page, locator, type === "expand", _lt);
          await postActionWait(page, wait_after);
          return res.json({ status: "success", ...r, ..._landed(type) });
        }

        // DRAG & DROP (même moteur que le chemin officiel : dragTo → HTML5 → décalage)
        if (type === "drag") {
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          const r = await performDrag(ctx, page, locator, req.body, _lt);
          await postActionWait(page, wait_after);
          return res.json({ status: "success", ...r, ..._landed("drag") });
        }

        // UPLOAD
        if (type === "upload") {
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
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
          const { locator } = await resoudreRepli(page, selector!, { params: cibleParams });
          await locator.evaluate((el, [x, y]) => el.scrollBy(x, y), decalage(direction, amount ?? 500));
          return res.json({ status: "success" });
        }

        return res.status(400).json({ error: `Type d'action inconnu: "${type}"` });
      } catch (e) {
        const code = detailsErreur(e).code || codeErreur((e as Error).message);
        const proches =
          ["timeout", "element_not_visible", "element_disabled", "click_failed"].includes(code) &&
          req.body.selector
            ? await findAlternatives(req.session!.page, req.body.selector, 3).catch(
                tolerated("action.findAlternatives", []),
              )
            : [];
        repondreErreur(res, e, proches.length ? { alternatives: proches } : {});
      }
    },
  );
}
