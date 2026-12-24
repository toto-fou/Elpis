// SPDX-License-Identifier: MIT
/** services/browser/src/routes/recorder.ts — /recorder/*: recorder of gestures and its script (playwright, cypress, robot, json) written in /work/recordings. */
import type { Application, Request, Response } from "express";

import { noteFailure } from "../best-effort.ts";
import type { RecordedGesture, ServiceContext } from "../context.ts";
import { giveFile } from "../handover.ts";
import { robotCell, evalComment, scriptNotes, frameScope } from "../recorder_util.ts";
import type { RecordedTarget } from "../recorder_util.ts";
import { interceptors } from "../request.ts";
import { selectOptionArg } from "../result_util.ts";

/** Query of /recorder/dump (a type, not an interface: it must stay assignable to the generic Query). */
type QueryDump = {
  format?: string;
  session_id?: string;
};

/** Address of the open page when the recording starts: the script goes back there before its first gesture, unless that gesture is a goto. */
const openPage = (page: { url(): string } | null | undefined): string | undefined => {
  const url = page?.url() || "";
  return /^https?:/i.test(url) ? url : undefined;
};

/** Name or text that the inspection cut (final "…"). */
const isCut = (s: string | undefined): boolean => typeof s === "string" && s.length > 1 && s.endsWith("…");
const startOf = (s: string): string => s.slice(0, -1).trimEnd();
/** Literal text in a regular expression written between slashes. */
const pattern = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

