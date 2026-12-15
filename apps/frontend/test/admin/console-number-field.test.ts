// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/console-number-field.test.ts — console number field: extra attributes and classes carried by the field, numeric value, displayed unit. */
import { createApp, h, nextTick, reactive } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ConsoleNumberField from "../../src/components/admin/ConsoleNumberField.vue";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

describe("ConsoleNumberField", () => {
  it("id, data-field, bornes et classe sur le champ ; saisie rendue en nombre ; unité à côté", async () => {
    const state = reactive({ v: 512 as unknown });
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp({
      render: () =>
        h(ConsoleNumberField, {
          id: "sb-mem",
          "data-field": "exec:limits.memory_mb",
          min: "256",
          max: "65536",
          class: "font-mono",
          unit: "Mo",
          modelValue: state.v,
          "onUpdate:modelValue": (x: unknown) => (state.v = x),
        }),
    });
    app.mount(host);
    const field = host.querySelector("input")!;
    expect([field.id, field.dataset["field"], field.min, field.max, field.type, field.className]).toEqual([
      "sb-mem",
      "exec:limits.memory_mb",
      "256",
      "65536",
      "number",
      "set-input adm-num font-mono",
    ]);
    expect(host.firstElementChild?.className).toBe("flex items-center gap-2");
    expect(host.querySelector(".adm-unit")?.textContent).toBe("Mo");
    expect(field.value).toBe("512");
    field.value = "1024";
    field.dispatchEvent(new Event("input"));
    await nextTick();
    expect(state.v).toBe(1024);
  });
});
