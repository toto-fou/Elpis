// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/settings-keys.test.ts — freezes which keys and value shapes PUT /api/settings accepts and GET /api/settings returns; any difference is a behaviour change to justify. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";

// One probe value per writable key, deliberately not always of the declared type (1 for a boolean, a string for a number).
const SAMPLES: Record<string, unknown> = {
  mcp_servers: [],
  shared_mcp_visible: [],
  active_mcp_url: "u",
  system_prompt: "p",
  enable_editor: 1,
  enable_preview: 0,
  enable_mcp: 1,
  enable_rag: 1,
  enable_model_selector: true,
  enable_charts: 1,
  editor_ratio: 0.4,
  editor_dark_mode: 0,
  dark_mode: 1,
  dark_mode_auto: 1,
  auto_open_editor_on_write: 0,
  editor_font_size: 16,
  editor_font_family: "Mono",
  editor_tab_size: 2,
  editor_insert_spaces: 0,
  editor_word_wrap: "on",
  editor_minimap: 0,
  editor_line_numbers: 0,
  editor_edit_highlight: 0,
  editor_auto_save: "afterDelay",
  editor_persist_tabs: 0,
  editor_follow_active: 0,
  editor_ui: "classic",
  chat_width: "wide",
  sandbox_mode: "docker",
  network_profile_id: "x",
  thinking_mode: "high",
  active_mcp_ids: ["a"],
  selected_model: "m",
  ui_lang: "fr",
  ui_theme: "t",
  skin: "elpis",
  skin_palette: "nope",
  welcome_mascot: "nope",
  welcome_mascot_on: 1,
  welcome_mascot_anime: 0,
  memory_enabled: 0,
  hide_thinking: 1,
  agents_enabled: 1,
  custom_agents: [],
  live_shell_enabled: 1,
  voice_input_enabled: 1,
  voice_reply_enabled: 1,
  voice_reply_tools_enabled: 1,
  compression_enabled: 1,
  compression_threshold_pct: 50,
  compression_threshold_tokens: 0,
  compression_max_rounds: 3,
  image_enabled: 1,
  image_tool_enabled: 1,
  routine_tool_enabled: 0,
  image_prefs: {},
  jobs_wake: 0,
  web_step_screenshots: 1,
  chat_workflow: "timeline",
  context_display: "ring",
  thinking_display: "hidden",
  footer_metrics: "essential",
  thread_density: "compact",
  ui_motion: "reduced",
  sampling_override: {},
};
// Closed-choice keys also get a value outside their set: it must be dropped, not stored.
const BAD_CHOICES = [
  "editor_ui",
  "chat_workflow",
  "context_display",
  "thinking_display",
  "footer_metrics",
  "thread_density",
  "ui_motion",
];

let core: CoreDeTest;
let cookie = "";

beforeAll(async () => {
  core = await demarrerCore();
  await creerCompte(core.base, "root", "mdp-de-root-1", 1);
  cookie = await core.connecter("root", "mdp-de-root-1");
});
afterAll(async () => {
  await core.fermer();
});

// Raw requests: the contract-checking helper would reject the deliberately odd shapes.
async function brut(
  method: "GET" | "PUT",
  payload?: object,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await core.app.inject({
    method,
    url: "/api/settings",
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
  return { status: r.statusCode, body: JSON.parse(r.body) as Record<string, unknown> };
}
async function lire(): Promise<Record<string, unknown>> {
  return (await brut("GET")).body;
}

describe("PUT/GET /api/settings key allowlist", () => {
  it("each writable key is accepted and comes back as the frozen shape", async () => {
    const out: string[] = [];
    for (const [key, sample] of Object.entries(SAMPLES)) {
      const r = await brut("PUT", { [key]: sample });
      const got = (await lire())[key];
      out.push(
        `${key} <- ${JSON.stringify(sample)} : put=${r.status}:${JSON.stringify(r.body)} get=${JSON.stringify(got)}`,
      );
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot("./settings-keys.txt");
  });

  it("closed-choice keys drop a value outside their set", async () => {
    const out: string[] = [];
    for (const key of BAD_CHOICES) {
      await brut("PUT", { [key]: "__nope__" });
      const apres = await lire();
      out.push(`${key} : ${JSON.stringify(apres[key] ?? null)}`);
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot("./settings-bad-choices.txt");
  });

  it("unknown keys and the computed sandbox_path_display are not taken from the client", async () => {
    await brut("PUT", {
      unknown_key: 1,
      assistant_name: "X",
      image_ready: true,
      sandbox_path_display: "/evil",
    });
    const apres = await lire();
    expect(apres).not.toHaveProperty("unknown_key");
    expect(apres["assistant_name"]).toBe("Elpis");
    expect(apres["sandbox_path_display"]).not.toBe("/evil");
    expect(typeof apres["sandbox_path_display"]).toBe("string");
  });
});
