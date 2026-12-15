// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/skin-sheet.ts — editor.css sheet of the active skin: linked on demand, the old one removed once the new one loads. */

const ID = "elpis-skin-editeur";
let latest = 0;

/** Sets the sheet `url` (empty: removes it); resolves once the sheet has loaded, even on failure. */
export function loadEditorSheet(url: string): Promise<void> {
  const token = ++latest;
  return new Promise((resolve) => {
    if (typeof document === "undefined") return resolve();
    const previous = document.getElementById(ID);
    if (!url) {
      previous?.remove();
      return resolve();
    }
    if (previous?.getAttribute("href") === url) return resolve();
    const link = document.createElement("link");
    link.setAttribute("rel", "stylesheet");
    link.setAttribute("href", url);
    const done = (): void => {
      if (token === latest) {
        previous?.remove();
        link.id = ID;
      } else link.remove();
      resolve();
    };
    link.onload = done;
    link.onerror = done;
    document.head.appendChild(link);
  });
}
