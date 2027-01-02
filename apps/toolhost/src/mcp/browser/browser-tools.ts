// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/browser-tools.ts — what the `browser` tools publish to the model: text, hints and result; their arguments are described where they are read. */
import {
  boolean,
  forwarded,
  integer,
  list,
  map,
  maybe,
  number,
  publishedTool,
  results,
  success,
  text,
} from "@elpis/mcp-tools";
import type { ToolFamily } from "@elpis/mcp-tools";
import { z } from "zod";

import {
  pwA11yArgumentsSchema,
  pwActArgumentsSchema,
  pwChainArgumentsSchema,
  pwDialogArgumentsSchema,
  pwExpectArgumentsSchema,
  pwFindArgumentsSchema,
  pwLoginArgumentsSchema,
  pwMemoryArgumentsSchema,
  pwMockArgumentsSchema,
  pwObserveArgumentsSchema,
  pwPageArgumentsSchema,
  pwRecorderArgumentsSchema,
  pwSessionArgumentsSchema,
  pwVisualArgumentsSchema,
  pwWaitArgumentsSchema,
} from "./browser-arguments-schema";

const BROWSER: ToolFamily = {
  famille: "browser",
  category: { name: "browser", label: "Browser", icon: "ph-globe", color: "sky" },
};
const POLICY = { serial: true, replay_safe: false };

export const pwSessionTool = publishedTool({
  ...BROWSER,
  name: "pw_session",
  arguments: pwSessionArgumentsSchema,
  description: `Manage the Playwright browser session lifecycle (headless Chromium).

action= :
  start       : open a session. Required: url=.
                SECRETS: when a secret attached to this conversation (listed
                in <secrets>) covers the url's origin, start opens a session
                for it with the secret's TLS policy (certificates checked
                unless the secret allows otherwise). It is an ordinary
                session: every tool works there, before and after a login.
                An http-auth secret (Basic/Digest) is applied at once and
                sent only to that origin; that session refuses record_har
                and trace. secret="<name>" picks one when several apply
                (else secret_ambiguous). Starting again for the same secret
                reuses its session; other starts never do. Log in to a form
                with pw_login(session_id, secret=...).
                HTTP auth (Basic/Digest) only comes from an attached http-auth
                secret: if a page answers 401 and none is attached for it, tell
                the user to attach one with /secret attach <name>. Login forms:
                see AUTH NOTE in pw_act.
                Use load_state_id= to resume cookies from a saved session.
                IDEMPOTENT PER USER: one browser instance per user. If you
                already have a session, start REUSES it and opens url= in a
                NEW TAB (returns reused=true + tab_index). record_har, trace,
                record_video and the EMULATION options only apply to a NEW session:
                on a reused one start refuses them (session_options_need_new_session):
                add isolated=true, or stop the session first. Use pw_page with
                action="tabs"/"tab_switch" to list/switch between your tabs.
                EMULATION (optional): device="iPhone 13"|"Pixel 7"|"iPad Mini"…
                OR viewport="1280x800"; plus locale=, timezone=,
                color_scheme="dark", touch=true. Default: desktop 1920x1080.
                LIMITS: you keep at most 3 sessions (4 with your sub-agents;
                list gives effective_max). At the limit, start closes your
                oldest IDLE session (an isolated one first; never a busy one
                or one opened for a secret) and says so: evicted_sessions +
                warning. When none can be closed it refuses (browser_quota,
                protected_sessions, fix): stop one, or reuse one.
                TESTING (optional): isolated=true (FRESH context, no reuse —
                for reproducible tests) ; trace=true ; record_video=true ;
                record_har=true.
  trace_export: stop tracing (trace=true) and return its file.
  stop        : close session. Required: session_id=. Returns the video and
                the HAR in recordings (in /work/downloads/).
  save_state  : save cookies/localStorage. Reusable via load_state_id.
  list        : list active sessions, with the limits: max (whole service),
                max_per_owner, max_per_group (account + sub-agents) and
                effective_max (what you can keep at once). Optional
                url_filter= (substring match on URL or domain) — returns
                matching sessions only.
  cleanup     : close all sessions + kill zombie browser processes.
  health      : browser service status: engine, uptime, your sessions
                (sessions=[...]) and session_count (all accounts).

PROTOCOL: you get a single instance. Call start whenever you need a URL —
it reuses your existing instance and opens a new tab rather than failing.
Switch between tabs with pw_page(action="tab_switch", index=N).

SYNONYMS (all pw_* tools): action= == op= == do=, value= == v=, target= == selector=.`,
  hints: ["openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_session — start/list/close/info on Playwright sessions.", {
      action: maybe(text()),
      session_id: maybe(text()),
      sessions: maybe(list(map(forwarded())), "Listing (action='list')."),
      url: maybe(text()),
    }),
  ),
});

