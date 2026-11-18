import { undoOffers } from "./ui/undo";
import { useEffect, useReducer, useState } from "react";
import { GROUP_LABELS, PARAM_SCHEMAS } from "./params";
import { routing, SOURCE_LABELS, type ListenerSource } from "./listeners";
import { useDialogFocus } from "./useDialogFocus";

const TARGETS: { value: string; label: string }[] = Object.entries(
  PARAM_SCHEMAS,
).flatMap(([group, defs]) =>
  defs.map((d) => ({
    value: `${group}.${d.key}`,
    label: `${GROUP_LABELS[group] ?? group}: ${d.label}`,
  })),
);

export function RoutingModal({
  onClose,
  embedded = false,
}: {
  onClose: () => void;
  embedded?: boolean;
}) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  // an undo puts things back from outside this panel
  useEffect(() => routing.onChange(bump), []);
  const [meters, setMeters] = useState<Map<number, number>>(new Map());
  const dialogRef = useDialogFocus<HTMLDivElement>();

  useEffect(() => {
    const t = window.setInterval(() => {
      setMeters(new Map(routing.values));
    }, 100);
    return () => window.clearInterval(t);
  }, []);

  const body = (
    <>
        <div className="modal-head">
          <h2 id="routing-title">Frequenz-Listener & Routing</h2>
          {!embedded && (
            <button
              type="button"
              className="mode-btn"
              onClick={onClose}
              title="Schließen (Esc)"
              aria-label="Routing schließen"
            >
              Schließen
            </button>
          )}
        </div>

        <div className="editor-group-head">
          <span>Listener</span>
          <button
            type="button"
            className="mode-btn editor-reset"
            onClick={() => {
              routing.addListener();
              bump();
            }}
          >
            + Listener
          </button>
        </div>
        {routing.listeners.map((l) => (
          <div key={l.id} className="routing-row">
            <input
              className="routing-name"
              value={l.name}
              aria-label={`Name des Listeners ${l.name}`}
              onChange={(e) => {
                l.name = e.target.value;
                routing.save();
                bump();
              }}
            />
            <select
              className="routing-src"
              value={l.source ?? "bands"}
              aria-label={`${l.name}: Quelle`}
              onChange={(e) => {
                l.source = e.target.value as ListenerSource;
                routing.save();
                bump();
              }}
            >
              {(Object.keys(SOURCE_LABELS) as ListenerSource[]).map((k) => (
                <option key={k} value={k}>
                  {SOURCE_LABELS[k]}
                </option>
              ))}
            </select>
            {(l.source ?? "bands") === "bands" ? (
              <>
            <label>
              von
              <input
                type="number"
                className="routing-hz"
                min={20}
                max={20000}
                value={l.from}
                aria-label={`${l.name}: untere Frequenz in Hertz`}
                onChange={(e) => {
                  l.from = Number(e.target.value) || 20;
                  routing.save();
                  bump();
                }}
              />
            </label>
            <label>
              bis
              <input
                type="number"
                className="routing-hz"
                min={20}
                max={20000}
                value={l.to}
                aria-label={`${l.name}: obere Frequenz in Hertz`}
                onChange={(e) => {
                  l.to = Number(e.target.value) || 20;
                  routing.save();
                  bump();
                }}
              />
              Hz
            </label>
              </>
            ) : (
              <span className="routing-note">
                {l.source === "pitch" ? "80 Hz – 1 kHz → 0–1, hält den letzten Ton" : "aus der Gesangserkennung"}
              </span>
            )}
            <label>
              Gain
              <input
                type="range"
                min={0.2}
                max={4}
                step={0.1}
                value={l.gain}
                aria-label={`${l.name}: Verstärkung`}
                onChange={(e) => {
                  l.gain = Number(e.target.value);
                  routing.save();
                  bump();
                }}
              />
            </label>
            <div
              className="routing-meter"
              title="Live-Pegel"
              role="progressbar"
              aria-label={`${l.name}: Live-Pegel`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(
                Math.min(1, Math.max(0, meters.get(l.id) ?? 0)) * 100,
              )}
            >
              <div
                className="routing-meter-fill"
                style={{
                  width: `${Math.min(100, (meters.get(l.id) ?? 0) * 100)}%`,
                }}
              />
            </div>
            <button
              type="button"
              className="model-del routing-del"
              onClick={() => {
                undoOffers.offer(`Listener „${l.name}“ gelöscht`, routing.removeListener(l.id));
                bump();
              }}
              title="Listener löschen"
              aria-label={`${l.name} löschen`}
            >
              Löschen
            </button>
          </div>
        ))}

        <div className="editor-group-head routing-section">
          <span>Zuordnungen</span>
          <button
            type="button"
            className="mode-btn editor-reset"
            onClick={() => {
              routing.addAssignment();
              bump();
            }}
          >
            + Zuordnung
          </button>
        </div>
        {routing.assignments.length === 0 && (
          <div className="routing-hint">
            Noch keine Zuordnungen — leg eine an und route z.B. „Bass" auf
            „Radial: Radius".
          </div>
        )}
        {routing.assignments.map((a) => (
          <div key={a.id} className="routing-row">
            <select
              className="src-select routing-select"
              value={a.listenerId}
              aria-label="Listener für die Zuordnung"
              onChange={(e) => {
                a.listenerId = Number(e.target.value);
                routing.save();
                bump();
              }}
            >
              {routing.listeners.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <span className="routing-arrow">→</span>
            <select
              className="src-select routing-select routing-target"
              value={`${a.group}.${a.key}`}
              aria-label="Zielparameter der Zuordnung"
              onChange={(e) => {
                const [group, key] = e.target.value.split(".");
                a.group = group;
                a.key = key;
                routing.save();
                bump();
              }}
            >
              {TARGETS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            <label>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={a.amount}
                aria-label="Stärke der Zuordnung"
                onChange={(e) => {
                  a.amount = Number(e.target.value);
                  routing.save();
                  bump();
                }}
              />
              <span className="editor-value">
                {(a.amount * 100).toFixed(0)}%
              </span>
            </label>
            <button
              type="button"
              className="model-del routing-del"
              onClick={() => {
                undoOffers.offer("Zuordnung gelöscht", routing.removeAssignment(a.id));
                bump();
              }}
              title="Zuordnung löschen"
              aria-label="Zuordnung löschen"
            >
              Löschen
            </button>
          </div>
        ))}
    </>
  );
  if (embedded) return body;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        id="routing-dialog"
        className="modal routing-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="routing-title"
        onClick={(e) => e.stopPropagation()}
      >
        {body}
      </div>
    </div>
  );
}
