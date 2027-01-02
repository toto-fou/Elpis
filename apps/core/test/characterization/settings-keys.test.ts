// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/settings-keys.test.ts — freezes which keys and value shapes PUT /api/settings accepts and GET /api/settings returns; any difference is a behaviour change to justify. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getUserSettings } from "@elpis/auth";
import { creerCompte, demarrerCore } from "../contracts/aides";
import type { CoreDeTest } from "../contracts/aides";
import { schemaCorpsReglages } from "@elpis/contracts";

// One probe value per key a client may send (the writable ones plus the server-owned ones), deliberately not always of the declared type (1 for a boolean, a string for a number).
const SAMPLES: Record<string, unknown> = {
  mcp_servers: [],
  shared_mcp_visible: [],
  active_mcp_url: "u",
  system_prompt: "p",
  enable_editor: 1,
  enable_preview: 0,
  enable_mcp: 1,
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
  tool_approvals: { git_push: "allow", memory_skills: "deny" },
  approval_mode_default: "step",
  approval_custom_rules: [{ kind: "type", type: "delete", action: "deny" }],
  approval_sensitive_paths: [".env", "*.pem"],
  approval_sensitive_mode: "allow",
  approval_always: ["git_push:portal"],
  beta_features: { approvals: false },
  ui_motion: "reduced",
  sampling_override: {},
};
// Keys the server computes or owns: a PUT carrying them is accepted and ignored, never stored.
const SERVER_OWNED = ["sandbox_mode", "network_profile_id", "enable_model_selector", "approval_always"];
const WRITABLE = Object.keys(SAMPLES).filter((k) => !SERVER_OWNED.includes(k));
// Closed-choice keys also get a value outside their set: it must be dropped, not stored.
const BAD_CHOICES = [
  "editor_ui",
  "chat_workflow",
  "context_display",
  "thinking_display",
  "footer_metrics",
  "thread_density",
  "ui_motion",
  "approval_mode_default",
  "approval_sensitive_mode",
];

let core: CoreDeTest;
let adminCookie = "";
let userCookie = "";
let userId = 0;

beforeAll(async () => {
  core = await demarrerCore();
  await creerCompte(core.base, "root", "mdp-de-root-1", 1);
  adminCookie = await core.connecter("root", "mdp-de-root-1");
  userId = await creerCompte(core.base, "plain", "mdp-de-plain-1");
  userCookie = await core.connecter("plain", "mdp-de-plain-1");
});
afterAll(async () => {
  await core.fermer();
});

// Raw requests: the contract-checking helper would reject the deliberately odd shapes.
async function rawRequest(
  cookie: string,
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
async function readSettings(cookie: string): Promise<Record<string, unknown>> {
  return (await rawRequest(cookie, "GET")).body;
}

describe("PUT/GET /api/settings key allowlist", () => {
  it("the allowlist is exactly the frozen list of writable keys", () => {
    expect(Object.keys(schemaCorpsReglages.shape).sort()).toEqual([...WRITABLE].sort());
  });

  it("each key a client may send is accepted and comes back as the frozen shape", async () => {
    const out: string[] = [];
    for (const [key, sample] of Object.entries(SAMPLES)) {
      const r = await rawRequest(adminCookie, "PUT", { [key]: sample });
      const got = (await readSettings(adminCookie))[key];
      out.push(
        `${key} <- ${JSON.stringify(sample)} : put=${r.status}:${JSON.stringify(r.body)} get=${JSON.stringify(got)}`,
      );
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot("./settings-keys.txt");
  });

  it("closed-choice keys keep their value when sent one outside their set", async () => {
    const out: string[] = [];
    for (const key of BAD_CHOICES) {
      await rawRequest(adminCookie, "PUT", { [key]: SAMPLES[key] });
      await rawRequest(adminCookie, "PUT", { [key]: "__nope__" });
      const after = await readSettings(adminCookie);
      expect(after[key]).toBe(SAMPLES[key]);
      out.push(`${key} : ${JSON.stringify(after[key] ?? null)}`);
    }
    await expect(`${out.join("\n")}\n`).toMatchFileSnapshot("./settings-bad-choices.txt");
  });

  it("server-owned and unknown keys are never stored for a regular account", async () => {
    const put = await rawRequest(userCookie, "PUT", {
      dark_mode: true,
      unknown_key: 1,
      assistant_name: "X",
      image_ready: true,
      rag_quota: 1,
      sandbox_path_display: "/evil",
      sandbox_mode: "docker",
      network_profile_id: "x",
      enable_model_selector: true,
    });
    expect(put.status).toBe(200);
    const stored = await getUserSettings(core.base, userId);
    expect(stored["dark_mode"]).toBe(true);
    for (const key of [
      "unknown_key",
      "assistant_name",
      "image_ready",
      "rag_quota",
      "sandbox_path_display",
      "sandbox_mode",
      "network_profile_id",
      "enable_model_selector",
    ])
      expect(stored, key).not.toHaveProperty(key);
    const read = await readSettings(userCookie);
    expect(read["assistant_name"]).toBe("Elpis");
    expect(read["sandbox_path_display"]).not.toBe("/evil");
  });
});
