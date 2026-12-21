// SPDX-License-Identifier: MIT
/** services/browser/src/nav_util.ts — outcome of a navigation (page.goto): success, partial success (nav_warning) when the tab changed page although goto threw, else a 502 that tells what the tab shows. */

/** Body of the reply to a navigation; the caller adds `http_status` and `auth_hint`. */
interface CorpsNavigation {
  status: "success" | "nav_error";
  url?: string | null;
  nav_warning?: string;
  code?: string;
  error?: string;
  fix?: string;
  http_status?: number;
  auth_hint?: string;
}

/** Outcome of a navigation: HTTP status of the service's reply and its body. */
interface IssueNavigation {
  httpStatus: 200 | 502;
  body: CorpsNavigation;
}

/** TLS details of a response (Playwright's `Response.securityDetails()`). */
interface DetailsTls {
  issuer?: string | null;
  subjectName?: string | null;
  validFrom?: number | null;
  validTo?: number | null;
  protocol?: string | null;
}

/** Warning about the certificate of an HTTPS page loaded all the same. */
export interface AvertissementTls {
  problems: string[];
  message: string;
  issuer: string | null;
  subject: string | null;
  valid_from: string | null;
  valid_to: string | null;
  protocol: string | null;
}

// Playwright error brought back to its cause: ANSI sequences, "page.goto: " prefix and call log removed.
export function cleanNavError(message: unknown): string {
  // eslint-disable-next-line no-control-regex
  const texte = String(message ?? "").replace(/\u001b\[[0-9;]*[A-Za-z]/g, "");
  return (texte.split(/\r?\n/)[0] ?? "").replace(/^(page|frame)\.goto:\s*/i, "").trim();
}

/** Error page of Chromium committed after a failed navigation. */
export function estPageErreur(url: unknown): boolean {
  return /^chrome-error:/i.test(String(url ?? ""));
}

// A refused goto leaves the tab on the former page or on Chromium's error page: neither is a success. `restored`: the tab went back after the error page (`landedUrl`).
export function classifyNavOutcome(
  targetUrl: string,
  previousUrl: string | null | undefined,
  landedUrl: string | null | undefined,
  navError: unknown,
  { restored = false }: { restored?: boolean } = {},
): IssueNavigation {
  if (!navError) {
    return { httpStatus: 200, body: { status: "success", url: landedUrl } };
  }
  const cause = cleanNavError(navError);
  // goto threw: did the tab land on a NEW real page all the same?
  const moved =
    !!landedUrl &&
    landedUrl !== "about:blank" &&
    landedUrl !== "" &&
    landedUrl !== previousUrl &&
    !estPageErreur(landedUrl) &&
    !restored;
  if (moved) {
    // Partial success: the navigation ended despite the error of its load state.
    return { httpStatus: 200, body: { status: "success", url: landedUrl, nav_warning: cause } };
  }
  // Real failure: a stable code and what the tab shows.
  const retry = "check the address (or the network), then retry pw_act(action='goto', url=...)";
  const avant = previousUrl && previousUrl !== "about:blank" ? previousUrl : "";
  let fix;
  if (restored)
    fix = `The tab went back to the page it showed before (${landedUrl || previousUrl}), reloaded: unsaved input on it may be lost. C${retry.slice(1)}.`;
  else if (estPageErreur(landedUrl))
    fix =
      `The tab now shows the browser error page (${landedUrl})` +
      (avant
        ? `, no longer ${avant}: go back to it with pw_act(action='back'), or ${retry}.`
        : `: ${retry}.`);
  else if (landedUrl && landedUrl === previousUrl)
    fix = `The tab still shows the page it showed before (${previousUrl}): ${retry}, or keep working on that page.`;
  else fix = `The tab now shows ${landedUrl || "no page"}: ${retry}.`;
  return {
    httpStatus: 502,
    body: {
      status: "nav_error",
      code: "navigation_failed",
      url: landedUrl || null,
      error: `Navigation to ${targetUrl} failed: ${cause}`,
      fix,
    },
  };
}

// Final address of a navigation when it differs from the requested one (redirect), else null.
export function finalUrl(targetUrl: unknown, landedUrl: string | null | undefined): string | null {
  if (!landedUrl) return null;
  let demandee = String(targetUrl ?? "");
  try {
    demandee = new URL(demandee).href;
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    /* adresse brute */
  }
  return landedUrl === demandee ? null : landedUrl;
}

// Warning about the certificate of an HTTPS page loaded all the same (expired, not yet valid, self-signed), else null.
export function tlsWarning(
  details: DetailsTls | null | undefined,
  nowS: number = Date.now() / 1000,
): AvertissementTls | null {
  if (!details || typeof details !== "object") return null;
  const { issuer = null, subjectName = null, validFrom = null, validTo = null, protocol = null } = details;
  const date = (s: unknown): string | null =>
    typeof s === "number" && Number.isFinite(s) ? new Date(s * 1000).toISOString() : null;
  const problemes: [string, string][] = [];
  if (typeof validTo === "number" && validTo > 0 && validTo < nowS)
    problemes.push(["expired", `certificate expired on ${date(validTo)}`]);
  if (typeof validFrom === "number" && validFrom > nowS)
    problemes.push(["not_yet_valid", `certificate not valid before ${date(validFrom)}`]);
  if (issuer && subjectName && issuer === subjectName)
    problemes.push(["self_signed", `self-signed certificate (issuer ${issuer})`]);
  if (!problemes.length) return null;
  return {
    problems: problemes.map(([p]) => p),
    message: `${problemes.map(([, m]) => m).join("; ")} - the page was loaded anyway (certificate errors are not blocking).`,
    issuer,
    subject: subjectName,
    valid_from: date(validFrom),
    valid_to: date(validTo),
    protocol,
  };
}

// HTTP authentication hint (401/407) for the model: no tool takes credentials, an http-auth secret attached to the conversation applies when a session opens on its origin. null without a challenge.
export function authHint(httpStatus: number | null): string | null {
  if (httpStatus === 401) {
    return (
      "This page requires HTTP authentication (401). Credentials are never passed to a tool: " +
      "if a http-auth secret attached to this conversation covers this origin, open the page with " +
      "pw_session(action='start', url=...) (secret='<name>' if several apply); otherwise ask the user " +
      "to attach one with /secret attach <name>. Never ask for a password in the chat."
    );
  }
  if (httpStatus === 407) {
    return "The proxy requires authentication (407): the browser service cannot authenticate to it; tell the user.";
  }
  return null;
}