export const pwFindTool = publishedTool({
  ...BROWSER,
  name: "pw_find",
  arguments: pwFindArgumentsSchema,
  description: `Locate element(s). Returns {count, matches:[{tag,text,visible,ref}]}.

include_frames=true : ALSO searches inside iframes (native Playwright
  page.frames()). Each match then carries \`frame:{name,url}\` and its \`ref\`
  stays actionable by pw_act (re-resolved on the right frame). Essential for
  legacy UIs built on iframes (framed login forms, etc.).

PREFERRED FORMAT — single target string (DSL):
  pw_find(target="role=button|name=Login")
  pw_find(target="label=Email")
  pw_find(target="placeholder=Search")
  pw_find(target="text=Welcome")
  pw_find(target="test_id=cta")
  pw_find(target="role=row|nth=0")
  pw_find(target="css=div.product-card", max=20)

LEGACY (still supported): pw_find(role="button", name="Login").

Strategy preference (most → least robust):
  role+name > label > placeholder > test_id > text > css > xpath

The returned \`ref\` can be passed to pw_act(target="ref=loc_xxx"). It stays
valid \`ref_ttl_s\` seconds (300) and is reusable — but on content that shifts
or disappears, re-run pw_find right before acting.
If you call pw_find with no target/selector, it returns smart_inspect (lite).

selector=  : raw CSS, synonym of target= (wrapped as "css=…"). target wins.

max=       : cap on locator matches returned (default 5).
max_items= : pagination cap, same knob as pw_page/pw_act. >0 caps the
             no-target smart_inspect fallback AND overrides \`max\` for
             matches (one consistent name across the pw_* API).`,
  hints: ["readOnly", "openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_find — locate one or many DOM elements via the DSL or selector.", {
      session_id: maybe(text()),
      found: maybe(boolean()),
      count: maybe(integer(), "How many matches were returned (capped by max=)."),
      total: maybe(integer(), "How many elements matched before the cap."),
      matches: maybe(
        list(map(forwarded())),
        "Each {tag, text, role, visible, enabled, ref, xpath, in_viewport, frame?}.",
      ),
      ref_ttl_s: maybe(
        integer(),
        "Seconds a returned `ref` stays valid on the service — re-run pw_find after that, or sooner on content that shifts/disappears.",
      ),
      ref_reusable: maybe(
        boolean(),
        "True: the same ref can be passed to several pw_act calls until it expires.",
      ),
      usage_hint: maybe(text()),
      node: maybe(map(forwarded()), "Single-match descriptor (tag, role, attributes, text…)."),
      nodes: maybe(list(map(forwarded())), "Multi-match descriptors."),
    }),
  ),
});

export const pwActTool = publishedTool({
  ...BROWSER,
  name: "pw_act",
  arguments: pwActArgumentsSchema,
  description: `Act on an element or page.

PREFERRED — target DSL (single string):
  pw_act(sid, action="click", target="role=button|name=Login")
  pw_act(sid, action="click", target="text=Add to cart")
  pw_act(sid, action="fill",  target="label=Email",       value="me@x.com")
  pw_act(sid, action="fill",  target="placeholder=Search",   value="invoices")
  pw_act(sid, action="press", value="Enter")       # no target = current focus
  pw_act(sid, action="select", target="label=Country", option_label="France")
  pw_act(sid, action="pick",  target="css=#city", option_label="Lyon")  # ANY dropdown
  pw_act(sid, action="scroll", direction="down", amount=800)   # page
  pw_act(sid, action="goto",  url="https://example.com")
  pw_act(sid, action="click", target="ref=loc_abc")  # ref from pw_find
  pw_act(sid, action="drag",   target="css=#column-a", to="css=#column-b")   # drag & drop
  pw_act(sid, action="expand", target="role=treeitem|name=Tables")           # open a tree node

SYNONYMS (all pw_* tools): action= == do=, value= == v=, selector= == target=.

TARGET MATCHING: the target is counted before acting.
  - no match after ~2 s -> element_not_found right away, with \`suggestions\`
    (targets with a close name, else of the same role). Wait first with
    pw_wait when the element shows up late.
  - several matches -> acts on the FIRST, returns matched=N + warning.
    strict=true refuses instead (ambiguous_target + \`candidates\`, each with
    a ref). Add |nth=K (0-based) to the target to choose one: the result
    shows it (resolved_selector ….nth(K)) and still warns about the N matches.
  - name= is matched as the WHOLE name first (case-insensitive), then as a
    substring ("Start" may hit "Restart": name_match="substring" + warning).
  Each gesture waits up to 8 s for its element to be actionable (same
  default as pw_chain), so the service error arrives before the tool timeout.
  - success means the gesture reached a real, visible element: an element
    another one covers (overlay, banner) -> click_intercepted with
    covering_element, and nothing was clicked; close or wait for it first.
    A success by the fallback ladder names what it acted on (resolved_element).

AUTH NOTE: HTTP auth (Basic/Digest) only comes from an attached http-auth
secret, applied by pw_session(action="start", url=…). Login form: if a secret
attached to this conversation covers the site, use pw_login in the session
pw_session opens for it. Otherwise you may fill credentials you already know
(given by the user in this chat, or shown on the page for a demo or test
account), like any test data you type: it is ordinary input. If you do not
know them, tell the user: they can attach a secret with /secret attach <name>
(stored encrypted) or give them in the chat (kept in plain text in the chat
history). A goto on a protected page returns the auth_hint field as a
reminder.

Actions (action=):
  click | fill | press | hover | check | uncheck | focus | type | clear
  dblclick | rclick | goto | back | forward | reload
  upload     : put files in an <input type=file> (target=). files= : paths
               inside your sandbox /work (["report.pdf"], ["/work/a.csv"]) or
               {"name", "content_base64", "mime_type"?} objects. Nothing
               outside /work is readable (file_not_found, files_required).
  select     : NATIVE <select> only. Prefer option_label= (what you SEE) or
               option_value=. The options are listed in pw_page("inspect").
               <select multiple>: option_label="A, C" (comma-separated; a
               list in pw_chain) selects every option listed.
  pick       : ANY dropdown — native <select>, autocomplete input, or a custom
               div/ul/role=listbox one. Opens it and clicks the option for you.
               Use this when the control is not a real <select>.
  scroll     : NO target  → scrolls the PAGE (direction=, amount=). When the
               page itself cannot scroll (max_y=0 — GWT/desktop-like layouts
               scroll INSIDE a panel), the largest scrollable container is
               scrolled instead and named in \`container\` (strategy=
               container-scroll); target it explicitly next time. The list
               of scrollable panels is in pw_page("inspect").scrollables.
               target= + direction= → scrolls INSIDE that container.
               target= alone → brings the element into view.
  drag       : drag target= and drop it on to= (DSL). Pointer drag first
               (Playwright dragTo), then synthetic HTML5 drag events when
               the drop did not land. Without to=, direction=/amount= drag
               by an offset in pixels.
  expand | collapse : open / close a tree node or disclosure (GWT CellTree,
               ARIA tree, accordion). A plain click on a tree item usually
               only SELECTS it: this tries the toggle icon, then
               focus + ArrowRight/ArrowLeft, then dblclick, and VERIFIES
               aria-expanded. Result: expanded_before / expanded / method.
               (A click on a tree item also reports \`expanded\` so you can
               see it did not open.)

wait_after= : "network" (wait networkidle, max 6s) | "selector:#x" |
              "text:Welcome" | <int ms>. Use after navigation-triggering clicks.

value= : text for fill/type, key for press (Enter/Tab/Escape/etc).
option_label= / option_value= : for select/pick. option_label is the visible
     text; option_value is the underlying value=. Passing the visible text as
     value= still works but is guessed. Both return \`selected\` (the option
     really chosen); option_not_found lists the available \`options\`.
direction= : down|up|left|right (scroll). amount= : pixels, default 500.
position= : {"x": 20, "y": 80} pixels from the target's top-left corner, for
     click / dblclick / rclick / hover on one point of a canvas or a map
     (default: the center).
A gesture that starts a download returns downloads: [{file, path, size}].

observe= : when true (default) the result carries \`page_after\` — a fresh
     lite snapshot of the page AFTER the action, so you SEE the outcome in
     THIS call (no separate pw_page(action="inspect") needed). Set false only for
     speed-critical sequences where you do not need to see the result.

max_items= : cap on the interactive elements listed in \`page_after\`
     (default 25, clamped 1-200). Lower it (e.g. 5-10) to save tokens on
     dense pages when you only need confirmation the action landed.`,
  hints: ["openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_act — click / fill / type / press / select / hover / drag / expand…", {
      session_id: maybe(text()),
      action: maybe(text()),
      target: maybe(text(), "DSL or selector that was acted upon."),
      status: maybe(text(), "Service outcome ('success')."),
      strategy: maybe(
        text(),
        "How the element was reached: ref | by_official | smart:<strategy> | page-scroll | container-scroll | keyboard.",
      ),
      resolved_selector: maybe(
        text(),
        "The Playwright expression the service actually used (e.g. getByRole('button', { name: /Login/i }).first()).",
      ),
      attempts: maybe(
        list(map(forwarded())),
        "Ordered resolution attempts {via, ok, error?, ms?} — shows when the official locator failed and a fallback landed.",
      ),
      url: maybe(text(), "Page URL after the action."),
      selected: maybe(map(forwarded()), "select/pick: the option really chosen {value, label, index}."),
      expanded: maybe(
        boolean(),
        "click/expand/collapse on a tree item or disclosure: aria-expanded AFTER the action (null when the element declares none).",
      ),
      page_after: maybe(map(forwarded()), "Lite snapshot of the page after the action (observe=true)."),
      screenshot_url: maybe(text(), "When action involved a screenshot."),
      step: maybe(integer(), "Step number within the session."),
    }),
  ),
});

