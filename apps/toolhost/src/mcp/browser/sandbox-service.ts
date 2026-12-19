// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/sandbox-service.ts — browser in an account's sandbox: service started at the first pw_* tool (sandbox token, authority certificate), the account's secret relay on the host, bindings of the secrets in use; an unavailable sandbox is told to the model with the fix. */
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  chmodSync,
  openSync,
  readFileSync,
} from "node:fs";

import {
  BROWSER_CA_CERT,
  BROWSER_RELAY_SOCKET,
  BROWSER_SOCKET,
  ErreurLancement,
  BROWSER_MOUNTS,
  browserMounts,
} from "@elpis/sandbox";
import type { EtatBac, UserSandbox } from "@elpis/sandbox";
import { ecrireSecret, isErrno, journalDe, warnThrottled } from "@elpis/common";
import { configFile } from "@elpis/config";
import {
  autoriteARenouveler,
  chargerAutorite,
  cheminsNavigateurBac,
  dossierJetonsNavigateur,
  jetonDuBac,
  jugeRelaisBac,
  RelaisNavigateur,
  requeteService,
  serviceNavigateur,
} from "@elpis/browser";
import type { Autorite, JugeRelais, LiaisonRelais, ServiceNavigateur } from "@elpis/browser";

import type { AgentClient } from "../../files";
import { bacDuCompteOutil } from "../espace";
import { takeOverFormerData } from "./saved-states";
import { redactedCause } from "../../redacted-cause";
import { bestEffortQuiet } from "../../best-effort";

const log = (): ReturnType<typeof journalDe> => journalDe("browser");

/** Start timings; tests tune them. */
export const browserTimings = {
  /** Wait for the service after its launch (ms). */
  startMs: 45_000,
  /** Probe interval during that wait (ms). */
  probeMs: 50,
  /** Account activity pushed to the sandbox at most once per period (ms). */
  activityMs: 60_000,
  /** Relay of an account without call is released after its service stops for inactivity, plus this margin (ms). */
  idleMarginMs: 60_000,
  /** Period of the sweep of idle relays (ms). */
  sweepMs: 60_000,
};

/** Test overrides: judge of the relay destinations, authority (else the instance's), an account's already reachable service (no sandbox nor relay started). */
export const browserOverrides: {
  judge: ((username: string) => JugeRelais) | null;
  authority: Autorite | null;
  upstreamCa: readonly string[] | null;
  service: ((username: string) => ServiceNavigateur) | null;
} = { judge: null, authority: null, upstreamCa: null, service: null };

interface AccountState {
  relay: RelaisNavigateur | null;
  /** Sandbox of the account at its last call: its current network profile judges the relay destinations. */
  sandbox: UserSandbox | null;
  starting: Promise<void> | null;
  activity: number;
  /** Known start instant of the service (uptime): another one signals a restart, the bindings are forgotten. */
  startedAt: number;
  /** Last pw_* tool of the account (ms). */
  lastCall: number;
}

const states = new Map<string, AccountState>();
let authority: Autorite | null = null;

/** What the tool returns when the browser cannot serve: never the mechanism; the cause goes to the host log, where the administrator reads it. */
const UNAVAILABLE = "The browser is not available on this Elpis server.";
const FIX_ADMIN = "Tell the user to ask their administrator.";
const FIX_RETRY = "Retry once; if it fails again, tell the user to ask their administrator.";

/** Browser failure of the sandbox, returned to the model by the tool with its fix. */
export class BrowserUnavailable extends Error {
  override readonly name = "BrowserUnavailable";
  readonly fix: string;

  constructor(message: string, fix = FIX_RETRY) {
    super(message);
    this.fix = fix;
  }
}

/** Message of a failed browser start; the failure detail goes to the host log. */
export function startFailure(username: string, failure: unknown): string {
  log().warn(
    `[browser] ${username}: not started: ${failure instanceof Error ? failure.message : String(failure)}`,
  );
  return "The browser of your sandbox could not be started.";
}

/** Browser unavailable for a cause the administrator fixes: logged, never returned to the tool. */
function unavailable(username: string, cause: string): BrowserUnavailable {
  log().warn(`[browser] ${username}: unavailable: ${cause} (./elpis doctor)`);
  return new BrowserUnavailable(UNAVAILABLE, FIX_ADMIN);
}

