// SPDX-License-Identifier: MIT
/** apps/core/src/chat-engine.ts — module wiring the ports of the chat engine (loop, context, executions, turn), after the LLM ports. */
import { brancherBoucle } from "./loop/branchements";
import { installApprovals } from "./loop/ports";
import { approvalPortOf } from "./settings";
import { identiteRelais } from "./relay";
import { brancherContexte } from "./context/branchements";
import type { CoreModule } from "./core-module";
import { brancherExecutions } from "./executions/branchements";
import { arreterToursDuCompte } from "./turn/etat";
import { brancherTour } from "./turn/branchements";
import { jobsTour } from "./turn/ports-jobs";

export const module: CoreModule = {
  name: "chat-engine",
  wire: {
    jobs: (ctx) => {
      brancherBoucle(ctx.base);
      installApprovals(approvalPortOf(ctx.base, identiteRelais));
      brancherContexte(ctx.base);
      brancherExecutions(ctx.base);
      brancherTour();
    },
  },
  stopAccount: (_ctx, uid) => {
    jobsTour()?.oublierCompte(uid);
    return arreterToursDuCompte(uid);
  },
};
