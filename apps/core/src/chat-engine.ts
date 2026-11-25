// SPDX-License-Identifier: MIT
/** apps/core/src/chat-engine.ts — module wiring the ports of the chat engine (loop, context, executions, turn, observability), after the LLM ports. */
import { brancherBoucle } from "./boucle/branchements";
import { brancherContexte } from "./contexte/branchements";
import type { CoreModule } from "./core-module";
import { brancherExecutions } from "./executions/branchements";
import { brancherObservabilite } from "./observabilite/branchements";
import { arreterToursDuCompte } from "./tour/etat";
import { brancherTour } from "./tour/branchements";
import { jobsTour } from "./tour/ports-jobs";

export const module: CoreModule = {
  name: "chat-engine",
  wire: {
    jobs: (ctx) => {
      brancherBoucle(ctx.base);
      brancherContexte(ctx.base);
      brancherExecutions(ctx.base);
      brancherTour();
      brancherObservabilite(ctx.base);
    },
  },
  stopAccount: (_ctx, uid) => {
    jobsTour()?.oublierCompte(uid);
    return arreterToursDuCompte(uid);
  },
};
