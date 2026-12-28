<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/root/App.vue — root of the chat page (index.html): mounts every module, provides the injected domains, lays out the sidebar, the pages and the dialogs. -->
<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onUnmounted, provide, reactive, watch } from "vue";
import { createRoutinesApi } from "../../features/routines/api";
import { createRoutines } from "../../features/routines/routines";
import { provideRoutinesDomain } from "../../features/routines/domain";
import { createSkillsApi } from "../../features/skills/api";
import { createSkills } from "../../features/skills/skills";
import { provideSkillsDomain } from "../../features/skills/domain";
import { createProjects, PROJECTS_KEY } from "../../features/projects/projects";
import type { ProjectsDomain } from "../../features/projects/projects";
import { createMascot } from "../../features/mascot/mascot";
import { createImagesApi } from "../../features/images/api";
import { createStudio } from "../../features/studio/studio";
import { provideStudioDomain } from "../../features/studio/domain";
import { loadMonaco } from "../../features/editor/loader";
import { prewarmEditors } from "../../features/editor/instances";
import type { MonacoEditors } from "../../features/editor/instances";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { ensureVendor } from "../../platform/vendor";
import { createChunks } from "../../platform/deferred";
import { registerPreloader, listenForIntent } from "../../platform/preload";
import { whenIdle, runWhenQuiet, setBusyCheck, isBusy } from "../../platform/idle";
import { isGliding } from "../../features/common/glide";
import { FOCUSABLE_SELECTOR } from "../../utils/focus";
import { provideEditorDomain } from "../../features/editor/domain";
import { setupEditor } from "../../features/editor/editor";
import { createAxWindow } from "../../features/chat/modals/ax-memory";
import { provideSettingsDomain } from "../../features/settings/domain";
import { provideChatPreferences } from "../../features/settings/chat-display";
import { provideModalsDomain } from "../../features/chat/modals/domain";
import { provideChatDomains } from "../../features/chat/page/domains";
import { createRoot } from "../../app/root/root";
import { MENU_KEY } from "../../app/root/context-menu";
import { provideRootDomains } from "../../app/root/domain";
import ChatSidebar from "../chat/page/ChatSidebar.vue";
import ChatPage from "../chat/page/ChatPage.vue";
import RunDetails from "../chat/modals/RunDetails.vue";
import ToolInfo from "../chat/modals/ToolInfo.vue";
import AssistantForm from "../chat/modals/AssistantForm.vue";
import AboutModal from "../chat/modals/AboutModal.vue";
import AgentModal from "../chat/modals/AgentModal.vue";
import HelpModal from "../chat/modals/HelpModal.vue";
import AxMemoryModal from "../chat/modals/AxMemoryModal.vue";
import ModelProperties from "../chat/modals/ModelProperties.vue";
import TemplateFill from "../chat/modals/TemplateFill.vue";
import ImageViewer from "../chat/modals/ImageViewer.vue";
import ImageZoom from "../chat/modals/ImageZoom.vue";
import EditorPage from "../editor/EditorPage.vue";
import GenerationPanel from "../settings/GenerationPanel.vue";
import McpPanel from "../settings/McpPanel.vue";
import PromptShareModal from "../settings/PromptShareModal.vue";
import LoginCards from "./LoginCards.vue";
import SkinPreview from "../settings/SkinPreview.vue";
import AppChrome from "./AppChrome.vue";
import PageMenu from "./PageMenu.vue";

// Each module types its own refs and context: the root passes them the same shared ones.
type Arg<F extends (...a: never[]) => unknown, I extends number> = Parameters<F>[I];