/** Sandbox that does not start: Docker absent or stopped, image absent (probed), else the failure detail. */
export async function sandboxUnavailable(sb: UserSandbox, failure: unknown): Promise<BrowserUnavailable> {
  const code = (args: string[]): Promise<number> =>
    sb.cli.call(args, { timeoutS: 10 }).then(
      ([rc]) => rc,
      () => -1,
    );
  if (
    failure instanceof ErreurLancement ||
    (await code(["version", "--format", "{{.Server.Version}}"])) !== 0
  )
    return unavailable(sb.username, "Docker is absent or stopped");
  if ((await code(["image", "inspect", sb.cfg.image])) !== 0)
    return unavailable(
      sb.username,
      `image ${sb.cfg.image} missing (./install.sh --sandbox build, or deploy/docker/sandbox/load_image.sh)`,
    );
  return new BrowserUnavailable(startFailure(sb.username, failure ?? "sandbox stopped"));
}

function stateOf(username: string): AccountState {
  let e = states.get(username);
  if (e === undefined) {
    e = { relay: null, sandbox: null, starting: null, activity: 0, startedAt: 0, lastCall: Date.now() };
    states.set(username, e);
  }
  return e;
}

/** Authority of the instance (loaded or created once per process, renewed when its term nears). */
export function instanceAuthority(): Autorite {
  if (authority !== null && browserOverrides.authority === null && autoriteARenouveler(authority))
    authority = null;
  authority ??= browserOverrides.authority ?? chargerAutorite();
  return authority;
}

/** Account's service and relay token for this process: `launched` once written in a service launch. */
interface AccountTokens {
  service: ServiceNavigateur;
  relay: string;
  launched: boolean;
}

const tokens = new Map<string, AccountTokens>();

/** Token file (0600) written in the host's private runtime folder (0700). */
function writeToken(file: string, token: string): void {
  const folder = dossierJetonsNavigateur();
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (!lstatSync(folder).isDirectory()) throw new Error("runtime token directory is not a directory");
  chmodSync(folder, 0o700);
  ecrireSecret(file, Buffer.from(`${token}\n`), 0o600);
}

/** Fresh tokens of the account, written in the host's runtime folder. */
function freshTokens(username: string): AccountTokens {
  const c = cheminsNavigateurBac(username);
  const token = randomBytes(32).toString("hex");
  const relay = randomBytes(32).toString("hex");
  writeToken(c.jeton, token);
  writeToken(c.jetonRelais, relay);
  const j: AccountTokens = { service: { socket: c.socket, jeton: token }, relay, launched: false };
  tokens.set(username, j);
  return j;
}

/** Account tokens read back from the runtime folder (tool host restarted) if the running service accepts them, else `null`; the relay is then reopened with its own. */
async function serviceTokens(username: string): Promise<AccountTokens | null> {
  const [relay] = jetonDuBac(cheminsNavigateurBac(username).jetonRelais);
  const j: AccountTokens = { service: serviceNavigateur(username), relay, launched: true };
  if (j.service.jeton === "" || relay === "" || !(await health(j.service)).ok) return null;
  tokens.set(username, j);
  return j;
}

/** Writes the authority certificate in the sandbox's agent folder (where the sandbox writes) if missing or different, never following a link: read with O_NOFOLLOW|O_NONBLOCK (regular file only), replaced as 0644 (read by the sandbox accounts); true when it changed (rotation). */
export function writeCertificate(file: string, pem: string): boolean {
  let present = false;
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const st = fstatSync(fd);
      present = st.isFile();
      if (present && st.size === Buffer.byteLength(pem) && readFileSync(fd, "utf8") === pem) return false;
    } finally {
      closeSync(fd);
    }
  } catch (e) {
    // absent or a symlink is the normal case; anything else is traced, then the file is replaced anyway
    if (!isErrno(e, "ENOENT") && !isErrno(e, "ELOOP"))
      warnThrottled("browser: reading the installed certificate", redactedCause(e));
  }
  ecrireSecret(file, Buffer.from(pem), 0o644);
  return present;
}

/** Idle seconds before the sandbox service stops (`browser.sandbox_idle_minutes`, 15 by default). */
function idleSeconds(): number {
  return Math.max(1, Math.round(configFile().browser.sandbox_idle_minutes * 60));
}

/** Lifetime of a relay binding without call from the account: that of the sandbox service (it stops at the same term), extended at each pw_* tool. */
export function bindingLifetimeMs(): number {
  return idleSeconds() * 1000;
}

