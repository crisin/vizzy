// The built-in Whisper, frontend side: what `src-tauri/src/whisper_local.rs`
// reports (the `whisper-local` event) and the buttons that drive it —
// download program and model, cancel, remove. The server itself is started
// and stopped by Rust, whenever live lyrics want it.
//
// In the browser preview a stand-in plays the same states, so the settings
// and the setup guide can be tried without the app.

import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

const inTauri = "__TAURI_INTERNALS__" in window;

export type WhisperModel = {
  id: string;
  label: string;
  does: string;
  size: number;
  installed: boolean;
};

/** Mirrors `whisper_local::Status`. */
export type WhisperLocalStatus = {
  state: "unsupported" | "missing" | "stopped" | "starting" | "running" | "failed";
  message: string | null;
  /** "Vulkan · NVIDIA GeForce RTX 5070" or "Prozessor" */
  backend: string | null;
  /** id of the model that is loaded or loading */
  model: string | null;
  download: { what: string; doneBytes: number; totalBytes: number } | null;
  downloadError: string | null;
  programInstalled: boolean;
  programSize: number;
  models: WhisperModel[];
};

const DEMO_MODELS: WhisperModel[] = [
  {
    id: "standard",
    label: "Standard",
    does: "large-v3-turbo — am genauesten, braucht etwa 2 GB Grafikspeicher",
    size: 1_624_555_275,
    installed: false,
  },
  {
    id: "sparsam",
    label: "Sparsam",
    does: "dasselbe Modell komprimiert — braucht etwa 1 GB Grafikspeicher, hört etwas ungenauer",
    size: 574_041_195,
    installed: false,
  },
];

const EMPTY: WhisperLocalStatus = {
  state: "missing",
  message: null,
  backend: null,
  model: null,
  download: null,
  downloadError: null,
  programInstalled: false,
  programSize: 48_133_632,
  models: inTauri ? [] : DEMO_MODELS,
};

/** "1,6 GB", "46 MB" */
export function sizeLabel(bytes: number): string {
  const mb = bytes / 1_000_000;
  return mb >= 1000 ? `${(mb / 1000).toFixed(1).replace(".", ",")} GB` : `${Math.round(mb)} MB`;
}

class WhisperLocalStore {
  private snap: WhisperLocalStatus = EMPTY;
  private listeners = new Set<() => void>();
  /** models on their way out: hidden at once, deleted when the undo ran out */
  private leaving = new Map<string, number>();
  private demoTimer: number | undefined;

  constructor() {
    if (!inTauri) return;
    void listen<WhisperLocalStatus>("whisper-local", (e) => this.set(e.payload));
    // closing vizzy inside the undo window: "entfernt" was said, so remove
    window.addEventListener("pagehide", () => {
      for (const [id, timer] of this.leaving) {
        window.clearTimeout(timer);
        void invoke("whisper_local_remove", { modelId: id }).catch(() => {});
      }
      this.leaving.clear();
    });
    void invoke<WhisperLocalStatus>("whisper_local_status")
      .then((s) => this.set(s))
      .catch(() => {});
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = () => this.snap;

  private set(s: WhisperLocalStatus) {
    this.snap = this.leaving.size
      ? { ...s, models: s.models.map((m) => (this.leaving.has(m.id) ? { ...m, installed: false } : m)) }
      : s;
    for (const fn of this.listeners) fn();
  }

  /** What "einrichten" still has to download for this model, in bytes. */
  missingBytes(modelId: string): number {
    const s = this.snap;
    const m = s.models.find((x) => x.id === modelId);
    return (s.programInstalled ? 0 : s.programSize) + (m && !m.installed ? m.size : 0);
  }

  /** Program and model are there. */
  ready(modelId: string): boolean {
    const s = this.snap;
    return s.programInstalled && !!s.models.find((x) => x.id === modelId)?.installed;
  }

  /** Downloads what is missing; progress arrives with the status. */
  setup(modelId: string) {
    // on its way out (the undo is still running): it stays instead
    const leaving = this.leaving.get(modelId);
    if (leaving !== undefined) {
      window.clearTimeout(leaving);
      this.leaving.delete(modelId);
      if (inTauri) {
        void invoke<WhisperLocalStatus>("whisper_local_status")
          .then((s) => this.set(s))
          .catch(() => {});
        return;
      }
    }
    if (!inTauri) {
      this.demoSetup(modelId);
      return;
    }
    void invoke("whisper_local_setup", { modelId }).catch((e) => this.set({ ...this.snap, downloadError: String(e) }));
  }

  cancel() {
    if (!inTauri) {
      window.clearInterval(this.demoTimer);
      this.set({ ...this.snap, download: null });
      return;
    }
    void invoke("whisper_local_cancel").catch(() => {});
  }

  retry() {
    if (inTauri) void invoke("whisper_local_retry").catch(() => {});
  }

  /** Removes a model — after `ms`, so "Rückgängig" has something to bring
   *  back. Returns the undo. */
  removeLater(modelId: string, ms = 8500): () => void {
    const run = () => {
      this.leaving.delete(modelId);
      if (inTauri) {
        void invoke("whisper_local_remove", { modelId })
          .then(() => invoke<WhisperLocalStatus>("whisper_local_status"))
          .then((s) => this.set(s))
          .catch((e) => this.set({ ...this.snap, downloadError: String(e) }));
      }
    };
    window.clearTimeout(this.leaving.get(modelId));
    this.leaving.set(modelId, window.setTimeout(run, ms));
    this.set(this.snap);
    return () => {
      window.clearTimeout(this.leaving.get(modelId));
      this.leaving.delete(modelId);
      if (inTauri) {
        void invoke<WhisperLocalStatus>("whisper_local_status")
          .then((s) => this.set(s))
          .catch(() => {});
      } else {
        this.set({ ...this.snap, models: this.snap.models.map((m) => (m.id === modelId ? { ...m, installed: true } : m)) });
      }
    };
  }

  // browser preview: a download that takes a few seconds, then "running"
  private demoSetup(modelId: string) {
    const total = this.missingBytes(modelId);
    let done = 0;
    window.clearInterval(this.demoTimer);
    this.demoTimer = window.setInterval(() => {
      done += total / 25;
      if (done < total) {
        this.set({ ...this.snap, download: { what: "Standard", doneBytes: done, totalBytes: total } });
        return;
      }
      window.clearInterval(this.demoTimer);
      this.set({
        ...this.snap,
        download: null,
        programInstalled: true,
        state: "running",
        backend: "Vulkan · Demo-Grafikkarte",
        model: modelId,
        models: this.snap.models.map((m) => (m.id === modelId ? { ...m, installed: true } : m)),
      });
    }, 200);
  }
}

export const whisperLocal = new WhisperLocalStore();

export function useWhisperLocal(): WhisperLocalStatus {
  return useSyncExternalStore(whisperLocal.subscribe, whisperLocal.getSnapshot);
}