const r = createRoot({
  modules: {
    editor: ({ session, refs, ctx }) =>
      setupEditor(
        session,
        refs as unknown as Arg<typeof setupEditor, 1>,
        ctx as unknown as Arg<typeof setupEditor, 2>,
      ),
    skills: ({ http, refs, ctx }) =>
      createSkills(
        createSkillsApi(http),
        refs as unknown as Arg<typeof createSkills, 1>,
        ctx as unknown as Arg<typeof createSkills, 2>,
      ),
    routines: ({ http, refs, ctx }) =>
      createRoutines(
        createRoutinesApi(http),
        refs as unknown as Arg<typeof createRoutines, 1>,
        ctx as unknown as Arg<typeof createRoutines, 2>,
      ),
    studio: ({ http, refs, ctx }, chat) =>
      createStudio(createImagesApi(http), refs, {
        http,
        openConfirm: ctx.openConfirm,
        showToast: ctx.showToast,
        chat,
      }),
    projects: ({ http, refs, ctx }, chat) =>
      createProjects(refs, {
        http,
        chats: chat()?.chats,
        showToast: ctx.showToast,
        openPrompt: ctx.openPrompt,
        openConfirm: ctx.openConfirm,
        openChoice: ctx.openChoice,
        loadChatsList: () => chat()?.loadChatsList(),
        startNewChat: () => chat()?.startNewChat(),
        openChat: (id) => chat()?.loadChat(id),
        openFolder: ctx.openFolder,
      }),
    ax: ({ http, ctx }) => createAxWindow({ http, ctx }),
    mascot: ({ refs, ctx }) =>
      createMascot(
        refs as unknown as Arg<typeof createMascot, 0>,
        ctx as unknown as Arg<typeof createMascot, 1>,
      ),
  },
});

provideRootDomains(r);
provide(MENU_KEY, r);
provideChatPreferences(() => r.settings);
provideChatDomains(r);
provideEditorDomain(r);
provideRoutinesDomain(r);
provideSkillsDomain(r);
provideStudioDomain(r);
provide(PROJECTS_KEY, r as unknown as ProjectsDomain);
provideSettingsDomain(r);
provideModalsDomain(r, false);

/** Monaco, then an editor and a diff editor off screen, each in its own slice; nothing if the editor is turned off. */
function warmUpMonaco(slice: (f: () => void) => void): Promise<void> | undefined {
  if (!r.settings.enable_editor) return undefined;
  return loadMonaco().then((m) => prewarmEditors(m as unknown as MonacoEditors, r.settings, slice));
}

// Rarely used pages and dialogs: separate chunks, mounted once loaded; the chat stays displayed while loading.
const LAZY_IMPORTS = {
  settings: () => import("../settings/SettingsModal.vue"),
  mcp: () => import("../settings/McpManagerModal.vue"),
  git: () => import("../editor/GitModal.vue"),
  routines: () => import("../routines/RoutinesPage.vue"),
  agents: () => import("../agents/AgentsPage.vue"),
  studio: () => import("../studio/StudioPage.vue"),
  projects: () => import("../projects/ProjectsPage.vue"),
};
type Lazy = keyof typeof LAZY_IMPORTS;
const LAZY_NAMES = Object.keys(LAZY_IMPORTS) as Lazy[];
const LAZY_LABELS = {
  settings: "shell:chunks.settings",
  mcp: "shell:chunks.mcp",
  git: "shell:chunks.git",
  routines: "shell:chunks.routines",
  agents: "shell:chunks.agents",
  studio: "shell:chunks.studio",
  projects: "shell:chunks.projects",
} as const satisfies Record<Lazy, TextKey>;
// Mounted (hidden by its own condition) as soon as its chunk is there, preloaded or requested.
const mounted = reactive(Object.fromEntries(LAZY_NAMES.map((k) => [k, false])) as Record<Lazy, boolean>);
const lazy = createChunks(LAZY_IMPORTS, {
  loaded(k) {
    mounted[k] = true;
  },
  failed(k, retry) {
    r.showToast(t("shell:chunks.load_failed", { name: t(LAZY_LABELS[k]) }), "error", {
      actionLabel: t("common:actions.retry"),
      onAction: retry,
    });
  },
  canReload: () => !r.isStreaming && !r.inputMessage.trim(),
  updated(reload) {
    r.showToast(t("shell:chunks.updated"), "info", {
      actionLabel: t("common:actions.reload"),
      onAction: reload,
      duration: 30000,
    });
  },
});
const SettingsModal = defineAsyncComponent(lazy.load.settings);
const McpModal = defineAsyncComponent(lazy.load.mcp);
const GitModal = defineAsyncComponent(lazy.load.git);
const PageRoutines = defineAsyncComponent(lazy.load.routines);
const PageAgents = defineAsyncComponent(lazy.load.agents);
const PageStudio = defineAsyncComponent(lazy.load.studio);
const PageProjects = defineAsyncComponent(lazy.load.projects);

