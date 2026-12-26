<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/root/AppConsole.vue — root of the separate admin console (admin.html): no editor, no chat pages; the console, the transfer, the run details and the help. -->
<script setup lang="ts">
import * as Vue from "vue";

import { setupAdmin } from "../../features/admin/console";
import { provideAdminDomain } from "../../features/admin/domain";
import { trackConsoleLoading } from "../../features/admin/page-loaders";
import { setupAdminRuns } from "../../features/admin/runs";
import { setupAdminSkins } from "../../features/admin/skins";
import { provideModalsDomain } from "../../features/chat/modals/domain";
import { createRoot } from "../../app/root/root";
import { provideRootDomains } from "../../app/root/domain";
import ConsoleShell from "../admin/ConsoleShell.vue";
import TransferModal from "../admin/TransferModal.vue";
import HelpModal from "../chat/modals/HelpModal.vue";
import RunDetails from "../chat/modals/RunDetails.vue";
import LoginCards from "./LoginCards.vue";
import AppChrome from "./AppChrome.vue";

// The console types its own refs and context: the root passes it the shared ones.
type Arg<I extends number> = Parameters<typeof setupAdmin>[I];

const r = createRoot({
  modules: {
    admin({ http, refs, ctx }) {
      const admin = {
        ...setupAdmin(Vue, refs as unknown as Arg<1>, ctx as unknown as Arg<2>, http),
        ...setupAdminSkins(ctx, http),
        ...setupAdminRuns(http),
      };
      trackConsoleLoading(
        refs.isAdminView,
        () => admin,
        () => [admin],
      );
      return admin;
    },
  },
});

provideRootDomains(r);
provideAdminDomain(r);
provideModalsDomain(r, true);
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
