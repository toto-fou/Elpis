<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioContextMenu.vue — right-click menu on the capture: submenus of actions on the element, the point or the area, described by a table. -->
<script setup lang="ts">
import { KEY_SHORTCUTS } from "../../features/studio/mini-chat";
import { useStudioDomain } from "../../features/studio/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";

interface MenuEntry {
  run: () => void;
  icon: string;
  label: TextKey;
  withoutElement?: TextKey;
  needsElement?: boolean;
  delay?: boolean;
  sep?: boolean;
  blue?: boolean;
}

const sd = useStudioDomain();
const WIDE = "min-w-[210px] max-h-[70vh] overflow-y-auto custom-scrollbar";
const entry = (
  run: () => unknown,
  icon: string,
  label: TextKey,
  extra: Partial<MenuEntry> = {},
): MenuEntry => ({
  run: () => void run(),
  icon: `ph-${icon} text-slate-400`,
  label,
  ...extra,
});
const script = (kind: string, icon: string, label: TextKey, extra?: Partial<MenuEntry>): MenuEntry =>
  entry(() => sd.ctxScript(kind), icon, label, extra);

const SUBMENUS: { id: string; icon: string; label: TextKey; panel: string; entries: MenuEntry[] }[] = [
  {
    id: "script",
    icon: "ph-code",
    label: "studio:ctx.menu.script",
    panel: "min-w-[230px] max-h-[70vh] overflow-y-auto custom-scrollbar",
    entries: [
      script("if", "git-branch", "studio:ctx.script.if_present", { needsElement: true }),
      script("if_missing", "git-branch", "studio:ctx.script.if_missing", { needsElement: true }),
      script("else", "arrow-elbow-down-right", "studio:ctx.script.else"),
      script("loop", "repeat", "studio:ctx.script.loop"),
      script("wait", "hourglass", "studio:ctx.script.wait_element", {
        withoutElement: "studio:ctx.script.wait_stable",
        delay: true,
        sep: true,
      }),
      script("pause", "timer", "studio:ctx.script.pause", { delay: true }),
      script("wait_gone", "hourglass-low", "studio:ctx.script.wait_gone", {
        needsElement: true,
        delay: true,
      }),
      script("check", "check-square", "studio:ctx.script.check_present", { needsElement: true }),
      script("check_gone", "x-square", "studio:ctx.script.check_absent", { needsElement: true }),
      script("var", "brackets-curly", "studio:ctx.script.read_value", { needsElement: true }),
      script("click", "cursor-click", "studio:ctx.script.click", { sep: true }),
      script("double_click", "cursor-click", "studio:ctx.script.double_click"),
      script("right_click", "cursor", "studio:ctx.script.right_click"),
      script("set_value", "text-t", "studio:ctx.script.type"),
      script("focus", "app-window", "studio:ctx.script.focus", { sep: true }),
      script("note", "note-pencil", "studio:ctx.script.note"),
    ],
  },
  {
    id: "clics",
    icon: "ph-cursor-click text-slate-400",
    label: "studio:ctx.menu.clicks",
    panel: "min-w-[190px]",
    entries: [
      entry(() => sd.ctxAct("click"), "cursor-click", "studio:ctx.clicks.click"),
      entry(() => sd.ctxAct("double_click"), "cursor-click", "studio:ctx.clicks.double"),
      entry(() => sd.ctxAct("triple_click"), "cursor-click", "studio:ctx.clicks.triple"),
      entry(() => sd.ctxAct("right_click"), "cursor", "studio:ctx.clicks.right"),
      entry(() => sd.ctxAct("middle_click"), "mouse", "studio:ctx.clicks.middle"),
    ],
  },
  {
    id: "ctrl",
    icon: "ph-sliders text-slate-400",
    label: "studio:ctx.menu.control",
    panel: WIDE,
    entries: [
      entry(() => sd.ctxSemantic("toggle"), "toggle-left", "studio:ctx.control.toggle"),
      entry(() => sd.ctxSemantic("check"), "check-square", "studio:ctx.control.check"),
      entry(() => sd.ctxSemantic("uncheck"), "square", "studio:ctx.control.uncheck"),
      entry(() => sd.ctxSemantic("select"), "list-checks", "studio:ctx.control.select"),
      entry(() => sd.ctxSemantic("expand"), "caret-down", "studio:ctx.control.expand"),
      entry(() => sd.ctxSemantic("collapse"), "caret-up", "studio:ctx.control.collapse"),
      entry(() => sd.ctxSemantic("scroll_into_view"), "arrows-in", "studio:ctx.control.scroll_into_view"),
      entry(() => sd.ctxSetValue(), "text-t", "studio:ctx.control.set_value"),
    ],
  },
  {
    id: "saisie",
    icon: "ph-keyboard text-slate-400",
    label: "studio:ctx.menu.input",
    panel: "min-w-[190px]",
    entries: [
      entry(() => sd.ctxType(), "keyboard", "studio:ctx.input.type"),
      entry(() => sd.ctxPaste(), "clipboard-text", "studio:ctx.input.paste"),
      entry(() => sd.ctxCopy(), "copy", "studio:ctx.input.copy"),
    ],
  },
  {
    id: "keys",
    icon: "ph-command text-slate-400",
    label: "studio:ctx.menu.keys",
    panel: WIDE,
    entries: KEY_SHORTCUTS.map((k) =>
      entry(() => sd.ctxKeyPreset(k.keys), "keyboard", k.label, { icon: "ph-keyboard text-slate-300" }),
    ),
  },
  {
    id: "souris",
    icon: "ph-mouse text-slate-400",
    label: "studio:ctx.menu.mouse",
    panel: "min-w-[190px]",
    entries: [
      entry(() => sd.ctxMove(), "hand-pointing", "studio:ctx.mouse.hover"),
      entry(() => sd.ctxDragFrom(), "arrows-out-cardinal", "studio:ctx.mouse.drag"),
      entry(() => sd.ctxScroll("up"), "arrow-fat-up", "studio:ctx.mouse.scroll_up"),
      entry(() => sd.ctxScroll("down"), "arrow-fat-down", "studio:ctx.mouse.scroll_down"),
    ],
  },
  {
    id: "lecture",
    icon: "ph-text-aa text-slate-400",
    label: "studio:ctx.menu.read",
    panel: "min-w-[190px]",
    entries: [
      entry(() => sd.ctxRead(), "text-aa", "studio:ctx.read.ocr"),
      entry(() => sd.ctxAsk(), "sparkle", "studio:ctx.read.ask", { icon: "ph-sparkle", blue: true }),
    ],
  },
];