// What the screen asks to show: the page reloaded after an update, a message and a retry on a network drop.
const wanted = computed<Record<Lazy, boolean>>(() => ({
  settings: !!r.showSettingsModal,
  mcp: !!r.showMcpManagerModal,
  git: !!(r.showGitCloneModal || r.showGitRemoteModal || r.showGitAuth || r.showGitMergeModal),
  routines: r.currentView === "routines",
  agents: r.currentView === "agents",
  studio: r.currentView === "studio",
  projects: r.currentView === "projects",
}));
watch(
  wanted,
  (d) => {
    for (const k of LAZY_NAMES) if (d[k]) void lazy.open(k);
  },
  { immediate: true },
);

/** A dialog mounted already open (its chunk arrived after the click): it takes focus as on opening. */
function focusIfOpen(k: Lazy): void {
  if (!wanted.value[k]) return;
  void nextTick(() => {
    const f = [...globalThis.document.querySelectorAll<HTMLElement>("[data-a11y-modal]")].pop();
    if (!f || f.contains(globalThis.document.activeElement)) return;
    (
      f.querySelector<HTMLElement>('[tabindex="-1"]') ?? f.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
    )?.focus();
  });
}

// Preloaded on hover, focus or press of their button; otherwise, once signed in, after the code highlighting, at prolonged idle.
setBusyCheck(() => r.isStreaming);
for (const k of LAZY_NAMES) registerPreloader(k, () => lazy.preload(k));
// Monaco only when files wait in the editor: its evaluation freezes the page, too much for a pointer that passes over the button.
registerPreloader("editeur", () =>
  Promise.all([
    lazy.preload("git"),
    r.editorHasTabs?.() && warmUpMonaco((f) => whenIdle(() => !isBusy() && !isGliding() && f(), 1000)),
  ]),
);
const removeIntentListeners = listenForIntent();
onUnmounted(removeIntentListeners);
watch(
  () => !!r.user,
  () =>
    runWhenQuiet(
      () => ensureVendor("highlight"),
      () => lazy.preload("settings"),
      () => lazy.preload("projects"),
      () => lazy.preload("routines"),
      () => r.settings.enable_mcp && lazy.preload("mcp"),
      () => r.features.agents && lazy.preload("agents"),
      () => r.imageAvailable && lazy.preload("studio"),
      () => r.settings.enable_editor && lazy.preload("git"),
      () => warmUpMonaco((f) => runWhenQuiet(f)),
    ),
  { once: true },
);
</script>

<template>
  <AppChrome />
  <PageMenu />
  <LoginCards />

  <div v-if="r.user && !r.mustChangePassword" class="flex h-full w-full relative">
    <ChatSidebar />

    <!-- overflow-clip (not hidden): focusing a clipped element (sr-only checkbox) would scroll an
         overflow:hidden container and cut off the whole column with no way back; hidden fallback in style.css. -->
    <div class="flex-1 flex min-w-0 bg-white overflow-clip relative z-40">
      <ChatPage />
      <McpPanel />
      <GenerationPanel />
      <EditorPage />
      <PageRoutines v-if="mounted.routines" />
      <PageAgents v-if="mounted.agents" />
      <PageStudio v-if="mounted.studio" />
      <PageProjects v-if="mounted.projects" />
    </div>
  </div>

  <GitModal v-if="mounted.git" @vue:mounted="focusIfOpen('git')" />
  <SettingsModal v-if="mounted.settings" @vue:mounted="focusIfOpen('settings')" />
  <McpModal v-if="mounted.mcp" @vue:mounted="focusIfOpen('mcp')" />
  <PromptShareModal />
  <ModelProperties />
  <RunDetails />
  <AgentModal />
  <AboutModal />
  <HelpModal />
  <ImageViewer />
  <ImageZoom />
  <AxMemoryModal />
  <AssistantForm />
  <SkinPreview />
  <ToolInfo />
  <TemplateFill />
</template>