/** The account's relay, listening: reopened if the sandbox removed its socket, recreated when the authority is renewed (its certificates come from the old one; the service, restarted by the certificate rotation, reattaches). */
async function accountRelay(e: AccountState, username: string, token: string): Promise<RelaisNavigateur> {
  const c = cheminsNavigateurBac(username);
  if (e.relay !== null && e.relay.empreinteAutorite !== instanceAuthority().empreinte) {
    await e.relay.fermer();
    e.relay = null;
  }
  if (e.relay === null) {
    const profile = (): ReturnType<Parameters<typeof jugeRelaisBac>[0]> =>
      e.sandbox?.networkProfile ?? { id: "isolated", mode: "none", ips: [], domains: [], ports: [] };
    e.relay = new RelaisNavigateur({
      socket: c.relais,
      jeton: token,
      juger: browserOverrides.judge?.(username) ?? jugeRelaisBac(profile),
      autorite: instanceAuthority(),
      journal: (m) => log().warn(`[relay ${username}] ${m}`),
      ...(browserOverrides.upstreamCa ? { caAmont: browserOverrides.upstreamCa } : {}),
    });
    await e.relay.ouvrir();
  } else if (!e.relay.ecoute()) await e.relay.rouvrir();
  return e.relay;
}

async function health(s: ServiceNavigateur): Promise<{ ok: boolean; refused: boolean; uptime: number }> {
  const down = (e: unknown): boolean =>
    isErrno(e, "ENOENT") || isErrno(e, "ECONNREFUSED") || isErrno(e, "ECONNRESET");
  const probed = await bestEffortQuiet(
    "browser: health probe",
    async () => {
      const r = await requeteService(s, "/health", { delaiMs: 3_000 });
      if (r.statut === 401 || r.statut === 503) return { ok: false, refused: true, uptime: 0 };
      const d = JSON.parse(r.corps.toString("utf8")) as { ok?: unknown; uptime_sec?: unknown };
      return { ok: r.statut === 200 && d.ok === true, refused: false, uptime: Number(d.uptime_sec) || 0 };
    },
    down,
  );
  return probed ?? { ok: false, refused: false, uptime: 0 };
}

