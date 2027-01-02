// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/settings/data.ts — settings of the Data and System pages: how long things are kept, the security log. */
import type { TextKey } from "../../../platform/i18n";
import type { Field, Setting } from "./setting";
import { DAYS } from "./setting";

/** Days a table is kept, 0 for ever. */
const kept = (field: Field, label: TextKey, hint?: TextKey): Setting => ({
  field,
  label,
  hint,
  kind: "number",
  min: 1,
  max: 36_500,
  unit: DAYS,
  zero: "admin:settings.unlimited",
  usual: [30, 90, 180, 365, 0],
});

export const retention: readonly Setting[] = [
  kept(
    "config:maintenance.session_messages_retention_days",
    "admin:settings.retention.messages",
    "admin:settings.retention.messages_help",
  ),
  kept("config:maintenance.usage_events_retention_days", "admin:settings.retention.usage"),
  kept("config:maintenance.metrics_retention_days", "admin:settings.retention.counters"),
  kept("config:maintenance.tool_metrics_retention_days", "admin:settings.retention.tool_calls"),
  kept("config:maintenance.routine_runs_retention_days", "admin:settings.retention.routine_runs"),
  {
    field: "config:app.max_recent_chats",
    label: "admin:settings.retention.recent_chats",
    hint: "admin:settings.retention.recent_chats_help",
    advanced: true,
    kind: "number",
    min: 1,
    max: 500,
    unit: { text: "admin:units.per_account", manner: true },
  },
  {
    field: "config:maintenance.hour",
    label: "admin:settings.retention.hour",
    hint: "admin:settings.retention.hour_help",
    advanced: true,
    kind: "number",
    min: 0,
    max: 23,
    unit: { text: "admin:units.hour" },
  },
];

export const securityLog: readonly Setting[] = [
  {
    field: "audit:retention_days",
    label: "admin:settings.audit.keep",
    hint: "admin:settings.audit.keep_help",
    kind: "number",
    min: 180,
    max: 1095,
    unit: DAYS,
    usual: [180, 365, 730, 1095],
  },
  {
    field: "audit:forwarding_expected",
    label: "admin:settings.audit.forwarding",
    hint: "admin:settings.audit.forwarding_help",
    kind: "switch",
  },
];
