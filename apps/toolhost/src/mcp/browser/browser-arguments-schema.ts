// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/browser-arguments-schema.ts — what the model may give to each `pw_*` tool; the published schemas refuse unknown arguments. */
import { boolean, forwarded, integer, list, map, number, text } from "@elpis/mcp-tools";
import { z } from "zod";

const words = () => text().default("");

/** An argument published as `type: string` (or boolean, number) with a `null` default: absent gives `null`, an explicit `null` is refused. */
function orNull<T>(schema: z.ZodType<T, unknown>) {
  return schema.optional().transform((v): T | null => v ?? null);
}

export const pwSessionArgumentsSchema = z.strictObject({
  action: text(),
  url: words(),
  session_id: words(),
  secret: words(),
  load_state_id: orNull(text()),
  record_har: boolean().default(false),
  url_filter: words(),
  device: words(),
  viewport: words(),
  locale: words(),
  timezone: words(),
  color_scheme: words(),
  touch: orNull(boolean()),
  isolated: boolean().default(false),
  trace: boolean().default(false),
  record_video: boolean().default(false),
});

export const pwFindArgumentsSchema = z.strictObject({
  session_id: text(),
  target: words(),
  role: words(),
  name: words(),
  text: words(),
  label: words(),
  placeholder: words(),
  test_id: words(),
  css: words(),
  xpath: words(),
  alt: words(),
  title: words(),
  nth: integer().default(-1),
  max: integer().default(5),
  max_items: integer().default(0),
  include_frames: boolean().default(false),
  selector: words(),
});

export const pwActArgumentsSchema = z.strictObject({
  session_id: text(),
  do: words(),
  target: words(),
  ref: words(),
  role: words(),
  name: words(),
  text: words(),
  label: words(),
  placeholder: words(),
  test_id: words(),
  css: words(),
  xpath: words(),
  alt: words(),
  title: words(),
  v: words(),
  url: words(),
  wait_after: words(),
  observe: boolean().default(true),
  max_items: integer().default(25),
  action: words(),
  value: words(),
  selector: words(),
  option_label: words(),
  option_value: words(),
  direction: words(),
  amount: integer().default(0),
  to: words(),
  files: list(forwarded()).nullable().default(null),
  strict: boolean().default(false),
  position: map(number()).nullable().default(null),
});

export const pwPageArgumentsSchema = z.strictObject({
  session_id: text(),
  op: words(),
  selector: words(),
  v: words(),
  index: integer().default(-1),
  max: integer().default(50),
  level: text().default("lite"),
  since_step: integer().default(0),
  viewport_only: boolean().default(true),
  max_items: integer().default(30),
  skip_screenshot: boolean().default(false),
  target: words(),
  full_page: boolean().default(false),
  action: words(),
  value: words(),
  include_frames: boolean().default(false),
  pierce_shadow: boolean().default(true),
  switch: boolean().default(false),
  offset: integer().default(0),
});

export const pwDialogArgumentsSchema = z.strictObject({
  session_id: text(),
  action: text().default("status"),
  text: words(),
  times: integer().default(1),
  sticky: boolean().default(false),
});

export const pwWaitArgumentsSchema = z.strictObject({
  seconds: number().default(0),
  session_id: words(),
  target: words(),
  selector: words(),
  condition: text().default("hidden"),
  expected_text: words(),
  attribute: words(),
  expected_value: words(),
  max_wait_s: integer().default(60),
  poll_ms: integer().default(300),
});

export const pwExpectArgumentsSchema = z.strictObject({
  session_id: text(),
  assertion: words(),
  target: words(),
  value: words(),
  timeout_ms: integer().default(5000),
  action: words(),
  selector: words(),
  v: words(),
});

export const pwChainArgumentsSchema = z.strictObject({
  session_id: text(),
  actions: list(map(forwarded())),
  stop_on_error: boolean().default(true),
  screenshot_on_fail: boolean().default(true),
  observe: boolean().default(true),
  max_items: integer().default(25),
});

export const pwLoginArgumentsSchema = z.strictObject({
  session_id: text(),
  secret: words(),
  username_target: words(),
  password_target: words(),
  submit_target: words(),
  wait_for: words(),
});

export const pwMockArgumentsSchema = z.strictObject({
  session_id: text(),
  action: text(),
  url_pattern: words(),
  status: integer().default(200),
  body: words(),
  content_type: text().default("application/json"),
  delay_ms: integer().default(0),
  times: integer().default(-1),
  is_regex: boolean().default(false),
});

export const pwRecorderArgumentsSchema = z.strictObject({
  session_id: text(),
  action: text(),
  format: text().default("playwright"),
});

export const pwObserveArgumentsSchema = z.strictObject({
  session_id: text(),
  mode: text().default("indexed"),
  viewport_only: boolean().default(true),
  max_items: integer().default(30),
  since_step: integer().default(0),
  action: words(),
  pierce_shadow: boolean().default(true),
});

export const pwA11yArgumentsSchema = z.strictObject({
  session_id: text(),
  scope: words(),
  selector: words(),
  target: words(),
});

export const pwVisualArgumentsSchema = z.strictObject({
  session_id: text(),
  name: text().default("default"),
  selector: words(),
  threshold: orNull(number()),
  update: boolean().default(false),
  target: words(),
  mask: list(text()).nullable().default(null),
});

export const pwMemoryArgumentsSchema = z.strictObject({
  op: words(),
  action: words(),
  site: words(),
  path: words(),
  to_path: words(),
  from_path: words(),
  query: words(),
  limit: integer().default(20),
  max_depth: integer().default(6),
});