export const pwPageTool = publishedTool({
  ...BROWSER,
  name: "pw_page",
  arguments: pwPageArgumentsSchema,
  description: `Page-level operations (no element target by default).

OPERATIONS (action=):
  inspect    : compact semantic map of the page.
               level= lite|nav|full (default lite — saves ~70% tokens).
                 lite : idx, type, role, name, text, selector, in_viewport
                 nav  : + form structures + href + region
                 full : all fields incl. colors, rect
               Each interactive carries \`role\` + accessible \`name\`. PREFER
               building targets from them — target="role=<role>|name=<name>"
               is the most robust locator (resolves via getByRole). Fall
               back to \`selector\` only when role/name are empty. A name
               longer than 80 characters ends with "…": passed as name= it
               matches as a prefix. Every \`selector\` matches exactly ONE
               element.
               \`tables\` (every level, up to 10): {selector, rows, cols,
                 headers, header_source: th|first_row|none}.
               A \`<select>\` always carries its \`options\` — pass one of those
               labels to pw_act(action="select", option_label=…).
               \`detected_by\` means the element was found by heuristic (cursor,
               widget class) and has NO declared role: target it BY TEXT.
               \`expanded\` tells you whether a dropdown is already open.
               include_frames=True : ALSO lists what is inside <iframe>s
                 (each item carries \`frame\`). Reach those via
                 pw_find(include_frames=true) → ref → pw_act(target="ref=…").
               since_step=N : returns ONLY elements changed since step N
                              (use \`step\` from a previous inspect;
                              cuts ~80% of tokens on stable pages).
               viewport_only=True : drops offscreen elements. The result
                 says what it DROPPED: \`candidates_total\` and
                 \`omitted:{offscreen,hidden,too_small,over_max}\` — when the
                 element you expect is missing, look there before
                 concluding it does not exist (raise max_items, or
                 viewport_only=False).
               max_items=30 : caps returned interactives count.
               skip_screenshot=True (default in lite) : no PNG written.
               pierce_shadow=True : reaches inside open shadow roots.
                 Interactive shadow elements are listed inline (each carries
                 in_shadow + shadow_host); a shadow root that holds only TEXT
                 (a web component with no controls) is listed as a
                 \`shadow-content\` item (in_shadow=true, its text as name), and
                 \`shadow:[{host,text,interactive}]\` summarizes every host.
                 \`shadow_hosts\` counts the components seen.
               \`scrollables\` is ALWAYS present ({selector, h, sh, top,
                 in_viewport}). Empty [] = the page itself scrolls (or nothing
                 does); non-empty = an inner panel scrolls — scroll INSIDE one
                 with pw_act(action="scroll", target="css=<selector>",
                 direction="down"). A page scroll that hits max_y:0 auto-scrolls
                 the largest panel and names it in \`container\`.
  screenshot : viewport capture, OR element-cropped if target= provided.
               full_page=True for full document (heavy, use sparingly).
               Returns {screenshot, screenshot_url}.
  wait       : wait for an element to be visible. Required: target= (or selector=).
  eval       : run JS (value=script). An expression ("document.title") returns
               its value; statements run as an async function body (end with
               \`return x\`; a throw is reported as is). A script that has not
               finished after 8 s returns eval_timeout and is abandoned.
               Result capped (see OUTPUT SIZE).
  extract    : extract HTML TABLES (tables only — use "text" for prose).
               target= narrows to ONE table; without it, the first one.
               Rows by pages: max= rows (default 50, up to 500) from
               offset= (default 0); each row maps a header (th, else col_N)
               to the cell text, plus \`_actions\` (its buttons/links).
               level="full" adds cell colors. Result: headers, rows,
               total_rows, count, and next_offset while rows remain.
  element    : everything about ONE element — all attributes, computed
               cursor/pointer-events/z-index, readOnly, contentEditable, and
               every <option> of a select. THE call to make when a click or a
               fill did not do what you expected. Required: target=.
  frames     : list the <iframe>s of the page (url, name, index).
  text       : extract textContent. Optional target=/selector= (default: whole page).
               The text of open shadow roots INSIDE the target is appended.
               A long text comes in parts: total_length, then next_offset to
               pass as offset= for the next part.
               include_frames=True : appends the text of each <iframe> (their
               content NEVER appears in the parent document's text).
  tabs       : list tabs (\`active\` = index of the tab actions run on).
  tab_new    : open tab (value=url). It opens in the BACKGROUND: actions keep
               running on the current tab unless switch=true. The result gives
               the new tab_index and \`active\`.
  tab_switch : index= required.
  tab_close  : index= required.
               A link or script that opens a new window (target=_blank,
               window.open) adds a tab WITHOUT switching to it: the result of
               that action carries opened_tab {index, url, switch_with} - call
               pw_page(action="tab_switch", index=...) to act on it.
  network    : recent network requests log — document + XHR/fetch, each
               {dir:REQ|RES, method, url, type, host, same_origin, status,
               postData}. Same-origin and document entries are kept first
               when the log exceeds max= (default 50); \`by_host\` counts
               everything, \`total\` is the size before the cap.
               value= filters on a URL substring.
  pdf        : export PDF.

OUTPUT SIZE: a result stays under ~24,000 characters. eval, extract and text
  cap what they return at 20,000 characters and say so: truncated=true,
  omitted (what was left out: characters, items, keys or rows) and a hint.
  A long eval string is cut; a list or object keeps its first items or keys.
  extract and text continue with offset=next_offset.

SYNONYMS (all pw_* tools): action= == op=, value= == v=, target= == selector=.

EXAMPLES:
  pw_page(sid, action="inspect")                          # lite, viewport only
  pw_page(sid, action="inspect", level="full")            # exhaustive (heavy)
  pw_page(sid, action="inspect", since_step=3)            # diff since step 3
  pw_page(sid, action="screenshot", target="role=dialog") # cropped to dialog
  pw_page(sid, action="eval", value="return document.title")`,
  hints: ["openWorld"],
  policy: POLICY,
  result: results(
    success(
      `Result of pw_page — inspect / screenshot / wait / eval / extract / text / tabs / network / pdf.

\`\`status\`\` is an integer (HTTP code of a navigation) or a string
(\`\`success\`\` for screenshot, tabs and pdf, \`\`found\`\` for wait).`,
      {
        session_id: maybe(text()),
        action: maybe(text()),
        url: maybe(text()),
        title: maybe(text()),
        status: forwarded({ anyOf: [{ type: "integer" }, { type: "string" }, { type: "null" }] })
          .default(null)
          .describe("HTTP status of the last navigation (int), or the service outcome ('success', 'found')."),
        screenshot: maybe(text(), "screenshot: PNG file name on the browser service."),
        screenshot_url: maybe(
          text(),
          "screenshot: app-relative URL serving that PNG (/api/playwright/screenshot/<file>).",
        ),
        screenshot_step: maybe(
          integer(),
          "Step counter of the session (each call also writes step_<sid>_<N>.png).",
        ),
      },
    ),
  ),
});

