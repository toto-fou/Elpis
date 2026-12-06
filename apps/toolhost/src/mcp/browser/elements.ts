// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/elements.ts — `pw_find`, `pw_act` (crochets de la mémoire AX avant et après le geste) et `pw_chain` : cibles en DSL traduites pour le service. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import { messageErreur } from "@elpis/mcp";
import {
  buildLocatorPayload,
  clampItems,
  dslToByKw,
  dslToSelector,
  errPw,
  first,
  mergeTarget,
  mergeValue,
  parseTargetDsl,
  recordAction,
  waitPayload,
} from "@elpis/browser";
import type { ContexteAppel } from "@elpis/mcp-tools";

import { ouvrirAppel, rappelOngletActif, refusUrlAppel, urlApres } from "./appel";
import type { ServicesBrowser } from "./appel";
import { fichiersUpload } from "./fichiers";
import type {
  pwActArgumentsSchema,
  pwChainArgumentsSchema,
  pwFindArgumentsSchema,
} from "./browser-arguments-schema";
import type { z } from "zod";

type FindArgs = z.output<typeof pwFindArgumentsSchema>;
type ActArgs = z.output<typeof pwActArgumentsSchema>;
type ChainArgs = z.output<typeof pwChainArgumentsSchema>;

const NAV: Readonly<Record<string, string>> = {
  goto: "goto",
  back: "back",
  forward: "forward",
  reload: "reload",
};
const GESTES: Readonly<Record<string, string>> = {
  click: "click",
  fill: "fill",
  type: "type",
  clear: "clear",
  press: "press",
  select: "select_option",
  hover: "hover",
  check: "check",
  uncheck: "uncheck",
  focus: "focus",
  scroll: "scroll",
  scroll_to: "scroll_into_view",
  dblclick: "double_click",
  rclick: "right_click",
  upload: "upload",
  drag: "drag",
  expand: "expand",
  collapse: "collapse",
};
const BY_DSL: readonly (readonly [string, string])[] = [
  ["role", "by_role"],
  ["name", "by_name"],
  ["text", "by_text"],
  ["label", "by_label"],
  ["placeholder", "by_placeholder"],
  ["test_id", "by_test_id"],
  ["alt", "by_alt"],
  ["title", "by_title"],
  ["css", "by_css"],
  ["xpath", "by_xpath"],
];

/** Ordre des `by_*` dans le corps d'un geste de `pw_act` (celui de `_build_locator_payload`). */
const BY_ACT = [
  "by_role",
  "by_name",
  "by_text",
  "by_label",
  "by_placeholder",
  "by_test_id",
  "by_css",
  "by_xpath",
  "by_alt",
  "by_title",
] as const;

/** Paramètres `by_*` non nuls d'une cible DSL. */
export function byNonNuls(target: string): Dict {
  return Object.fromEntries(Object.entries(dslToByKw(target)).filter(([, v]) => v !== null));
}

