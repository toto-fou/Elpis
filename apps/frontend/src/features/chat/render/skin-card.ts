// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/render/skin-card.ts — card of an ```elpis-skin block: automatic check by the server, preview, import, import and apply, fix request; the model's JSON never goes into HTML. */
import type { CorpsPerso, RapportPerso } from "@elpis/contracts";

import {
  parseSkinBlock,
  requestCorrection,
  importSkin,
  importMessage,
  unreadableBlockMessage,
  correctionMessage,
  skinName,
  openSkinPreview,
  skinSwatches,
  verifySkin,
} from "../../settings/personal-skins.ts";
import type { VerificationResult } from "../../settings/personal-skins.ts";
import { t } from "../../../platform/i18n";

const CACHE_MAX = 50;
// One check per block content: chat re-renders do not call the server again.
const checks = new Map<string, Promise<VerificationResult>>();

function checkOnce(text: string, body: CorpsPerso): Promise<VerificationResult> {
  const known = checks.get(text);
  if (known) return known;
  const p = verifySkin(body);
  if (checks.size >= CACHE_MAX) checks.delete(checks.keys().next().value as string);
  checks.set(text, p);
  void p.then((r) => {
    if (!r.ok) checks.delete(text);
  });
  return p;
}

const PRIMARY_CLASS = "skl-btn bg-blue-600 text-white hover:bg-blue-700";
const SECONDARY_CLASS = "skl-btn skl-btn--secondary";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  classe: string,
  text = "",
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = classe;
  if (text) e.textContent = text;
  return e;
}

function button(label: string, iconClass: string, classe: string, click: () => void): HTMLButtonElement {
  const b = el("button", classe);
  b.type = "button";
  const i = el("i", "ph " + iconClass);
  b.append(i, " " + label);
  b.onclick = click;
  return b;
}

function list(items: readonly string[], classe: string): HTMLUListElement {
  const ul = el("ul", "list-disc pl-5 text-xs space-y-0.5 " + classe);
  for (const item of items) ul.appendChild(el("li", "", item));
  return ul;
}

/** Replaces the `pre` with the card and starts the check. */
export function skinCard(pre: HTMLElement, rawText: string): void {
  const card = el("div", "carte-skin rounded-xl border border-slate-200 bg-white p-3 mb-4 space-y-2");
  card.setAttribute("data-carte-skin", "1");
  const head = el("div", "flex items-center gap-2 flex-wrap");
  const pills = el("span", "inline-flex gap-0.5");
  const title = el("strong", "text-sm text-slate-800", t("chat:render.skin_card.title"));
  const state = el("span", "text-xs text-slate-500", t("chat:render.skin_card.checking"));
  state.setAttribute("role", "status");
  head.append(pills, title, state);
  const details = el("div", "space-y-1");
  const actions = el("div", "flex items-center gap-2 flex-wrap");
  const feedback = el("div", "text-xs text-slate-600");
  feedback.setAttribute("role", "status");
  card.append(head, details, actions, feedback);
  pre.replaceWith(card);

  const parsed = parseSkinBlock(rawText);
  if (!parsed.ok) {
    state.textContent = t("chat:render.skin_card.unreadable");
    details.appendChild(list([parsed.error], "text-red-600"));
    actions.appendChild(
      button(t("chat:render.skin_card.ask_fix"), "ph-wrench", SECONDARY_CLASS, () =>
        requestCorrection(unreadableBlockMessage(parsed.error)),
      ),
    );
    return;
  }
  const body = parsed.body;
  title.textContent = skinName(body);
  for (const c of skinSwatches(body)) {
    const p = el("span", "w-4 h-4 rounded-full border border-slate-300 inline-block");
    p.style.backgroundColor = c;
    pills.appendChild(p);
  }

  const runImport = async (overwrite: boolean, apply: boolean): Promise<void> => {
    feedback.textContent = t("chat:render.skin_card.importing");
    const r = await importSkin(body, { overwrite, apply: apply });
    feedback.textContent = importMessage(r);
    if (r.type === "existe")
      feedback.appendChild(
        button(
          t("chat:render.skin_card.replace"),
          "ph-arrows-clockwise",
          SECONDARY_CLASS + " ml-2",
          () => void runImport(true, apply),
        ),
      );
  };

  const mountResult = (report: RapportPerso): void => {
    const n = report.erreurs.length;
    state.textContent =
      n === 0 ? t("chat:render.skin_card.valid") : t("chat:render.skin_card.problems", { count: n });
    state.className = "text-xs font-medium " + (n === 0 ? "text-emerald-600" : "text-red-600");
    if (n) details.appendChild(list(report.erreurs, "text-red-600"));
    if (report.avertissements.length) details.appendChild(list(report.avertissements, "text-amber-600"));
    const imported = button(
      t("chat:render.skin_card.import"),
      "ph-download-simple",
      SECONDARY_CLASS,
      () => void runImport(false, false),
    );
    const applied = button(
      t("chat:render.skin_card.import_apply"),
      "ph-check",
      PRIMARY_CLASS,
      () => void runImport(false, true),
    );
    imported.disabled = applied.disabled = n > 0;
    actions.append(
      button(t("chat:render.skin_card.preview"), "ph-eye", SECONDARY_CLASS, () =>
        openSkinPreview(body, report),
      ),
      imported,
      applied,
    );
    if (n > 0)
      actions.appendChild(
        button(t("chat:render.skin_card.ask_fix"), "ph-wrench", SECONDARY_CLASS, () =>
          requestCorrection(correctionMessage(body, report)),
        ),
      );
  };

  void checkOnce(rawText, body).then((v) => {
    if (!card.isConnected) return;
    if (!v.ok) {
      state.textContent = t("chat:render.skin_card.unverified");
      details.appendChild(list([v.message], "text-red-600"));
      return;
    }
    mountResult(v.report);
  });
}