export const pwDialogTool = publishedTool({
  ...BROWSER,
  name: "pw_dialog",
  arguments: pwDialogArgumentsSchema,
  description: `Decide in advance how the next native dialog will be answered.

Native dialogs (alert / confirm / prompt) freeze the page until they are
answered, so the browser answers them for you: it ACCEPTS everything by
default. That default means you can never cancel a confirm, and never answer
a prompt (it gets an empty string). Arm a different answer BEFORE the click
that opens the dialog.

action= :
  accept : accept the next dialog. text= is the answer for a prompt.
  dismiss: cancel it (the "Cancel" button of a confirm).
  status : what is currently armed, and the last dialog seen
           ({type, message, action}) — use it to READ what the page asked.
  reset  : back to the default (accept).

times= : how many dialogs this policy covers (default 1, max 20). Useful for
         a flow that chains several confirms.
sticky=true : keep the policy until action="reset" (times= is then ignored).

status returns {armed, last, seen, history (last 10 dialogs), last_policy
(armed|default), default_when_unarmed:"accept", sticky}.

This call returns IMMEDIATELY — it arms a policy, it does not wait.

EXAMPLE — cancel a deletion:
  pw_dialog(sid, action="dismiss")
  pw_act(sid, action="click", target="role=button|name=Delete")
  pw_dialog(sid, action="status")   # → last: {type:"confirm", message:"Sure?"}`,
  hints: ["openWorld"],
  policy: POLICY,
  result: results(map(forwarded())),
});

