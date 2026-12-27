// SPDX-License-Identifier: MIT
/** packages/contracts/src/habillage-script.ts — the inline script the core puts in every page, shared with the frontend tests that replay it. */
/** Pre-render script (`@habillage` marker). Right after the `elpis-habillages` template: settles the skin (the last one applied in this browser by apps/frontend/src/features/settings/skin.ts, otherwise the instance's default carried by the template; an enforced one always, in this browser's mode), leaves it on the template for the application, then sets sheets, font and body classes. Elsewhere (end of the head): the served sheet. */
export const SCRIPT_HABILLAGE = `(() => {
  try {
    const template = document.getElementById("elpis-habillages");
    let m = JSON.parse(template.dataset.skin);
    if (document.currentScript.previousElementSibling !== template) {
      for (const f of Array.isArray(m.f) ? m.f : [])
        if (/^\\/api\\/skins\\/[\\w\\/.-]+\\.css(\\?v=[\\w.-]*)?$/.test(f))
          document.write('<link rel="stylesheet" id="elpis-plugin-skin" data-habillage href="' + f + '">');
      return;
    }
    try {
      const last = JSON.parse(localStorage.getItem("elpis-habillage"));
      if (last && typeof last.id === "string") m = m.enforced ? { ...m, m: last.m } : last;
    } catch {}
    template.dataset.skin = JSON.stringify(m);
    const skin = m.id.startsWith("perso:") ? "perso" : m.id;
    const c = [];
    if (/^[a-z][a-z0-9_-]{0,31}$/.test(skin)) c.push("elpis-skin-" + skin);
    if (typeof m.p === "string" && /^[a-z][a-z0-9_-]{1,31}$/.test(m.p)) c.push("elpis-palette-" + m.p);
    const dark = m.m === "dark" || (m.m === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    if (dark) c.push("elpis-app-dark");
    if (dark || m.b === true) c.push("elpis-dark-surface");
    for (const l of template.content.querySelectorAll("link")) if (l.dataset.habillage === skin) document.write(l.outerHTML);
    const apply = () => document.body.classList.add(...c);
    if (document.body) apply();
    else new MutationObserver((_, o) => { if (document.body) { o.disconnect(); apply(); } }).observe(document.documentElement, { childList: true });
  } catch {}
})();`;
