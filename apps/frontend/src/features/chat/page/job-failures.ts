// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/page/job-failures.ts — a conversation background job failure reported by a "Go to message" toast, without showing anything above the composer. */
import { watch } from "vue";

import type { ResumeJob } from "@elpis/contracts";

import { t } from "../../../platform/i18n";
import { jobOutcome } from "../jobs/format";
import { launchCall } from "../message/background-tasks";
import type { JobOutcome } from "../jobs/format";
import { scrollToStep, callOfJob } from "./activity";
import type { ChatDomain, PageDomain } from "./types";

type PageJobs = Pick<PageDomain, "currentChatId" | "jobsChat" | "messages" | "showToast" | "jobsToggle">;

const jobName = (j: ResumeJob): string => j.label || j.command;
const exitText = (j: ResumeJob): string =>
  j.signal ? j.signal : t("chat:page.dock.exit_code", { code: j.exit_code ?? "?" });

/** Toast when a job goes from "active" to "failure". */
export function useJobFailures(p: PageJobs, conv: Pick<ChatDomain, "isUserScrolling">): void {
  // The launch first (not a `status` call); without a step in the thread, the activity dock.
  function goToJob(j: ResumeJob): void {
    conv.isUserScrolling = true;
    if (!scrollToStep(launchCall(p.messages, j.id) ?? callOfJob(p.messages, j.id))) p.jobsToggle(true);
  }

  const seen = new Map<string, JobOutcome>();
  let trackedChat: string | null | undefined;
  watch(
    () => [p.currentChatId, p.jobsChat] as const,
    ([chat, jobs]) => {
      if (chat !== trackedChat) {
        trackedChat = chat;
        seen.clear();
      }
      for (const j of jobs) {
        const before = seen.get(j.id);
        const outcome = jobOutcome(j);
        seen.set(j.id, outcome);
        if (before !== "actif" || outcome !== "echec") continue;
        p.showToast(t("chat:page.job_failures.stopped", { name: jobName(j), exit: exitText(j) }), "error", {
          duration: 10000,
          actionLabel: t("chat:page.job_failures.go_to_message"),
          onAction: () => goToJob(j),
        });
      }
    },
    { immediate: true },
  );
}
