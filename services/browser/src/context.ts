// SPDX-License-Identifier: MIT
/** services/browser/src/context.ts — state of the service given to each family of routes (sessions, locator refs, start locks, shared Chromium, relay proxy) and shapes of a session. */
import type { Browser, BrowserContext, Page } from "playwright";

import type { Motif } from "./motif.ts";
import type { RecordedTarget, RecordedEvent } from "./recorder_util.ts";
import type { NetworkEntry, SelectEvent, TargetParams } from "./result_util.ts";
import type { Verrou } from "./session_lock.ts";
import type { ClosedTab } from "./tab_util.ts";

/** Console line of a page (errors and warnings), with the document (no fragment) that emitted it. */
export interface ConsoleLine {
  line: string;
  doc: string;
}

/** Network journal of a session; `forms`: forms of a secret being typed, purged from what the page returns. */
export type NetworkLog = NetworkEntry[] & { forms?: string[] | null };

/** Download started by a page of the session; `done` settles once the file is saved (or failed). */
interface PendingDownload {
  start: number;
  nom: string;
  done: Promise<{ file: string; path?: string; size?: number; error?: string }>;
}

/** Native dialog seen by the session. */
interface SeenDialog {
  type: string;
  message: string;
  action: string;
  input_text: string;
  seq: number;
  policy: "armed" | "default";
}

/** Policy armed by pw_dialog for the next dialogs. */
interface DialogPolicy {
  action: string;
  input_text?: string;
  sticky?: boolean;
  remaining: number;
}

/** Dialogs of a session: armed policy, last ones seen; `forms` as in NetworkLog. */
export interface DialogState {
  pending: DialogPolicy | null;
  last: SeenDialog | null;
  count: number;
  history: SeenDialog[];
  forms?: string[] | null;
}

/** Response simulated for the requests of a session (pw_mock). */
export interface Simulation {
  id: string;
  url_pattern: string;
  status: number;
  content_type?: string;
  body?: string;
  delay_ms?: number;
  times: number;
  _re?: Motif | null;
  _used?: number;
  _exhausted?: boolean;
  /** `url_pattern` is a regular expression (`_re`), not a substring. */
  is_regex: boolean;
}

/** Gesture noted by the recorder: target, value or chosen option, key, selection, path of the frames, evaluated script. */
export interface RecordedGesture extends RecordedEvent, SelectEvent {
  key?: string;
  kind?: string;
  option?: string;
  option_locator?: RecordedTarget;
  frames?: string[];
  script?: string;
}

/** Recorder of a session (pw_recorder). */
interface Recorder {
  recording: boolean;
  start_ts: number;
  events: (RecordedGesture & { ts: number })[];
  variables: Map<string, string>;
  /** Page open when recording started: replayed first unless the first gesture is a goto. */
  departure?: string;
}

/** Browser session of an owner: its context, active tab and journals. */
export interface Session {
  /** Id made by this service: the only one a file name is built from. */
  id: string;
  context: BrowserContext;
  page: Page;
  owner: string;
  group: string;
  isolated: boolean;
  consoleLogs: ConsoleLine[];
  networkLog: NetworkLog;
  downloads: PendingDownload[];
  tabs: Page[];
  createdAt: number;
  lastActivity: number;
  traceActive: boolean;
  _lock: Verrou;
  dialogState: DialogState;
  /** TLS policy of the vault secret the session was opened for (never reused afterwards). */
  tls: string | null;
  _frozenPings?: number;
  screenshotCounter: number;
  openedTabs?: Page[];
  closedTabs?: ClosedTab[];
  _connexionEnCours?: boolean;
  /** A login with a secret of the vault took place in this session (for its lifetime). */
  _hasLoggedIn?: boolean;
  /** The session was started with a HAR or a trace. */
  _recorded?: boolean;
  _mocksSuspended?: boolean;
  _mocks?: Simulation[];
  _mockHandlerRegistered?: boolean;
  _recorder?: Recorder;
  /** Elements already returned by inspect, per step (since_step). */
  _inspectSnapshots?: Record<number, Set<string>>;
}

/** Locator handed out by pw_find, replayed by pw_act through its `ref` (5 min). */
export interface RefLocator {
  sid: string;
  params: TargetParams;
  frame: { name?: string; url?: string } | null;
  expires_at: number;
}

/** State of the service, passed explicitly to helpers and route families. */
export interface ServiceContext {
  readonly sessions: Map<string, Session>;
  readonly locatorRefs: Map<string, RefLocator>;
  readonly ownerStartLocks: Map<string, Verrou>;
  /** Proxy of every browser context: the local filtering relay. */
  readonly proxy: { server: string; bypass: string };
  /** Chromium shared by the sessions, and its launch in progress. */
  browser: Browser | null;
  launch: Promise<Browser> | null;
  /** False while the account is asked about no connection: nobody then needs to know who asks for one. */
  asks: boolean;
}

/** Fresh context of a service whose relay listens on `port`. */
export function createContext(port: number): ServiceContext {
  return {
    sessions: new Map(),
    locatorRefs: new Map(),
    ownerStartLocks: new Map(),
    proxy: { server: `http://127.0.0.1:${port}`, bypass: "<-loopback>" },
    browser: null,
    launch: null,
    asks: true,
  };
}

declare module "express" {
  interface Request {
    /** Session of the call (getSession). */
    session?: Session;
    sessionId?: string;
    /** Arrival time of the call. */
    receivedAt?: number;
    /** Step of the call, once reserved (callStep). */
    pas?: number;
  }
}

declare module "playwright-core" {
  interface Page {
    /** Console and network logs attached. */
    __pwLoggersAttached?: boolean;
    /** Popups and closings followed. */
    __elpisTabsTracked?: boolean;
    /** Closed by the service itself: not announced as closed by the page. */
    __elpisClosedByService?: boolean;
  }
}
