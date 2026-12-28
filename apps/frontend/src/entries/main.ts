// SPDX-License-Identifier: MIT
/** apps/frontend/src/entries/main.ts — entry of the chat page (index.html): Zod without evaluation (first), the page flags, the vendor map and the voice worklet, the interface language, then the precompiled root is mounted. */
// First: schemas built at import would otherwise read `jitless` as false and probe `new Function`.
import "../platform/zod-no-eval";

import "@highlightjs/cdn-assets/styles/github-dark.min.css";
import "../styles/racine.css";
import "../styles/chat.css";
import "../styles/reglages.css";

import { APP_NAMESPACES } from "@elpis/i18n";
import { createApp } from "vue";
import vendorMap from "virtual:elpis-vendor";

import { installChatPage } from "../app/page";
import App from "../components/root/App.vue";
import { setWorkletUrl } from "../features/voice/mic";
import urlWorklet from "../features/voice/worklet?worker&url";
import { keepKeyboard } from "../platform/framed-keyboard";
import { installI18n, startI18n } from "../platform/i18n";
import { setVendorMap } from "../platform/vendor";

installChatPage();
keepKeyboard();
setVendorMap(vendorMap);
setWorkletUrl(urlWorklet);
await startI18n({ namespaces: APP_NAMESPACES });
const app = createApp(App);
installI18n(app);
app.mount("#app");
