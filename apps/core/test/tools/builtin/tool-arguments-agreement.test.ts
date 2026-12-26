// SPDX-License-Identifier: MIT
/** apps/core/test/tools/builtin/tool-arguments-agreement.test.ts — each built-in tool's argument schema agrees with the definition published to the model (names, values, defaults, required and unknown arguments). */
import "../../moteur-environnement";

import type { Dict } from "@elpis/common";
import { argumentsDisagreements } from "@elpis/mcp-tools/test";
import type { ToolArgumentsSchema } from "@elpis/mcp-tools";
import { describe, expect, it } from "vitest";

import { definitionOutilAgent } from "../../../src/tools/builtin/agent-save";
import { agentSaveArgumentsSchema } from "../../../src/tools/builtin/agent-save-arguments-schema";
import { EDIT_DEFINITION, imageToolDefinition } from "../../../src/tools/builtin/image";
import {
  editImageArgumentsSchema,
  generateImageArgumentsSchema,
  viewImageArgumentsSchema,
} from "../../../src/tools/builtin/image-arguments-schema";
import { definitionOutilQuestion } from "../../../src/tools/builtin/question";
import { askUserArgumentsSchema } from "../../../src/tools/builtin/question-arguments-schema";
import { definitionOutilRoutine } from "../../../src/tools/builtin/routine";
import { routineSaveArgumentsSchema } from "../../../src/tools/builtin/routine-arguments-schema";
import { ATTENTE_MAX_S } from "../../../src/llm/constantes";
import { AGENTS } from "../../../src/tools/builtin/task/roster";
import {
  buildDefinition,
  DEFINITION_TASK_SEND,
  DEFINITION_TASK_STATUS,
  DEFINITION_TASK_WAIT,
} from "../../../src/tools/builtin/task/definition";
import { VIEW_DEFINITION } from "../../../src/tools/builtin/view-image";
import {
  taskArgumentsSchema,
  taskSendArgumentsSchema,
  taskStatusArgumentsSchema,
  taskWaitArgumentsSchema,
} from "../../../src/tools/builtin/task/task-arguments-schema";

const parameters = (definition: Readonly<Dict>): unknown => (definition["function"] as Dict)["parameters"];

/** Arguments these tools read as absent when null (their reading kept, see decisions-4.4.md). */
const nullAsAbsent = (...names: string[]): string[] => names.map((n) => `${n}: null accepted, not published`);

describe("built-in tools: argument schemas agree with their published definitions", () => {
  const tools: readonly (readonly [string, Readonly<Dict>, ToolArgumentsSchema, readonly string[]])[] = [
    [
      "generate_image",
      imageToolDefinition(4),
      generateImageArgumentsSchema,
      [
        ...nullAsAbsent("n"),
        // Published 1..maxN, read unbounded and clamped by the handler to the turn's remaining images.
        "n: 0 accepted, not published",
        "n: 5 accepted, not published",
      ],
    ],
    ["edit_image", EDIT_DEFINITION, editImageArgumentsSchema, nullAsAbsent("image")],
    ["view_image", VIEW_DEFINITION, viewImageArgumentsSchema, nullAsAbsent("image", "pages")],
    [
      "ask_user",
      definitionOutilQuestion(),
      askUserArgumentsSchema,
      // A list written as text or a single question reads as a list (decision 9); the questions are then read by the tool.
      [
        ...['"__probe__"', "7", "1.5", "true", "{}"].map((v) => `questions: ${v} accepted, not published`),
        // Unknown arguments ignored: the interface shows the questionnaire from the call's arguments whatever the result.
        "unknown arguments: published as refused, accepted",
      ],
    ],
    [
      "routine_save",
      definitionOutilRoutine(),
      routineSaveArgumentsSchema,
      nullAsAbsent("system_prompt", "skills", "tool_categories", "thinking_mode", "notify_on"),
    ],
    [
      "agent_save",
      definitionOutilAgent(),
      agentSaveArgumentsSchema,
      nullAsAbsent("tool_categories", "mcp_server_ids", "read_only", "max_iters", "thinking", "replace"),
    ],
    [
      "task",
      buildDefinition(),
      taskArgumentsSchema,
      // description and subagent_type read as empty when absent or null: a resume takes its agent type from its stored run, the label falls back to the agent type; the agent type is free text, trimmed, checked against the roster by the tool (unknown_agent with the valid choices).
      [
        "description: published as required, accepted when absent",
        "subagent_type: published as required, accepted when absent",
        ...nullAsAbsent("description", "subagent_type"),
        'subagent_type: "__not_listed__" accepted, not published',
        ...[...AGENTS.keys()].flatMap((a) => [
          `subagent_type: ${JSON.stringify(` ${a}`)} accepted, not published`,
          `subagent_type: ${JSON.stringify(a.toUpperCase())} accepted, not published`,
        ]),
        ...nullAsAbsent("task_id", "read_only", "background", "max_seconds", "inherit"),
      ],
    ],
    ["task_status", DEFINITION_TASK_STATUS, taskStatusArgumentsSchema, []],
    [
      "task_wait",
      DEFINITION_TASK_WAIT,
      taskWaitArgumentsSchema,
      // Published 1..ATTENTE_MAX_S, read unbounded and clamped by the handler.
      [
        ...nullAsAbsent("timeout_s"),
        "timeout_s: 0 accepted, not published",
        `timeout_s: ${ATTENTE_MAX_S + 1} accepted, not published`,
      ],
    ],
    ["task_send", DEFINITION_TASK_SEND, taskSendArgumentsSchema, nullAsAbsent("wrap_up")],
  ];

  it.each(tools)("%s", (_name, definition, schema, expected) => {
    expect(argumentsDisagreements(parameters(definition), schema)).toStrictEqual(expected);
  });
});