/** Script only in the Script tab; Control and the entries specific to an element only on an element. */
const visible = (id: string): boolean =>
  id === "script" ? sd.studioTab === "script" : id !== "ctrl" || !!sd.studioCtxMenu?.el;

/** Header line of the menu: the clicked element and its role, or the point. */
function header(): string {
  const m = sd.studioCtxMenu;
  if (!m) return "";
  if (!m.el) return t("studio:ctx.header_point", { point: m.point?.join(", ") ?? "" });
  const name = sd.elementDisplay(m.el);
  return m.el.role
    ? t("studio:ctx.header_element_role", { name, role: m.el.role })
    : t("studio:ctx.header_element", { name });
}
</script>

<template>
  <div
    v-if="sd.studioCtxMenu"
    class="fixed inset-0 z-[60]"
    @click="sd.closeStudioCtx"
    @contextmenu.prevent="sd.closeStudioCtx"
  ></div>
  <TransitionMenu>
    <div
      v-if="sd.studioCtxMenu"
      class="menu-ancre-gauche fixed z-[61] min-w-[210px] bg-white rounded-lg shadow-xl border border-slate-200 py-1 text-sm elpis-ctx-menu"
      :style="{ left: sd.studioCtxMenu.x + 'px', top: sd.studioCtxMenu.y + 'px' }"
    >
      <div class="px-3 py-1 text-xs text-slate-400 border-b border-slate-100 mb-1 truncate">
        {{ header() }}
      </div>
      <!-- One submenu per SUBMENUS row; Script (Script tab open) writes at the cursor, aimed at the clicked element -->
      <template v-for="m in SUBMENUS" :key="m.id">
        <div v-if="visible(m.id)" class="relative" @mouseenter="sd.studioCtxSub = m.id">
          <button
            class="w-full text-left px-3 py-1.5 flex items-center gap-2"
            :class="[
              m.id === 'script' ? 'hover:bg-blue-50 text-blue-700' : 'hover:bg-slate-50',
              sd.studioCtxSub === m.id ? (m.id === 'script' ? 'bg-blue-50' : 'bg-slate-50') : '',
            ]"
            @click="sd.studioCtxSub = sd.studioCtxSub === m.id ? '' : m.id"
          >
            <i class="ph" :class="m.icon"></i> {{ t(m.label) }}
            <i
              class="ph ph-caret-right ml-auto text-xs"
              :class="m.id === 'script' ? 'text-blue-300' : 'text-slate-300'"
            ></i>
          </button>
          <TransitionMenu :up="sd.ctxSubUp()">
            <div
              v-if="sd.studioCtxSub === m.id"
              class="absolute bg-white rounded-lg shadow-xl border border-slate-200 py-1 z-[62]"
              :class="[m.panel, sd.ctxSubPos()]"
            >
              <div v-if="m.id === 'script'" class="px-3 pt-0.5 pb-1 text-xs text-slate-400 truncate">
                {{
                  sd.studioCtxMenu.el
                    ? t("studio:ctx.inserts_at_cursor_target", {
                        name: sd.elementDisplay(sd.studioCtxMenu.el),
                      })
                    : t("studio:ctx.inserts_at_cursor")
                }}
              </div>
              <template v-for="x in m.entries" :key="x.label">
                <template v-if="!x.needsElement || sd.studioCtxMenu.el">
                  <div v-if="x.sep" class="my-1 border-t border-slate-100"></div>
                  <button
                    class="w-full text-left px-3 py-1.5 flex items-center gap-2"
                    :class="x.blue ? 'hover:bg-blue-50 text-blue-700' : 'hover:bg-slate-50'"
                    @click="x.run()"
                  >
                    <i class="ph" :class="x.icon"></i>
                    {{ t(x.withoutElement && !sd.studioCtxMenu.el ? x.withoutElement : x.label) }}
                    <span
                      v-if="x.delay"
                      class="ml-auto text-xs text-slate-400"
                      :title="t('studio:ctx.delay_hint')"
                      >{{ t("studio:model.duration.seconds", { value: sd.autoWaitSec }) }}</span
                    >
                  </button>
                </template>
              </template>
            </div>
          </TransitionMenu>
        </div>
      </template>
    </div>
  </TransitionMenu>
</template>