/** Runs the account's sandbox service: container, relay, certificate, tokens (fresh at each service launch), then the service launched and awaited if it does not answer. */
async function ensureService(username: string, e: AccountState): Promise<void> {
  if (browserMounts() === null) throw unavailable(username, "browser service not installed or not built");
  const sb = await bacDuCompteOutil(username);
  e.sandbox = sb;
  let st: EtatBac;
  try {
    st = await sb.ensureRunning();
  } catch (x) {
    throw await sandboxUnavailable(sb, x);
  }
  if (!st.running) throw await sandboxUnavailable(sb, null);
  const c = cheminsNavigateurBac(username);
  let j = tokens.get(username) ?? (await serviceTokens(username)) ?? freshTokens(username);
  await accountRelay(e, username, j.relay);
  const rotation = writeCertificate(c.ca, instanceAuthority().certPem);
  const before = await health(j.service);
  if (before.ok && !rotation) {
    noteStart(e, before.uptime);
    return;
  }
  if (before.refused || before.ok) {
    await bestEffortQuiet("browser: stopping the browser service", () => sb.stopBrowser());
    for (let i = 0; i < 50; i++) {
      const r = await health(j.service);
      if (!r.ok && !r.refused) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
  }
  if (j.launched) {
    j = freshTokens(username);
    await e.relay?.fermer();
    e.relay = null;
    await accountRelay(e, username, j.relay);
  }
  j.launched = true;
  const t0 = performance.now();
  await bestEffortQuiet("browser: taking over the data kept in /work", () =>
    takeOverFormerData(sb.agent as AgentClient, username),
  );
  const uid = await sb.startBrowser(
    {
      FIREFOX_SERVICE_SOCKET: BROWSER_SOCKET,
      BROWSER_RELAY_SOCKET,
      PLAYWRIGHT_BROWSERS_PATH: BROWSER_MOUNTS.playwright,
      BROWSER_IDLE_EXIT_S: String(idleSeconds()),
      NODE_EXTRA_CA_CERTS: BROWSER_CA_CERT,
    },
    [j.service.jeton, j.relay],
  );
  // Second line of the file: for this host once restarted, and for the readers that start nothing.
  writeToken(c.jeton, `${j.service.jeton}\n${uid}`);
  j.service = { ...j.service, uid };
  for (const end = Date.now() + browserTimings.startMs; Date.now() < end;) {
    await new Promise((ok) => setTimeout(ok, browserTimings.probeMs));
    const s = await health(j.service);
    if (s.ok) {
      log().info(
        `[browser] ${username}: service started in its sandbox (${Math.round(performance.now() - t0)} ms)`,
      );
      noteStart(e, s.uptime);
      return;
    }
  }
  throw new BrowserUnavailable(
    startFailure(username, `service not running in the sandbox (./elpis logs browser ${username})`),
  );
}

/** Forgets the bound secrets when the service restarted (uptime unknown or went back): earlier sessions are gone. */
function noteStart(e: AccountState, uptimeS: number): void {
  const startedAt = Date.now() - uptimeS * 1000;
  if (e.startedAt !== 0 && Math.abs(startedAt - e.startedAt) > 5_000) e.relay?.oublierTout();
  e.startedAt = startedAt;
}

/** The account's browser service in its sandbox, without starting it (captures); the tests' one when injected. */
export function readService(username: string): ServiceNavigateur {
  return browserOverrides.service?.(username) ?? serviceNavigateur(username);
}

/** The account's browser service for a pw_* tool: sandbox, service and relay ensured, activity counted at the sandbox; `BrowserUnavailable` when the sandbox cannot serve. */
export async function accountService(username: string): Promise<ServiceNavigateur> {
  const injected = browserOverrides.service?.(username);
  if (injected !== undefined) return injected;
  const e = stateOf(username);
  e.lastCall = Date.now();
  scheduleSweep();
  e.starting ??= ensureService(username, e).finally(() => {
    e.starting = null;
  });
  await e.starting;
  e.relay?.prolonger(bindingLifetimeMs());
  if (Date.now() - e.activity > browserTimings.activityMs) {
    e.activity = Date.now();
    void bacDuCompteOutil(username)
      .then((sb) => sb.marquerActivite())
      .catch((e: unknown) => warnThrottled("browser: marking sandbox activity", redactedCause(e)));
  }
  return tokens.get(username)?.service ?? serviceNavigateur(username);
}

/** Binds a secret in use to the account's relay (its origins are decrypted there); false without relay. */
export function bindToRelay(username: string, l: LiaisonRelais): boolean {
  const r = states.get(username)?.relay ?? null;
  if (r === null) return false;
  r.lier(l);
  return true;
}

/** The account's relay (arming a login, summary), `null` without relay. */
export function relayOf(username: string): RelaisNavigateur | null {
  return states.get(username)?.relay ?? null;
}

/** Forgets bindings of an account's relay. */
export function forgetAtRelay(username: string, ids: readonly string[]): void {
  const r = states.get(username)?.relay ?? null;
  for (const id of ids) r?.oublier(id);
}

let sweepTimer: NodeJS.Timeout | null = null;

/** Starts the periodic sweep of idle relays while an account has a state. */
function scheduleSweep(): void {
  sweepTimer ??= setInterval(() => void sweepIdleRelays(), browserTimings.sweepMs);
  sweepTimer.unref();
}

/** Releases the relays of accounts without pw_* tool since their service stopped for inactivity (plus a margin): bindings forgotten, socket closed; returns the released accounts. */
export async function sweepIdleRelays(now = Date.now()): Promise<string[]> {
  const released: string[] = [];
  for (const [u, e] of [...states]) {
    if (e.starting !== null) continue;
    if (now - e.lastCall <= bindingLifetimeMs() + browserTimings.idleMarginMs) continue;
    states.delete(u);
    released.push(u);
    await bestEffortQuiet("browser: closing the secret relay", async () => {
      await e.relay?.fermer();
    });
    log().info(`[browser] ${u}: idle, secret relay released`);
  }
  if (states.size === 0 && sweepTimer !== null) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
  return released;
}

/** Tests: sets an account's relay as after a start, last call at `lastCall`. */
export function setRelayForTests(username: string, relay: RelaisNavigateur, lastCall: number): void {
  const e = stateOf(username);
  e.relay = relay;
  e.lastCall = lastCall;
}

/** Tests and shutdown: relays closed, states forgotten. */
export async function closeBrowserRelays(): Promise<void> {
  const all = [...states.values()];
  states.clear();
  tokens.clear();
  authority = null;
  if (sweepTimer !== null) clearInterval(sweepTimer);
  sweepTimer = null;
  await Promise.all(all.map((e) => e.relay?.fermer() ?? Promise.resolve()));
}
