// SPDX-License-Identifier: MIT
/** apps/frontend/test/routines/routine-list.test.ts — colonne des routines : la roue ne remplace la liste qu'au premier chargement, une relecture garde les lignes affichées. */
import { nextTick } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import RoutineList from "../../src/components/routines/RoutineList.vue";
import { ROUTINES_KEY } from "../../src/features/routines/domain";
import { demonter, etat, monter } from "../chat/page/montage";

afterEach(demonter);

const ligne = {
  id: 3,
  name: "Veille",
  enabled: true,
  cron_expr: "0 9 * * *",
  running_count: 1,
  last_run: null,
};

describe("liste des routines", () => {
  it("roue seulement sans lignes ; une relecture garde la liste", async () => {
    const rt = etat({ routineIsEditing: false, routinesLoading: true, routinesError: "", routines: [] });
    const hote = monter(RoutineList, [[ROUTINES_KEY, rt]]);
    expect(hote.querySelector(".ph-spinner")).not.toBeNull();
    rt["routines"] = [ligne];
    await nextTick();
    expect(hote.querySelector(".ph-spinner")).toBeNull();
    expect(hote.querySelectorAll("button").length).toBe(1);
    rt["routinesLoading"] = false;
    await nextTick();
    expect(hote.textContent).toContain("Veille");
  });
});