export const pwWaitTool = publishedTool({
  ...BROWSER,
  name: "pw_wait",
  arguments: pwWaitArgumentsSchema,
  description: `Wait — for an element to DISAPPEAR, for a dynamic condition, or a fixed pause.

TWO MODES:
  1. Fixed pause — pw_wait(seconds=3)
     Sleeps N seconds (max 300). No session/target needed. Use sparingly (for
     an animation or a rate-limit); prefer a condition wait when you can.
  2. Condition wait — pw_wait(session_id=..., target=..., condition=...)
     Polls until the condition holds or max_wait_s elapses. Requires session_id
     and target= (DSL) or selector= (CSS/text/xpath).

CONDITIONS (default 'hidden'):
  hidden            : element gone / invisible  ← wait for a spinner/overlay/modal to vanish
  visible           : element appears and is visible
  attached          : element exists in the DOM (visible or not)
  detached          : element removed from the DOM
  text_contains     : element text contains expected_text=
  text_changes      : element text differs from its value when the wait began
  count_increases   : more elements match target= than at start
  count_decreases   : fewer elements match target= than at start
  attribute_changes : attribute= changes (or equals expected_value= when given)

RETURNS {ok, mode, condition, status, elapsed_ms, via, polled_value}. If the
condition is not met within max_wait_s, returns ok=False with timed_out=True —
a NORMAL outcome (the element simply never disappeared), not an error; decide
your next step from it. \`polled_value\` ({count, text, attr, visible}) is what
the element showed LAST — read it before retrying with another condition.

EXAMPLES:
  pw_wait(seconds=2)                                                       # fixed pause
  pw_wait(session_id=s, target="css=.spinner", condition="hidden")         # wait to disappear
  pw_wait(session_id=s, target="role=dialog", condition="hidden", max_wait_s=20)
  pw_wait(session_id=s, selector="#status", condition="text_contains", expected_text="Done")

The target is resolved EXACTLY like pw_expect (same by_*/ref locator on the
service, same fallback ladder on a raw selector), so a wait and the expect
that follows always look at the same element. Waits poll in short chunks, so
they never block other browser calls on the same session and never trip a
request timeout.`,
  hints: ["readOnly", "openWorld"],
  policy: { serial: true, replay_safe: false, timeout_s: 330 },
  result: results(
    z.looseObject({
      ok: boolean().default(true),
      session_id: maybe(text()),
      mode: maybe(text(), "'duration' (fixed sleep) or 'condition' (dynamic wait)."),
      condition: maybe(
        text(),
        "visible|hidden|attached|detached|text_contains|text_changes|attribute_changes|count_increases|count_decreases.",
      ),
      status: maybe(
        text(),
        "Server outcome for a condition wait: found|hidden|attached|detached|matched|changed|timeout.",
      ),
      selector: maybe(text(), "Resolved Playwright selector used for the wait."),
      via: maybe(
        text(),
        "How the target was resolved on the service: official (by_*/ref) | smart:<strategy> | raw.",
      ),
      polled_value: maybe(
        forwarded(),
        "Last value observed while polling ({count, text, attr, visible}) — on a timeout it tells you WHAT the element showed instead.",
      ),
      elapsed_ms: maybe(integer(), "Wall-clock elapsed time in milliseconds."),
      timed_out: maybe(boolean(), "True iff the condition was not met before max_wait_s (ok=False)."),
    }).describe(`Result of pw_wait — wait for a dynamic condition or a fixed duration.

\`\`ok\`\` overrides the base \`\`Literal[True]\`\`: a wait that expires without
the condition being met returns \`\`ok=False\`\` with \`\`timed_out=True\`\` — it
is a *normal* outcome (the element simply never disappeared), NOT an error
envelope. Transport/session failures still return an ErrEnvelope.`),
  ),
});

export const pwExpectTool = publishedTool({
  ...BROWSER,
  name: "pw_expect",
  arguments: pwExpectArgumentsSchema,
  description: `Assert a condition. Returns {pass: bool, actual, expected, screenshot_url?}.

ELEMENT ASSERTIONS (require target=):
  visible      : element exists and is visible.
  hidden       : element does not exist OR is invisible.
  enabled      : element is interactable.
  disabled     : element is disabled.
  checked      : checkbox/radio is checked.
  unchecked    : checkbox/radio is not checked.
  text-equals  : element textContent == value (trimmed, normalized).
  text-contains: element textContent contains value.
  value-equals : input value == value.
  count-eq     : exactly value (int) elements match the target.
  count-gte    : at least value (int) elements match.
  attr-equals  : attribute (value="attr=foo") equals (value="attr=foo|val=bar").
                 Use compound DSL: target="role=link|name=Docs",
                 value="attr=href|val=/docs".

PAGE ASSERTIONS (no target):
  url-equals    : page.url() == value.
  url-contains  : page.url() contains value.
  url-matches   : page.url() matches regex value.
  title-contains: document.title contains value.

EXAMPLES:
  pw_expect(sid, action="visible", target="role=alert|name=Saved")
  pw_expect(sid, action="text-equals", target="css=h1.title", value="Welcome John")
  pw_expect(sid, action="count-eq", target="role=row", value="5")
  pw_expect(sid, action="url-contains", value="/dashboard")
  pw_expect(sid, action="disabled", target="role=button|name=Submit")

SYNONYMS (all pw_* tools): action= == assertion=, value= == v=, target= == selector=.

This is the primitive for IHM testing. Combine multiple expects to build
an assertion suite. Failures include a screenshot and a hint.`,
  hints: ["readOnly", "openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_expect — assertion (visible, hidden, contains_text, …).", {
      session_id: maybe(text()),
      expectation: maybe(text()),
      passed: maybe(boolean()),
    }),
  ),
});