/** `pw_find` : sans cible, inspection légère ; sinon `/locator` (DSL prioritaire, `max_items` l'emporte sur `max`). */
export function pwFind(s: ServicesBrowser) {
  return async (a: FindArgs, ctx: ContexteAppel): Promise<unknown> => {
    const o = await ouvrirAppel(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    const { client } = o.appel;
    const target = mergeTarget(a.target, a.selector);
    const seuls = [a.role, a.text, a.label, a.placeholder, a.test_id, a.css, a.xpath, a.alt, a.title];
    if (!target && !seuls.some((v) => v)) {
      const params: Dict = { session_id: a.session_id, level: "lite", skip_screenshot: "true" };
      if (a.max_items) params["max_items"] = clampItems(a.max_items);
      return client.req("GET", "/smart_inspect", { params });
    }
    const [charge] = buildLocatorPayload({
      target,
      role: a.role,
      name: a.name,
      text: a.text,
      label: a.label,
      placeholder: a.placeholder,
      test_id: a.test_id,
      css: a.css,
      xpath: a.xpath,
      alt: a.alt,
      title: a.title,
      nth: a.nth,
      max: a.max_items ? clampItems(a.max_items) : a.max,
    });
    charge["session_id"] = a.session_id;
    if (a.include_frames) charge["include_frames"] = true;
    return client.req("POST", "/locator", { json: charge });
  };
}

/** A value as text: itself when it is one, `""` otherwise. */
const texte = (v: unknown): string => (typeof v === "string" ? v : "");

/** The first non-empty text among the `cles` of `d` (a locator resolved from the arguments or a target), `""` otherwise. */
function texteDe(d: Dict, ...cles: string[]): string {
  for (const k of cles) if (texte(d[k])) return texte(d[k]);
  return "";
}

/** Rôle et nom retenus pour la mémoire AX d'un geste : paramètres, puis valeurs déduites du geste. */
function roleEtNom(geste: string, resolus: Dict): [string, string] {
  let role = texteDe(resolus, "role");
  let nom = texteDe(resolus, "name", "text", "label", "placeholder", "test_id");
  if (!role) {
    if (geste === "fill" || geste === "type") role = "textbox";
    else if (
      (geste === "click" || geste === "dblclick") &&
      texteDe(resolus, "text", "label", "test_id", "css")
    )
      role = "button";
    else if (geste === "select") role = "combobox";
    else if (geste === "check" || geste === "uncheck") role = "checkbox";
    else role = "generic";
  }
  if (!nom)
    nom = texteDe(resolus, "css", "xpath") || (texteDe(resolus, "ref") && `ref:${texteDe(resolus, "ref")}`);
  return [role, nom];
}

/** `pw_act` : `pick` (toute liste déroulante), navigation (garde de l'adresse ; ni élément ni transition AX), gestes sur une cible (`nth`, `strict`, fichiers du bac pour `upload` ; transition AX s'ils changent de page) ; page jointe au résultat. */
export function pwAct(s: ServicesBrowser) {
  return async (a: ActArgs, ctx: ContexteAppel): Promise<unknown> => {
    const o = await ouvrirAppel(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    const { client, ax } = o.appel;
    const sid = a.session_id;
    const geste = first(a.action, a.do);
    const v = mergeValue(a.value, a.v);
    const target = mergeTarget(a.target, a.selector);
    const urlAvant = ax !== null ? await client.axGetCurrentUrl(sid) : "";
    const observe = a.observe;
    if (geste === "pick") {
      const sel = dslToSelector(target);
      if (!sel)
        return errPw("target_required", "", {
          message: "pick needs to know WHICH dropdown to open.",
          fix: "pw_act(session_id, action='pick', target='css=#city', option_label='Lyon')",
        });
      if (!first(a.option_label, a.option_value, v))
        return errPw("option_required", "", {
          message: "pick needs the option to choose.",
          fix: "pass option_label='<visible text>' (or option_value=).",
        });
      const texte = a.option_label || v || "";
      const r = await client.req("POST", "/handle_dropdown", {
        json: {
          session_id: sid,
          selector: sel,
          option_text: texte,
          option_value: a.option_value || "",
          search_text: texte,
        },
        timeout: Math.max(client.delaiS, 25),
      });
      return client.finishAct(await rappelOngletActif(client, sid, r), sid, observe, a.max_items);
    }
    if (Object.hasOwn(NAV, geste)) {
      const url = a.url;
      if (geste === "goto") {
        const bloque = await refusUrlAppel(o.appel, url);
        if (bloque !== null) return bloque;
      }
      const r = await client.req("POST", "/action", {
        json: { session_id: sid, type: NAV[geste], url, ...waitPayload(a.wait_after) },
        timeout: Math.max(client.delaiS, 75),
      });
      return client.finishAct(r, sid, observe, a.max_items);
    }
    if (!geste)
      return errPw("action_required", "", {
        message: "pw_act needs to know WHICH gesture to perform.",
        fix: "pw_act(session_id, action='click'|'fill'|'press'|'goto'|…, target='role=button|name=Login'). action= (legacy synonym: do=) is required.",
      });
    if (!Object.hasOwn(GESTES, geste))
      return errPw(
        `action=${JSON.stringify(geste)} unknown`,
        `use: ${[...Object.keys(GESTES), ...Object.keys(NAV), "pick"].join("|")}`,
      );
    const [charge, resolus] = buildLocatorPayload({
      target,
      role: a.role,
      name: a.name,
      text: a.text,
      label: a.label,
      placeholder: a.placeholder,
      test_id: a.test_id,
      css: a.css,
      xpath: a.xpath,
      alt: a.alt,
      title: a.title,
      ref: a.ref,
    });
    const direction = a.direction;
    const amount = a.amount;
    const type =
      geste === "scroll" && target && !direction && amount === 0 ? "scroll_into_view" : GESTES[geste];
    const corps: Dict = { session_id: sid, type, ref: charge["ref"] };
    for (const by of BY_ACT) corps[by] = charge[by];
    Object.assign(corps, {
      text: v || null,
      value: v || null,
      key: v || null,
      ...waitPayload(a.wait_after),
    });
    if (a.option_label) corps["option_label"] = a.option_label;
    if (a.option_value) corps["option_value"] = a.option_value;
    if (typeof charge["nth"] === "number") corps["nth"] = charge["nth"];
    if (a.strict === true) corps["strict"] = true;
    if (geste === "upload") {
      const f = await fichiersUpload(a.files, o.appel.username);
      if ("refus" in f) return f.refus;
      corps["files"] = f.fichiers;
    }
    if (direction) corps["direction"] = direction;
    if (amount !== 0) corps["amount"] = amount;
    if (a.position !== null) corps["position"] = a.position;
    if (geste === "drag") {
      const vers = mergeTarget(a.to, "");
      if (vers) {
        corps["to"] = byNonNuls(vers);
        const selVers = dslToSelector(vers);
        if (selVers) corps["target_selector"] = selVers;
      } else if (!(direction || amount !== 0))
        return errPw("drag_destination_required", "", {
          message: "drag needs WHERE to drop.",
          fix: "pw_act(session_id, action='drag', target='css=#a', to='css=#b') — or direction=/amount= for an offset.",
        });
    }
    const repli = dslToSelector(target);
    if (repli) corps["selector"] = repli;
    const r = await rappelOngletActif(client, sid, await client.req("POST", "/action", { json: corps }));
    if (ax !== null) {
      try {
        const apres = await urlApres(client, r, sid);
        const [role, nom] = roleEtNom(geste, resolus);
        if (nom)
          await recordAction(ax, {
            url: apres,
            role,
            name: nom,
            result: r,
            locatorKw: resolus,
            urlBefore: urlAvant,
            ancestors: estDict(r) && Array.isArray(r["ancestors"]) ? r["ancestors"] : [],
          });
      } catch (e) {
        s.journal.warn(`[ax-hook] hook exception: ${messageErreur(e)}`);
      }
    }
    return client.finishAct(r, sid, observe, a.max_items);
  };
}

/** Étape de `pw_chain` pour le service : verbe en `type`, cible DSL en `by_*` plus sélecteur de repli, `v`/`value` vers `key`, `value` ou `text`. */
function etape(brute: Dict): Dict {
  const e: Dict = { ...brute };
  const prendre = (k: string): unknown => {
    const v = Object.hasOwn(e, k) ? e[k] : null;
    delete e[k];
    return v;
  };
  const verbe = texte(prendre("do")) || texte(prendre("type")) || texte(prendre("action"));
  if (verbe) e["type"] = verbe;
  const cible = e["target"];
  if (typeof cible === "string" && cible) {
    const d = parseTargetDsl(cible);
    const champ = (k: string): string => texte(d[k]);
    if (champ("ref")) e["ref"] = champ("ref");
    for (const [k, by] of BY_DSL) if (champ(k)) e[by] = champ(k);
    if (typeof d["nth"] === "number") e["nth"] = d["nth"];
    const repli = champ("ref")
      ? `ref:${champ("ref")}`
      : champ("test_id")
        ? `[data-testid="${champ("test_id")}"]`
        : champ("label")
          ? `label=${champ("label")}`
          : champ("placeholder")
            ? `placeholder=${champ("placeholder")}`
            : champ("text") ||
              champ("css") ||
              (champ("xpath") ? `xpath=${champ("xpath")}` : champ("role") && champ("name"));
    // Cible sans clé (`#resultats`, un texte) : lue par le service comme un sélecteur ou un texte, jamais perdue.
    const nue = Object.keys(d).length === 0 ? cible.trim() : "";
    if ((repli || nue) && !Object.hasOwn(e, "selector")) e["selector"] = repli || nue;
    delete e["target"];
  }
  const choix = e["type"] === "select" || e["type"] === "select_option";
  let v = prendre("v");
  if (v === null && !choix) v = prendre("value");
  if (v !== null) {
    const cle = e["type"] === "press" ? "key" : choix ? "value" : "text";
    if (e[cle] === undefined || e[cle] === null || e[cle] === "") e[cle] = v;
  }
  return e;
}

/** Transitions des étapes de `/chain` qui ont changé de page (`navigated`, `url_before`, `url`) apprises par la mémoire AX, comme un geste de pw_act. */
async function apprendreEtapes(s: ServicesBrowser, ax: Base, actions: Dict[], r: unknown): Promise<void> {
  if (!estDict(r) || !Array.isArray(r["results"])) return;
  for (const res of r["results"] as unknown[]) {
    if (!estDict(res) || res["navigated"] !== true || res["success"] === false) continue;
    const brute = actions[Number(res["step"])];
    if (!estDict(brute)) continue;
    try {
      const resolus = parseTargetDsl(mergeTarget(brute["target"] as string, brute["selector"] as string));
      const geste = String(first(brute["do"], brute["action"], brute["type"]) || res["action"] || "");
      const [role, nom] = roleEtNom(geste, resolus);
      if (nom)
        await recordAction(ax, {
          url: String(res["url"] ?? ""),
          role,
          name: nom,
          result: res,
          locatorKw: resolus,
          urlBefore: String(res["url_before"] ?? ""),
        });
    } catch (e) {
      s.journal.warn(`[ax-hook] chain step hook exception: ${messageErreur(e)}`);
    }
  }
}

/** `pw_chain` : étapes traduites et jouées en un aller-retour (`/chain`), étapes qui ont navigué apprises (mémoire AX), page jointe au résultat. */
export function pwChain(s: ServicesBrowser) {
  return async (a: ChainArgs, ctx: ContexteAppel, brut: Dict): Promise<unknown> => {
    const o = await ouvrirAppel(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    const { client, ax } = o.appel;
    const actions = (Array.isArray(brut["actions"]) ? brut["actions"] : a.actions) as Dict[];
    if (!actions.length) return errPw("actions[] required", "pass a non-empty list of action steps");
    const r = await client.req("POST", "/chain", {
      json: {
        session_id: a.session_id,
        actions: actions.map(etape),
        stop_on_error: a.stop_on_error,
        screenshot_on_fail: a.screenshot_on_fail,
      },
      timeout: Math.max(client.delaiS, 60),
    });
    if (ax !== null) await apprendreEtapes(s, ax, actions, r);
    return client.finishAct(r, a.session_id, a.observe, a.max_items);
  };
}
