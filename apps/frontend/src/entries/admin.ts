// SPDX-License-Identifier: MIT
/** apps/frontend/src/entries/admin.ts — entry of the separate console (admin.html): Zod without evaluation (first), the page flags, the vendor map and the voice worklet, the interface language, then the precompiled root is mounted. */
// First: schemas built at import would otherwise read `jitless` as false and probe `new Function`.
import "../platform/zod-no-eval";

import "@highlightjs/cdn-assets/styles/github-dark.min.css";
import "../styles/racine.css";

import { createApp } from "vue";
import vendorMap from "virtual:elpis-vendor";

import { installConsolePage } from "../app/page";
import AppConsole from "../components/root/AppConsole.vue";
import { setWorkletUrl } from "../features/voice/mic";
import urlWorklet from "../features/voice/worklet?worker&url";
import { installI18n, startI18n } from "../platform/i18n";
import { setVendorMap } from "../platform/vendor";

installConsolePage();
setVendorMap(vendorMap);
setWorkletUrl(urlWorklet);
await startI18n({ title: "boot:console.title" });
const app = createApp(AppConsole);
installI18n(app);
app.mount("#app");