export const pwChainTool = publishedTool({
  ...BROWSER,
  name: "pw_chain",
  arguments: pwChainArgumentsSchema,
  description: `Execute multiple actions in a single round-trip (max 30).

actions= : list of {action, target?, value?, key?, url?, wait_after?, ms?}
  action values: click | fill | type | press | select | check | wait | scroll | goto | hover
  (per-step synonyms accepted: action|do|type, value|v)

EXAMPLES:
  # Form flow in one call (typed values are ordinary input; a login with an
  # attached secret goes through pw_login):
  pw_chain(session_id, actions=[
    {"action": "fill", "target": "label=Email",   "value": "me@x.com"},
    {"action": "fill", "target": "label=Message", "value": "Hello"},
    {"action": "click", "target": "role=button|name=Send", "wait_after": "network"},
  ])

  # Wait + verify pattern:
  pw_chain(session_id, actions=[
    {"action": "wait", "ms": 500},
    {"action": "click", "target": "test_id=continue"},
  ])

Returns {ok, total, executed, failed, results:[{step, action, success, ...}],
page_after}. ok=false when a step failed — read \`results\` (code, alternatives +
screenshot when enabled). Each step waits up to 8 s for its element (same
default as pw_act); a step whose target matches nothing fails fast with
code=element_not_found and \`alternatives\` (targets with a close name). observe=true (default) attaches \`page_after\`, a
lite snapshot taken AFTER the last step (max_items= caps it) — the same
grounding pw_act gives; set observe=false for speed-critical sequences.
Use this when you have a deterministic sequence to save 5-10x tool-call latency.`,
  hints: ["openWorld"],
  policy: POLICY,
  result: results(
    z.looseObject({
      ok: boolean().default(true),
      session_id: maybe(text()),
      total: maybe(integer(), "Steps requested."),
      executed: maybe(integer(), "Steps actually run (stop_on_error halts the rest)."),
      failed: maybe(integer(), "Steps that failed."),
      results: maybe(
        list(map(forwarded())),
        "Per-step results {step, action, success, duration_ms, …, error?, alternatives?}.",
      ),
      page_after: maybe(map(forwarded()), "Lite snapshot of the page after the chain (observe=true)."),
      steps: maybe(list(map(forwarded())), "Per-step results (legacy alias)."),
      completed: maybe(integer()),
      failed_at: maybe(integer(), "0-based index of the first failing step (if any)."),
    }).describe(`Result of pw_chain — multi-step action sequence in one call.

\`\`ok\`\` overrides the base \`\`Literal[True]\`\`: a chain whose step fails
returns \`\`ok=False\`\` with the per-step \`\`results\`\` — an ordinary outcome
the model must read, NOT an error envelope (typed \`\`Literal[True]\`\`, a
failed step would become a \`\`-32602\`\` schema error).`),
  ),
});

export const pwLoginTool = publishedTool({
  ...BROWSER,
  name: "pw_login",
  arguments: pwLoginArgumentsSchema,
  description: `Log in on the current page with a secret the user attached to this conversation
(listed in <secrets>). You never see or type the value: this ONE call is the
protected login step. It reloads the login page from the network (scripts you ran
there before are gone), pauses your mocks and the session's other tabs, checks the
login fields, fills them, submits, then replaces every tab that received the
secret by a fresh one, without giving you control in between. Before and after
it, the session is an ordinary one: eval, mocks, recorder and exports work.

Prerequisite: a session opened by pw_session(action="start", url=...) on one of
the secret's origins (secret="<name>" there when several apply): it carries the
secret's TLS policy. Anywhere else the call is refused (secret_session_required).
Refused while the session records a HAR or a trace (secret_recording_active):
export the trace first with pw_session(action="trace_export"); a HAR records
until its session is closed.

  pw_login(session_id, secret="intranet-admin")          # fields detected
  pw_login(session_id, secret="intranet-admin",
           username_target="label=Email",
           password_target="label=Password",
           submit_target="role=button|name=Sign in",
           wait_for="role=heading|name=Dashboard")

secret=           : name of a web-login secret attached to this conversation;
                    optional when exactly one attached secret covers the
                    form's origin.
username_target=, password_target= : optional. Without them the fields are
                    detected (autocomplete="username" / "current-password",
                    then the single visible password field). Semantic targets
                    (label=, placeholder=, role=...|name=..., text=, test_id=,
                    alt=, title=, css=) or a ref from pw_find; each must match
                    ONE visible field.
submit_target=    : the button to click; without it Enter is pressed in the
                    last field filled.
wait_for=         : a target that appears once logged in - recommended: the
                    call waits for it (40 s budget for the whole login).

The secret is typed only if the frame that holds the fields, and every frame
around it, is on one of the secret's origins and the form posts to that origin.
Multi-step logins (identifier first, password on the next page): call pw_login
once per step.
Returns {ok, status: "submitted", outcome: navigated|field_gone|wait_for, fields,
detected, url, title, documents_replaced, secret, page_after}. Failures carry a
code: secret_login_failed (outcome no_change, login_form_shown_again,
wait_for_missing or form_invalid; the fields were cleared; read page_message),
secret_scope_mismatch, secret_target_required, secret_recording_active,
secret_session_required, secret_login_busy, secret_not_attached, secret_unknown,
secret_type_mismatch, secret_unverified, secret_ambiguous. If no secret is attached
for this site and you do not know the credentials, tell the user: they can attach
one with /secret attach <name> (stored encrypted) or give them in the chat (plain
text in the chat history; then fill the form with pw_act).`,
  hints: ["openWorld"],
  policy: { ...POLICY, confirm: { rule: "browser_login" } },
  result: results(
    success(
      "Result of pw_login: the login was submitted and its outcome judged; values are never returned.",
      {
        session_id: maybe(text()),
        status: maybe(text()),
        outcome: maybe(text()),
        secret: maybe(text()),
        url: maybe(text()),
        title: maybe(text()),
        page_after: maybe(map(forwarded())),
      },
    ),
  ),
});

export const pwMockTool = publishedTool({
  ...BROWSER,
  name: "pw_mock",
  arguments: pwMockArgumentsSchema,
  description: `Mock network responses to test UI under controlled backend conditions.

action= :
  add    : register a mock. url_pattern= : a substring of the request URL;
           with is_regex=true, a regular expression, raw ("/api/.*\\?id=\\d+$")
           or between slashes with flags ("/api/users/i"). status= (100-599),
           body= (string), content_type=, delay_ms= (0-60000), times= (-1 =
           unlimited, else 1 or more). An invalid field is refused
           (invalid_mock, with the field and a fix).
           When several mocks match a request, the FIRST added (still
           active) wins: add the most specific first, a catch-all last.
  list   : list active mocks for this session.
  clear  : remove all mocks for this session.
  remove : remove mocks matching url_pattern=.

EXAMPLES — testing UI under failure conditions:
  pw_mock(sid, "add", url_pattern="/api/users", status=500, body='{"error":"DB down"}')
  pw_mock(sid, "add", url_pattern="/api/slow", delay_ms=3000)
  pw_mock(sid, "add", url_pattern="/api/login", status=401, times=1,
          body='{"error":"bad creds"}')

Returns {status, id?, mocks_count?, removed?}; add warns when a substring
url_pattern looks like a regular expression.`,
  hints: ["openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_mock — install/remove request mocks for the session.", {
      session_id: maybe(text()),
      action: maybe(text()),
      mock_id: maybe(text()),
      active_mocks: maybe(integer()),
    }),
  ),
});

