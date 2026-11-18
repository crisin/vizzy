// Content Security Policy: what it stopped, in the log.
//
// The policy itself is in src-tauri/tauri.conf.json (`app.security.csp`);
// Tauri puts it into the page of a built app. With the dev server
// (`npm run app`) there is none — the page comes from Vite, with inline
// scripts for hot reload that the policy would refuse.
//
// A refused load fails quietly: a picture stays empty, a request never
// leaves. This makes it a line in the log (and in the debug HUD's error
// list), so "why is this blank" has an answer.

import { invoke } from "@tauri-apps/api/core";

const inTauri = "__TAURI_INTERNALS__" in window;
/** each kind of refusal once per session — a blocked font would say it per frame */
const seen = new Set<string>();

export function installCspReport() {
  document.addEventListener("securitypolicyviolation", (e) => {
    // no query strings in the log: they may carry something private
    const what = (e.blockedURI || "inline").split("?")[0].slice(0, 120);
    const key = `${e.effectiveDirective}|${what}`;
    if (seen.has(key) || seen.size > 50) return;
    seen.add(key);
    const msg = `[csp] blocked ${e.effectiveDirective}: ${what}`;
    console.warn(msg);
    if (inTauri) invoke("frontend_log", { msg }).catch(() => {});
  });
}
