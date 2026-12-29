<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/root/AppConsole.vue — root of the separate admin console (admin.html): no editor, no chat pages; the console, the transfer, the run details and the help. -->
<script setup lang="ts">
import { provideAdminDomain } from "../../features/admin/domain";
import { COMMON_MODALS_KEY } from "../../features/chat/modals/domain";
import { createConsoleRoot } from "../../app/root/console-root";
import { CHROME_KEY, LOGIN_KEY } from "../../app/root/domain";
import { provideDomains } from "../../utils/domain";
import ConsoleShell from "../admin/ConsoleShell.vue";
import TransferModal from "../admin/TransferModal.vue";
import HelpModal from "../chat/modals/HelpModal.vue";
import RunDetails from "../chat/modals/RunDetails.vue";
import LoginCards from "./LoginCards.vue";
import AppChrome from "./AppChrome.vue";

const r = createConsoleRoot();

provideDomains(r, CHROME_KEY, LOGIN_KEY, COMMON_MODALS_KEY);
provideAdminDomain(r);
</script>

<template>
  <AppChrome />
  <LoginCards />

  <!-- Console locked on the admin view (page flag set by the entry). -->
  <div v-if="r.user" class="h-full w-full flex bg-slate-50 overflow-hidden">
    <ConsoleShell />
    <TransferModal />
    <RunDetails />
    <HelpModal />
  </div>
</template>
