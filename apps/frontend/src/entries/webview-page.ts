// SPDX-License-Identifier: MIT
/** apps/frontend/src/entries/webview-page.ts — start of every page of a previewed application, and of its workers: written inside the page by the core, it stands alone in one file. */
import { addressesOf } from "../features/web-preview/addresses";
import type { PreviewedServer } from "../features/web-preview/addresses";
import { showPage, tell } from "../features/web-preview/document";
import { adaptNetwork, adaptWorkers, adaptWorkerScope } from "../features/web-preview/network";
import { keepCookies, keepStorages } from "../features/web-preview/storage";

declare const ELPIS_VIEW: PreviewedServer;

const { worker } = ELPIS_VIEW;
if (worker === undefined) {
  // With the origin of Elpis, the application would act as the account: nothing is shown.
  if (window.origin !== "null") throw new Error("[preview] the page is not isolated");
  const addresses = addressesOf(ELPIS_VIEW, location, () => document.baseURI);
  adaptWorkers(document.currentScript?.textContent ?? "", ELPIS_VIEW, addresses);
  adaptNetwork(window, addresses);
  const storages = keepStorages((kept) => tell({ kept, view: ELPIS_VIEW.base }));
  keepCookies(ELPIS_VIEW.base);
  showPage(ELPIS_VIEW, addresses, storages);
} else {
  const { script, origin } = worker;
  adaptWorkerScope(
    globalThis,
    addressesOf(ELPIS_VIEW, new URL(origin), () => script),
    script,
  );
}
