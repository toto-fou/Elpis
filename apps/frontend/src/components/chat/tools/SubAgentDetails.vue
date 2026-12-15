<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/SubAgentDetails.vue — sub-agent harness block details: changed files (another account agent at the same time), git (index included), read-only, remaining work, stop cause, budget warnings, report, resume. -->
<script setup lang="ts">
import { computed } from "vue";

import { taskStopLabel, changeLabel } from "../../../features/chat/tools/task-summary";
import type { BilanTache } from "../../../features/chat/tools/task-summary";
import { t } from "../../../platform/i18n";

const props = defineProps<{ summary: BilanTache }>();

const indexes = computed(() =>
  (props.summary.git.staged ?? [])
    .map((c) => (c === "." ? t("chat:tools.task_summary.all_changes") : c))
    .join(", "),
);
const reportPath = computed(() => props.summary.report_saved_to ?? "");
const resumed = computed(() =>
  t("chat:tools.task_summary.resumed", { count: props.summary.tool_calls_total }),
);
</script>

<template>
  <dl class="task-bilan" data-task-bilan>
    <template v-if="props.summary.files_changed.length">
      <dt>{{ t("chat:tools.task_summary.files_changed", { n: props.summary.files_changed.length }) }}</dt>
      <dd>
        <ul class="task-bilan-files">
          <li v-for="f in props.summary.files_changed" :key="f.path" data-task-bilan-file>
            <span class="task-bilan-path">{{ f.path }}</span>
            <span class="task-bilan-muted">{{ changeLabel(f.change) }}</span>
            <span v-if="f.added" class="task-bilan-add">+{{ f.added }}</span>
            <span v-if="f.removed" class="task-bilan-del">−{{ f.removed }}</span>
          </li>
        </ul>
        <p v-if="props.summary.concurrent" class="task-bilan-note" data-task-bilan-concurrent>
          <i class="ph ph-warning-circle" aria-hidden="true"></i>
          {{ t("chat:tools.task_summary.concurrent") }}
        </p>
      </dd>
    </template>
    <template
      v-if="props.summary.git.branch || props.summary.git.commits.length || props.summary.git.index_changed"
    >
      <dt>{{ t("chat:tools.task_summary.git") }}</dt>
      <dd>
        <div v-if="props.summary.git.branch">
          {{ t("chat:tools.task_summary.branch") }}
          <span class="task-bilan-path">{{ props.summary.git.branch }}</span>
        </div>
        <ul v-if="props.summary.git.commits.length" class="task-bilan-files">
          <li v-for="c in props.summary.git.commits" :key="c" class="task-bilan-path" data-task-bilan-commit>
            {{ c }}
          </li>
        </ul>
        <div v-if="props.summary.git.index_changed" data-task-bilan-index>
          {{ t("chat:tools.task_summary.index_changed") }}
          <span v-if="indexes"
            >: <span class="task-bilan-path">{{ indexes }}</span></span
          >
        </div>
      </dd>
    </template>
    <template v-if="props.summary.read_only">
      <dt>{{ t("chat:tools.task_summary.permissions") }}</dt>
      <dd data-task-bilan-ro>{{ t("chat:tools.task_summary.read_only") }}</dd>
    </template>
    <template v-if="props.summary.remaining_work">
      <dt>{{ t("chat:tools.task_summary.remaining") }}</dt>
      <dd class="task-bilan-text" data-task-bilan-reste>{{ props.summary.remaining_work }}</dd>
    </template>
    <template v-if="props.summary.stop_reason">
      <dt>{{ t("chat:tools.task_summary.cause") }}</dt>
      <dd data-task-bilan-cause>
        {{ taskStopLabel(props.summary.stop_reason ?? "") }}
      </dd>
    </template>
    <template v-if="props.summary.budget_warnings && props.summary.budget_warnings.length">
      <dt>
        {{ t("chat:tools.task_summary.budget_warnings", { n: props.summary.budget_warnings.length }) }}
      </dt>
      <dd>
        <ul class="task-bilan-files">
          <li v-for="(a, i) in props.summary.budget_warnings" :key="i" data-task-bilan-avertissement>
            <span class="task-bilan-muted">{{
              t("chat:tools.task_summary.after_calls", { count: a.at })
            }}</span>
            {{ a.text }}
          </li>
        </ul>
      </dd>
    </template>
    <template
      v-if="
        props.summary.resumed ||
        props.summary.errors ||
        props.summary.report_saved_to ||
        props.summary.secrets_masked
      "
    >
      <dt>{{ t("chat:tools.task_summary.execution") }}</dt>
      <dd>
        <div v-if="props.summary.resumed">
          {{ resumed }}
        </div>
        <div v-if="props.summary.errors">
          {{ t("chat:tools.task_summary.errors", { count: props.summary.errors }) }}
        </div>
        <div v-if="props.summary.report_saved_to">
          <i18next :translation="t('chat:tools.task_summary.report_saved')">
            <template #path><span class="task-bilan-path" v-text="reportPath"></span></template>
          </i18next>
        </div>
        <div v-if="props.summary.secrets_masked">
          {{ t("chat:tools.task_summary.secrets_masked", { count: props.summary.secrets_masked }) }}
        </div>
      </dd>
    </template>
  </dl>
</template>