export const pwRecorderTool = publishedTool({
  ...BROWSER,
  name: "pw_recorder",
  arguments: pwRecorderArgumentsSchema,
  description: `Record session actions and dump them as a reproducible test script.

action= :
  start : begin recording (idempotent — restarts).
  stop  : stop recording.
  dump  : return the recorded sequence in \`format\`.
          format= playwright | robot | cypress | json
          A gesture inside an iframe replays in its frame (frameLocator in
          playwright, the frame's document body in cypress, \`>>>\` in robot).
          pick (any dropdown) and upload are exported too: uploads by file
          name (setInputFiles, selectFile, Upload File By Selector; dump
          lists the files in notes). Robot opens the first page with
          New Page, then navigates with Go To.
  clear : drop the recording.
  status: returns {recording: bool, count: int}.

EXAMPLES:
  pw_recorder(sid, "start")
  # ... user / agent does pw_act calls ...
  pw_recorder(sid, "dump", format="playwright")
  → returns a runnable .spec.js file as text.

SECRETS: values typed into password fields (or fields whose name / label says
password, token, secret, OTP, PIN, API key…) are NEVER recorded. The script
reads them from the environment instead — process.env.PASSWORD (playwright),
Cypress.env('PASSWORD'), Robot \`Fill Secret    <sel>    $PASSWORD\` with
\${PASSWORD} taken from %{PASSWORD} — and dump lists them in secret_variables.
pw_page eval calls are kept as COMMENTS, not replayed (arbitrary page scripts
are not user gestures): dump says so in notes; port them by hand if needed.

Use this to turn an exploratory agent run into a CI-ready regression test.`,
  hints: ["openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_recorder — start/stop interaction recording for replay.", {
      session_id: maybe(text()),
      action: maybe(text()),
      recording: maybe(boolean()),
      steps_captured: maybe(integer()),
    }),
  ),
});

export const pwObserveTool = publishedTool({
  ...BROWSER,
  name: "pw_observe",
  arguments: pwObserveArgumentsSchema,
  description: `Multi-mode page observation with explicit cost/robustness tradeoff.

action= (synonym: mode=) :
  indexed : compact text list — "[0] button "Login"", "[1] input "Email"",
            ... Cheap on tokens. LLM responds with the index. Use as default
            for new pages or when AX cache is empty.
  ax      : same as pw_page(action="inspect", level="lite"). Returns role+name+selector.
            Best when a stable selector matters (caching for AX memory).
  som     : Set-of-Mark — annotated screenshot with numbered boxes overlaid
            on every interactive element. Returns {screenshot, marks: [...]}.
            Use when:
              - the page has canvas/shadow DOM/custom widgets without ARIA
              - AX inspect returned ambiguous results (12x same role+name)
              - previous click attempts failed silently
            Cost: one screenshot pass + numbered overlay rendering.

OUTPUT (indexed mode):
  {
    "mode": "indexed",
    "url": "...",
    "items": [
      {"i": 0, "type": "button", "text": "Login", "selector": "..."},
      {"i": 1, "type": "input",  "text": "Email", "placeholder": "you@x.com", ...},
      ...
    ],
    "step": 7        # use as since_step= for next call to get only diffs
  }

Every item \`selector\` matches exactly ONE element (checked in the page; made
unique with an :nth-of-type path when the readable one is ambiguous, e.g. four
"edit" links). After the LLM picks an index, dispatch with
pw_act(target=item['target_dsl']) — \`target_dsl\` is always "css=<selector>".

EXAMPLES:
  pw_observe(sid)                              # indexed, viewport, top 30
  pw_observe(sid, action="som")                # for canvas / ambiguous
  pw_observe(sid, since_step=12)               # only diffs since step 12`,
  hints: ["readOnly", "openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_observe — multi-mode page observation (indexed/ax/som).", {
      session_id: maybe(text()),
      mode: maybe(text(), "indexed | ax | som."),
      url: maybe(text()),
      items: maybe(list(map(forwarded())), "Indexed items (mode=indexed/som)."),
      count: maybe(integer()),
      screenshot_url: maybe(text(), "SoM annotated screenshot (mode=som)."),
    }),
  ),
});

export const pwA11yTool = publishedTool({
  ...BROWSER,
  name: "pw_a11y",
  arguments: pwA11yArgumentsSchema,
  description: `WCAG accessibility audit of the page (built-in checker, no external lib).

Detects the violations that break a UI for keyboard / screen-reader /
color-blind users:
  • image-alt      : <img> without an alt attribute
  • label          : form field without a label/aria-label
  • control-name   : button/link without an accessible name
  • color-contrast : text/background contrast < AA (4.5:1, or 3:1 for large text;
                    up to 500 text elements, solid backgrounds resolved through ancestors,
                    image/gradient backgrounds skipped and noted in contrast_note)
  • duplicate-id   : duplicated HTML id
  • html-lang      : <html> without a lang attribute
  • heading-order  : skipped heading level (h1→h3)
  • tabindex       : positive tabindex (breaks tab order)

scope= : CSS selector to narrow the audit (default body = whole page).
         Synonyms: selector= / target= (same knob as the other pw_* tools).
Returns {violations:[{rule,impact,selector,message,text}], total, by_impact,
passed}. Each \`selector\` matches exactly ONE element (duplicate-id: its first
occurrence, plus \`id\` and \`count\`). Run it after navigation/actions to validate UI quality.`,
  hints: ["readOnly", "openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_a11y — WCAG audit (dependency-free in-page checker).", {
      scope: maybe(text(), "CSS scope audited."),
      violations: maybe(
        list(map(forwarded())),
        "Each {rule, impact, selector, message, text} (capped at 100).",
      ),
      total: maybe(integer(), "Total violation count."),
      truncated: maybe(boolean(), "True when `violations` was capped (total > listed)."),
      by_impact: maybe(map(integer()), "Counts per impact (serious/moderate)."),
      by_rule: maybe(map(integer()), "Counts per rule — proves which checks fired, not just how many."),
      rules_run: maybe(list(text()), "Every rule the checker evaluated (a rule absent from by_rule passed)."),
      contrast_sampled: maybe(integer(), "Text nodes sampled by the contrast check."),
      contrast_capped: maybe(
        boolean(),
        "True when the contrast sample hit its cap (page larger than sampled).",
      ),
      passed: maybe(boolean(), "True if zero violations."),
    }),
  ),
});