export function registerRecorderRoutes(app: Application, ctx: ServiceContext) {
  const { getSession } = interceptors(ctx);
  app.post("/recorder/start", getSession, async (req: Request, res: Response) => {
    req.session!._recorder = {
      recording: true,
      start_ts: Date.now(),
      events: [],
      variables: new Map(),
      departure: openPage(req.session!.page),
    };
    res.json({ status: "recording", start_ts: req.session!._recorder.start_ts });
  });

  app.post("/recorder/stop", getSession, async (req: Request, res: Response): Promise<Response | void> => {
    if (!req.session!._recorder) {
      return res.json({ status: "not_started", count: 0 });
    }
    req.session!._recorder.recording = false;
    res.json({
      status: "stopped",
      count: req.session!._recorder.events.length,
      duration_ms: Date.now() - req.session!._recorder.start_ts,
    });
  });

  app.post("/recorder/clear", getSession, async (req: Request, res: Response) => {
    if (req.session!._recorder) {
      req.session!._recorder.events = [];
      req.session!._recorder.variables = new Map();
      req.session!._recorder.start_ts = Date.now();
      req.session!._recorder.departure = openPage(req.session!.page);
    }
    res.json({ status: "cleared" });
  });

  app.get("/recorder/status", getSession, async (req: Request, res: Response) => {
    const r = req.session!._recorder;
    res.json({
      recording: !!(r && r.recording),
      count: r ? r.events.length : 0,
      duration_ms: r ? Date.now() - r.start_ts : 0,
    });
  });

  app.get(
    "/recorder/dump",
    getSession,
    async (req: Request<unknown, QueryDump>, res: Response): Promise<Response | void> => {
      const format = req.query.format || "playwright";
      const r = req.session!._recorder;
      if (!r || r.events.length === 0) {
        return res.json({ format, count: 0, script: "", warning: "No events recorded." });
      }
      const events = r.events;

      function escape(s: unknown): string {
        return String(s == null ? "" : s)
          .replace(/\\/g, "\\\\")
          .replace(/'/g, "\\'");
      }
      function targetExpr(
        evt: RecordedGesture,
        fmt: string,
        reading: RecordedTarget = evt.locator || {},
      ): string {
        // Name or text cut by the inspection (final "…"): only its start is exported, looked for at the head of the name at replay.
        const cutName = isCut(reading.name);
        const l: RecordedTarget = {
          ...reading,
          ...(cutName ? { name: startOf(reading.name!) } : {}),
          ...(isCut(reading.text) ? { text: startOf(reading.text!) } : {}),
        };
        if (fmt === "playwright") {
          const page = frameScope(evt.frames, "playwright", escape);
          if (l.role && l.name)
            return `${page}.getByRole('${escape(l.role)}', { name: '${escape(l.name)}' })`;
          if (l.role) return `${page}.getByRole('${escape(l.role)}')`;
          if (l.label) return `${page}.getByLabel('${escape(l.label)}')`;
          if (l.placeholder) return `${page}.getByPlaceholder('${escape(l.placeholder)}')`;
          if (l.test_id) return `${page}.getByTestId('${escape(l.test_id)}')`;
          if (l.text) return `${page}.getByText('${escape(l.text)}')`;
          if (l.css) return `${page}.locator('${escape(l.css)}')`;
          if (l.xpath) return `${page}.locator('xpath=${escape(l.xpath)}')`;
          return `${page}.locator('${escape(evt.selector || "")}')`;
        }
        if (fmt === "cypress") {
          if (l.test_id) return `cy.get('[data-testid="${escape(l.test_id)}"]')`;
          if (l.role && l.name)
            return cutName
              ? `cy.findByRole('${escape(l.role)}', { name: /^${pattern(l.name)}/ })`
              : `cy.findByRole('${escape(l.role)}', { name: '${escape(l.name)}' })`;
          if (l.label) return `cy.findByLabelText('${escape(l.label)}')`;
          if (l.placeholder) return `cy.findByPlaceholderText('${escape(l.placeholder)}')`;
          if (l.text) return `cy.contains('${escape(l.text)}')`;
          if (l.css) return `cy.get('${escape(l.css)}')`;
          return `cy.get('${escape(evt.selector || "")}')`;
        }
        if (fmt === "robot") {
          // Robot Framework with the Browser library; `>>>` enters each frame.
          const frames = frameScope(evt.frames, "robot");
          if (l.role && l.name)
            return cutName
              ? `${frames}role=${l.role}[name=/^${pattern(l.name)}/]`
              : `${frames}role=${l.role}[name="${l.name}"]`;
          if (l.test_id) return `${frames}[data-testid="${l.test_id}"]`;
          if (l.label) return `${frames}label=${l.label}`;
          if (l.placeholder) return `${frames}[placeholder="${l.placeholder.replace(/[\\"]/g, "\\$&")}"]`;
          if (l.text) return `${frames}text=${l.text}`;
          if (l.css) return `${frames}${l.css}`;
          return `${frames}${evt.selector || ""}`;
        }
        return evt.selector || "";
      }

      // Clicked option of a choice (pick): its recorded selector, else its exact text.
      const optionOf = (e: RecordedGesture, fmt: string) =>
        targetExpr(e, fmt, e.option_locator || { text: e.option || "" });
      const jsFiles = (e: RecordedGesture) => `[${(e.files || []).map((f) => `'${escape(f)}'`).join(", ")}]`;
      let script: string;
      if (format === "json") {
        script = JSON.stringify(events, null, 2);
      } else if (format === "playwright") {
        const lines = ["import { test, expect } from '@playwright/test';", ""];
        const { secret_variables: aLire } = scriptNotes(events);
        if (aLire.length)
          lines.push(`// Secrets are not recorded: set ${aLire.join(", ")} in the environment.`, "");
        lines.push("test('recorded session', async ({ page }) => {");
        for (const e of events) {
          const t = targetExpr(e, "playwright");
          switch (e.action) {
            case "goto":
              lines.push(`  await page.goto('${escape(e.url)}');`);
              break;
            case "click":
              lines.push(`  await ${t}.click();`);
              break;
            case "fill":
              lines.push(
                `  await ${t}.fill(${e.secret ? `process.env.${e.secret} ?? ''` : `'${escape(e.value)}'`});`,
              );
              break;
            case "type":
              lines.push(
                `  await ${t}.type(${e.secret ? `process.env.${e.secret} ?? ''` : `'${escape(e.value)}'`});`,
              );
              break;
            case "press":
              lines.push(`  await page.keyboard.press('${escape(e.key || e.value)}');`);
              break;
            case "eval":
              lines.push(`  // eval not replayed: ${evalComment(e.script)}`);
              break;
            case "select":
              lines.push(`  await ${t}.selectOption(${selectOptionArg(e, "playwright")});`);
              break;
            case "check":
              lines.push(`  await ${t}.check();`);
              break;
            case "uncheck":
              lines.push(`  await ${t}.uncheck();`);
              break;
            case "hover":
              lines.push(`  await ${t}.hover();`);
              break;
            case "upload":
              lines.push(`  await ${t}.setInputFiles(${jsFiles(e)});`);
              break;
            case "pick":
              if (e.kind === "custom")
                lines.push(`  await ${t}.click();`, `  await ${optionOf(e, "playwright")}.click();`);
              else
                lines.push(
                  `  await ${t}.fill('${escape(e.value)}');`,
                  e.kind === "enter"
                    ? `  await ${t}.press('Enter');`
                    : `  await ${optionOf(e, "playwright")}.click();`,
                );
              break;
            default:
              lines.push(`  // ${e.action}: ${escape(JSON.stringify(e)).replace(/[\u2028\u2029]/g, " ")}`);
          }
        }
        lines.push("});");
        script = lines.join("\n");
      } else if (format === "cypress") {
        const lines = ["describe('recorded session', () => {", "  it('replays', () => {"];
        for (const e of events) {
          const t = targetExpr(e, "cypress");
          const gesture = [];
          switch (e.action) {
            case "goto":
              gesture.push(`cy.visit('${escape(e.url)}');`);
              break;
            case "click":
              gesture.push(`${t}.click();`);
              break;
            case "fill":
            case "type":
              gesture.push(
                e.secret
                  ? `${t}.type(Cypress.env('${e.secret}'), { log: false });`
                  : `${t}.type('${escape(e.value)}');`,
              );
              break;
            case "eval":
              gesture.push(`// eval not replayed: ${evalComment(e.script)}`);
              break;
            case "select":
              gesture.push(`${t}.select(${selectOptionArg(e, "cypress")});`);
              break;
            case "check":
              gesture.push(`${t}.check();`);
              break;
            case "uncheck":
              gesture.push(`${t}.uncheck();`);
              break;
            case "upload":
              gesture.push(`${t}.selectFile(${jsFiles(e)});`);
              break;
            case "pick":
              if (e.kind === "custom") gesture.push(`${t}.click();`, `${optionOf(e, "cypress")}.click();`);
              else
                gesture.push(
                  `${t}.type('${escape(e.value)}${e.kind === "enter" ? "{enter}" : ""}');`,
                  ...(e.kind === "enter" ? [] : [`${optionOf(e, "cypress")}.click();`]),
                );
              break;
            default:
              gesture.push(`// ${e.action}`);
          }
          // Gesture in <iframe>: played in the body of the frame's document.
          const frame =
            e.action === "goto" || e.action === "eval" ? "" : frameScope(e.frames, "cypress", escape);
          if (frame) lines.push(`    ${frame}.within(() => { ${gesture.join(" ")} });`);
          else lines.push(...gesture.map((g) => `    ${g}`));
        }
        lines.push("  });", "});");
        script = lines.join("\n");
      } else if (format === "robot") {
        const lines = ["*** Settings ***", "Library    Browser", ""];
        const { secret_variables: toProvide } = scriptNotes(events);
        if (toProvide.length)
          lines.push("*** Variables ***", ...toProvide.map((v) => `\${${v}}    %{${v}}`), "");
        lines.push("*** Test Cases ***", "Recorded Session");
        let openPage = false;
        for (const e of events) {
          const t = robotCell(targetExpr(e, "robot"));
          switch (e.action) {
            // The first goto opens the tab; the next ones navigate in it.
            case "goto":
              lines.push(`    ${openPage ? "Go To" : "New Page"}    ${robotCell(e.url)}`);
              openPage = true;
              break;
            case "click":
              lines.push(`    Click    ${t}`);
              break;
            case "fill":
              lines.push(
                e.secret
                  ? `    Fill Secret    ${t}    $${e.secret}`
                  : `    Fill Text    ${t}    ${robotCell(e.value)}`,
              );
              break;
            case "type":
              lines.push(
                e.secret
                  ? `    Type Secret    ${t}    $${e.secret}`
                  : `    Type Text    ${t}    ${robotCell(e.value)}`,
              );
              break;
            case "eval":
              lines.push(`    # eval not replayed: ${evalComment(e.script)}`);
              break;
            case "press":
              lines.push(`    Keyboard Key    press    ${robotCell(e.key || e.value)}`);
              break;
            case "select":
              lines.push(`    Select Options By    ${t}    ${selectOptionArg(e, "robot")}`);
              break;
            case "check":
              lines.push(`    Check Checkbox    ${t}`);
              break;
            case "uncheck":
              lines.push(`    Uncheck Checkbox    ${t}`);
              break;
            case "upload":
              lines.push(
                `    Upload File By Selector    ${t}    ${(e.files || []).map(robotCell).join("    ")}`,
              );
              break;
            case "pick":
              if (e.kind === "custom")
                lines.push(`    Click    ${t}`, `    Click    ${robotCell(optionOf(e, "robot"))}`);
              else
                lines.push(
                  `    Fill Text    ${t}    ${robotCell(e.value)}`,
                  e.kind === "enter"
                    ? `    Keyboard Key    press    Enter`
                    : `    Click    ${robotCell(optionOf(e, "robot"))}`,
                );
              break;
            default:
              lines.push(`    # ${e.action}`);
          }
        }
        script = lines.join("\n");
      } else {
        return res
          .status(400)
          .json({ error: `Unknown format: ${format}. Use: playwright|cypress|robot|json` });
      }

      const { secret_variables, notes } = scriptNotes(events);
      // The script is also written in /work/recordings, ready to be replayed in the sandbox.
      const ext = { playwright: "spec.js", cypress: "cy.js", robot: "robot", json: "json" }[format] || "txt";
      const name = `recording-${String(req.query.session_id || "").substring(0, 8)}-${Date.now()}.${ext}`;
      const given = await giveFile("recordings", name, Buffer.from(script)).catch((e: unknown) => {
        noteFailure("enregistreur.giveFile", e);
        return null;
      });
      res.json({
        format,
        count: events.length,
        script,
        ...(given
          ? { file: given.path }
          : { file_error: "The script could not be written in /work/recordings." }),
        ...(secret_variables.length ? { secret_variables } : {}),
        ...(notes.length ? { notes } : {}),
      });
    },
  );
}