export const pwVisualTool = publishedTool({
  ...BROWSER,
  name: "pw_visual",
  arguments: pwVisualArgumentsSchema,
  description: `Visual regression: compare the page (or one element) to a "golden" baseline.

First call (or update=true) → records the baseline (baseline_created=true) in
/work/baselines/.
Subsequent calls → pixel diff, returning: passed (diff_ratio<=threshold, or the default rule below),
diff_ratio, diff_pixels, diff_url (image: changed pixels in red).
WHERE it changed: diff_regions = up to 10 boxes
{x, y, w, h, pixels} (largest first; diff_regions_total, diff_regions_truncated)
and diff_bbox = one box around all of them, in screenshot pixels of the page
(or of the selector element).

name=       : baseline key (one per screen/state under watch).
selector=   : narrow to one element (otherwise full page). Synonym: target=.
              No element after 5 s -> element_not_found.
mask=       : CSS selectors of areas to ignore (a clock, an animation, an ad):
              painted over in both images before the diff (masked = boxes,
              mask_not_found = selectors that matched nothing).
threshold=  : tolerated ratio of differing pixels, e.g. 0.01 = 1%. Default (not set): passes only when
at most 0.1% of the pixels AND at most 200 pixels changed, so a small change on a small page fails.
update=true : replace the baseline with the current state (after a deliberate UI change).`,
  hints: ["openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_visual — visual regression vs a stored baseline.", {
      name: maybe(text(), "Baseline name/key."),
      baseline_created: maybe(boolean(), "True if this call just created the baseline (no compare)."),
      passed: maybe(
        boolean(),
        "True if diff_ratio <= threshold (default rule when threshold is not set: at most 0.1% and 200 pixels).",
      ),
      diff_ratio: maybe(number(), "Fraction of differing pixels (0..1)."),
      diff_pixels: maybe(integer(), "Number of differing pixels."),
      threshold: maybe(number(), "Allowed diff ratio."),
      diff_url: maybe(text(), "Image of the changed pixels."),
      size_mismatch: maybe(boolean(), "True if current and baseline dimensions differ beyond tolerance."),
      pixel_diff_failed: maybe(
        boolean(),
        "True if diff_ratio exceeded the threshold (independent of size_mismatch).",
      ),
      fail_reason: maybe(
        text(),
        "Why passed=false: 'pixel_diff', 'size_mismatch' or 'pixel_diff+size_mismatch' (null when passed).",
      ),
      dims: maybe(map(forwarded()), "{baseline:{w,h}, current:{w,h}}."),
    }),
  ),
});

export const pwMemoryTool = publishedTool({
  ...BROWSER,
  name: "pw_memory",
  arguments: pwMemoryArgumentsSchema,
  description: `Query the accumulated AX memory of successfully-used UI paths.

This is how you REUSE what previous runs already learned about a UI
instead of re-discovering it from scratch. Every op returns a COMPACT,
scoped payload — none of them ever dump the whole tree into context.

WHEN TO USE: before navigating a site you may have visited before.
Check action="sites"; if the site is known, ask for a "path" or "find"
what you need rather than blindly inspecting page after page.

OPERATIONS (action=, synonym: op=):
  sites : list known sites + stats (elements, paths, transitions;
          logins live in the user's vault, see <secrets>). No args.
          Start here.
  path  : shortest KNOWN click-path to reach a page. Learned from
          every pw_act click / Enter and pw_chain step that changed
          the page (a form submit, a link); direct goto/back/forward
          are not learned (they are not reproducible gestures).
          Required: site=, to_path=.
          Optional: from_path= (default: any OTHER known page — the
                    path always has at least one step),
                    max_depth= (default 6).
          Returns ordered steps {from, to, action_role, action_name,
          action_target, action_selector, verified_count} — feed
          action_target straight into pw_act(target=...).
  find  : search elements by name/role across a site.
          Required: site=, query=. Optional: limit= (default 20).
          Returns compact matches {path, role, name, selector,
          verified_count, stale}.
  page  : known interactive elements of ONE page (not the whole site).
          Required: site=, path=. Optional: limit= (default 50, here
          passed as limit=).
          Returns a flat, capped element list.

site= is the normalized site id from action="sites" (host[:port]).
path= / to_path= / from_path= are URL paths ("/", "/admin/users", …).

EXAMPLES:
  pw_memory(action="sites")
  pw_memory(action="path", site="app.local:8080", to_path="/admin/users")
  pw_memory(action="path", site="app.local:8080", to_path="/billing",
            from_path="/dashboard")
  pw_memory(action="find", site="app.local:8080", query="export")
  pw_memory(action="page", site="app.local:8080", path="/settings")`,
  hints: ["readOnly", "openWorld"],
  policy: POLICY,
  result: results(
    success("Result of pw_memory — query the AX memory store (sites/paths/find/credentials).", {
      op: maybe(text(), "The memory operation that was dispatched."),
      site: maybe(text()),
      sites: maybe(list(map(forwarded())), "Known sites + stats (op='sites')."),
      steps: maybe(list(map(forwarded())), "Ordered click-path steps (op='path')."),
      hits: maybe(list(map(forwarded())), "Matches (op='find')."),
      count: maybe(integer()),
    }),
  ),
});
