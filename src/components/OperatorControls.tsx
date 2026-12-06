import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { ChevronUp, Database, FileText, Info, RotateCw, SlidersHorizontal, X } from 'lucide-react';
import { useGrid } from '../context/GridContext.tsx';
import { TRIP_LIMIT } from '../types/grid.ts';
import { AUTO_RECLOSE_DWELL_MS } from '../services/autoReclose.ts';
import { describeCircuit, lcdLines } from '../services/monitor.ts';
import { downloadFile, readRecording, recordingCsv } from '../services/recording.ts';
import { EventsPopover } from './EventTerminal.tsx';
import { durationText } from './ProtectionDesk.tsx';

export function PairingDialog({ dialogRef }: { dialogRef: RefObject<HTMLDialogElement | null> }) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const handleBackdropClick = (event: MouseEvent) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) dialog.close();
    };

    dialog.addEventListener('click', handleBackdropClick);
    return () => dialog.removeEventListener('click', handleBackdropClick);
  }, [dialogRef]);

  return (
    <dialog
      ref={dialogRef}
      className="pairing-dialog"
      aria-labelledby="pairing-title"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <h2 id="pairing-title" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>Pair the HC‑05 Bluetooth Module</h2>
        <form method="dialog">
          <button className="btn" aria-label="Close pairing help">Close</button>
        </form>
      </div>
      <ol>
        <li>Pair <strong>HC-05</strong> in your OS Bluetooth settings. Try PIN <strong>1234</strong> (or <strong>0000</strong>).</li>
        <li>On Windows, check <strong>Bluetooth &amp; devices → More Bluetooth settings → COM Ports</strong> for the <em>Outgoing</em> HC-05 port. On macOS use <code>/dev/cu.HC-05-SerialPort</code>.</li>
        <li>Close any Arduino Serial Monitor or terminal holding that COM port.</li>
        <li>Open this page in desktop Chrome or Edge, click <strong>Connect Bluetooth</strong>, and choose the port (opened at <strong>9600 baud, 8N1</strong>).</li>
        <li>Turn either potentiometer slightly to send the first telemetry line.</li>
      </ol>
    </dialog>
  );
}

function DetailsPopover({ id }: { id: string }) {
  const { telemetry, connection, monitor, now } = useGrid();
  const circuit = telemetry ? describeCircuit(telemetry) : null;
  const lines = lcdLines(telemetry);
  const age = telemetry ? Math.max(0, Math.floor((now - telemetry.lastUpdated) / 1000)) : null;
  const rate = monitor.arrivals.filter((time) => now - time <= 1000).length;

  const relays = [
    { id: 'K1', pin: 'D4', on: circuit?.relays[0], closedContact: 'Closed · COM–NO', openContact: 'Open · COM–NC' },
    { id: 'K2', pin: 'D5', on: circuit?.relays[1], closedContact: 'Closed · COM–NO', openContact: 'Open · COM–NC' },
    { id: 'K3', pin: 'D6', on: circuit?.relays[2], closedContact: 'Closed · COM–NO', openContact: 'Open · COM–NC' },
  ];

  const sourceTitle = connection.kind === 'demo'
    ? 'Built-in simulator'
    : connection.kind === 'connected'
      ? `HC-05 (${connection.label})`
      : connection.kind === 'replay'
        ? 'Session replay'
        : 'Disconnected';

  return (
    <div id={id} popover="auto" className="dock-popover dock-popover-wide anchored-bottom-panel" aria-labelledby="details-pop-title">
      <div className="dock-pop-head">
        <h3 id="details-pop-title">Details</h3>
        <button type="button" className="dock-close-btn" popoverTarget={id} popoverTargetAction="hide" aria-label="Close details panel">
          <X size={14} strokeWidth={1.5} />
        </button>
      </div>

      <div className="details-table-wrap">
        <table className="details-table">
          <thead>
            <tr>
              <th>Relay</th>
              <th>Command</th>
              <th>Coil</th>
              <th>Contact</th>
            </tr>
          </thead>
          <tbody>
            {relays.map(({ id: rId, pin, on, closedContact, openContact }) => (
              <tr key={rId}>
                <td><strong>{rId}</strong> <span className="muted-pin">{pin}</span></td>
                <td className="mono-cell">{on === undefined ? '—' : on ? 'LOW' : 'HIGH'}</td>
                <td>{on === undefined ? '—' : on ? 'On' : 'Off'}</td>
                <td>{on === undefined ? '—' : on ? closedContact : openContact}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="details-subgrid">
        <div className="details-subbox">
          <span className="details-sublabel">LCD status preview</span>
          <div className="lcd-bezel compact-lcd" aria-label="Hardware 16 by 2 LCD preview">
            <div>{lines[0].slice(0, 16)}</div>
            <div>{lines[1].slice(0, 16)}</div>
          </div>
        </div>
        <div className="details-subbox">
          <span className="details-sublabel">Data link</span>
          <div className="link-summary">
            <strong>{sourceTitle}</strong>
            <span>{rate} DATA/s · {age === null ? 'Awaiting telemetry' : `last update ${age}s ago`}</span>
            <span>Active-LOW coil driver logic</span>
          </div>
        </div>
      </div>

      <p className="dock-pop-note">Contacts, supply paths, and lamp feeds are inferred from the reported relay commands.</p>
    </div>
  );
}

function SessionsPopover({ id, onError }: { id: string; onError: (error: string | null) => void }) {
  const {
    connection, monitor, now, recording, session, toggleRecording, replay, openReplay,
  } = useGrid();
  const fileInput = useRef<HTMLInputElement>(null);

  const mayReplay = connection.kind === 'disconnected' || connection.kind === 'replay';
  const active = connection.kind === 'demo' || connection.kind === 'connected';
  const exported = replay?.session ?? session;
  const faultTime = monitor.faultTotal + (monitor.faultSince === null ? 0 : Math.max(0, now - monitor.faultSince));

  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > 12_000_000) throw new Error('The session exceeds the 12 MB import limit.');
      openReplay(readRecording(await file.text()));
      onError(null);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Could not open the session file.');
    }
  };

  return (
    <div id={id} popover="auto" className="dock-popover dock-popover-wide anchored-bottom-panel" aria-labelledby="sessions-pop-title">
      <div className="dock-pop-head">
        <h3 id="sessions-pop-title">Sessions</h3>
        <button type="button" className="dock-close-btn" popoverTarget={id} popoverTargetAction="hide" aria-label="Close sessions panel">
          <X size={14} strokeWidth={1.5} />
        </button>
      </div>

      <div className="session-stats-grid" aria-label="Session telemetry summary">
        <div className="session-stat">
          <span>Session time</span>
          <strong>{monitor.started === null ? '00:00' : durationText(now - monitor.started)}</strong>
        </div>
        <div className="session-stat">
          <span>Peak I1</span>
          <strong>{monitor.started === null ? '—' : `${monitor.peaks[0].toFixed(2)} A`}</strong>
        </div>
        <div className="session-stat">
          <span>Peak I2</span>
          <strong>{monitor.started === null ? '—' : `${monitor.peaks[1].toFixed(2)} A`}</strong>
        </div>
        <div className="session-stat">
          <span>Trips</span>
          <strong>{monitor.trips}</strong>
        </div>
        <div className="session-stat">
          <span>Time in fault</span>
          <strong>{durationText(faultTime)}</strong>
        </div>
      </div>

      <div className="session-actions">
        <button type="button" className="btn btn-sm" onClick={toggleRecording} disabled={!active} aria-pressed={recording}>
          {recording ? '● Stop recording' : 'Start recording'}
        </button>
        <button type="button" className="btn btn-sm" disabled={!mayReplay} onClick={() => fileInput.current?.click()}>
          Open JSON
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            void upload(e.currentTarget.files?.[0]);
            e.currentTarget.value = '';
          }}
        />
        <button type="button" className="btn btn-sm" disabled={!mayReplay || !session} onClick={() => session && openReplay(session)}>
          Replay last session
        </button>
        <button type="button" className="btn btn-sm" disabled={!exported} onClick={() => exported && downloadFile('microgrid-session.json', JSON.stringify(exported), 'application/json')}>
          Save JSON
        </button>
        <button type="button" className="btn btn-sm" disabled={!exported} onClick={() => exported && downloadFile('microgrid-session.csv', recordingCsv(exported), 'text/csv;charset=utf-8')}>
          Save CSV
        </button>
      </div>

      <p className="dock-pop-note">
        {recording
          ? 'Recording live telemetry frames in memory.'
          : mayReplay
            ? 'Open a saved session JSON file to scrub and replay faults.'
            : 'Disconnect or stop Demo to open a saved recording for replay.'}
      </p>
    </div>
  );
}

function DemoControlsPopover({ id }: { id: string }) {
  const {
    connection, pots, setPot, demoAction, automatic, setAutomatic, telemetry, resetGrid,
    replay, seekReplay, togglePlayback, closeReplay,
  } = useGrid();

  const actions = [
    ['fault1', 'Fault B1', true],
    ['fault2', 'Fault B2', true],
    ['both', 'Both', true],
    ['spike', 'Spike <1s', false],
    ['safe', 'Lower', false],
    ['reset', 'Reset', false],
  ] as const;

  return (
    <div id={id} popover="auto" className="dock-popover dock-popover-controls anchored-bottom-panel" aria-labelledby="demo-pop-title">
      <div className="dock-pop-head">
        <h3 id="demo-pop-title">{replay ? 'Session replay' : 'Demo controls'}</h3>
        <button type="button" className="dock-close-btn" popoverTarget={id} popoverTargetAction="hide" aria-label="Close controls">
          <X size={14} strokeWidth={1.5} />
        </button>
      </div>

      {replay ? (
        <div className="replay-pop-body">
          <div className="replay-pop-row">
            <button type="button" className="btn btn-sm" disabled={!replay.session.duration} onClick={togglePlayback}>
              {replay.playing ? 'Pause' : 'Play'}
            </button>
            <span className="replay-time">{durationText(replay.elapsed)} / {durationText(replay.session.duration)}</span>
            <button type="button" className="btn btn-sm" onClick={closeReplay}>Exit Replay</button>
          </div>
          <input
            aria-label="Replay timeline"
            type="range"
            className="demo-range-full"
            min="0"
            max={Math.max(1, replay.session.duration)}
            value={replay.elapsed}
            disabled={!replay.session.duration}
            onChange={(e) => seekReplay(e.currentTarget.valueAsNumber)}
          />
        </div>
      ) : (
        <div className="demo-pop-body">
          <div className="demo-sliders">
            {([0, 1] as const).map((index) => {
              const val = automatic && telemetry ? (index === 0 ? telemetry.b1 : telemetry.b2) : pots[index];
              return (
                <label key={index} className="pot-slider-row">
                  <span>Pot {index + 1}</span>
                  <input
                    type="range"
                    min="0"
                    max="5"
                    step="0.01"
                    value={val}
                    disabled={automatic || connection.kind !== 'demo'}
                    onChange={(e) => setPot(index, e.currentTarget.valueAsNumber)}
                  />
                  <output>{val.toFixed(2)} A</output>
                </label>
              );
            })}
          </div>

          <div className="demo-action-grid">
            {actions.map(([action, label, isFault]) => (
              <button
                type="button"
                key={action}
                className={`btn btn-sm ${isFault ? 'fault-btn' : ''}`}
                disabled={automatic || connection.kind !== 'demo'}
                onClick={() => action === 'reset' ? void resetGrid() : demoAction(action)}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={automatic}
            disabled={connection.kind !== 'demo'}
            className="demo-auto-switch"
            onClick={() => setAutomatic(!automatic)}
          >
            <span>Auto Demo Script</span>
            <span className="ui-switch-track" aria-hidden="true">
              <span className="ui-switch-thumb" />
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

function RemoteGridReset() {
  const { connection, telemetry, resetGrid } = useGrid();
  const [transmitting, setTransmitting] = useState(false);
  const active = connection.kind === 'connected' || connection.kind === 'demo';
  const tripped = Boolean(telemetry?.f1 || telemetry?.f2);
  const overLimit = telemetry !== null && (telemetry.b1 >= TRIP_LIMIT || telemetry.b2 >= TRIP_LIMIT);
  const ready = tripped && !overLimit;
  const interlock = tripped && overLimit;
  const color = ready ? 'ready' : interlock ? 'warning' : 'neutral';
  const label = ready ? 'Execute Remote Reset (R)' : 'Remote Grid Reset';
  const help = interlock ? 'Safety Interlock: Reduce current below 3.00 A to reset' : undefined;

  const transmit = async () => {
    if (!active || transmitting) return;
    setTransmitting(true);
    const feedback = new Promise<void>((resolve) => window.setTimeout(resolve, 500));
    try {
      await resetGrid();
    } finally {
      await feedback;
      setTransmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`btn dock-btn remote-reset-${color}`}
        disabled={!active || transmitting}
        aria-busy={transmitting}
        aria-describedby={help ? 'remote-reset-interlock' : undefined}
        title={help}
        onClick={() => void transmit()}
      >
        <RotateCw size={15} strokeWidth={1.7} aria-hidden="true" className={transmitting || (active && ready) ? 'remote-reset-spin' : undefined} />
        <span>{transmitting ? 'Transmitting [R]…' : label}</span>
      </button>
      {help && <span id="remote-reset-interlock" hidden>{help}</span>}
    </>
  );
}

function AutoRecloseControls() {
  const { connection, telemetry, autoResetEnabled, setAutoResetEnabled, autoResetCountdown } = useGrid();
  const active = connection.kind === 'connected' || connection.kind === 'demo';
  const overLimit = telemetry && (telemetry.b1 >= TRIP_LIMIT || telemetry.b2 >= TRIP_LIMIT);
  const paused = active && autoResetEnabled && (telemetry?.f1 || telemetry?.f2) && overLimit;
  const countingDown = autoResetCountdown !== null && autoResetCountdown > 0;

  return (
    <>
      <button
        type="button"
        role="switch"
        aria-label="Auto-Reclose Mode"
        aria-checked={autoResetEnabled}
        className="btn dock-btn auto-reclose-switch"
        onClick={() => setAutoResetEnabled(!autoResetEnabled)}
      >
        <span>Auto-Reclose</span>
        <span className="auto-reclose-badge">{autoResetEnabled ? 'AUTO ON' : 'MANUAL ONLY'}</span>
      </button>
      {(countingDown || paused) && (
        <section className="auto-reclose-banner" aria-label="Auto-Reclose status">
          {countingDown ? (
            <>
              <div className="auto-reclose-banner-row">
                <span>Fault Cleared. Auto-Restoring grid in {autoResetCountdown.toFixed(1)}s…</span>
                <button type="button" className="btn dock-btn" onClick={() => setAutoResetEnabled(false)}>Cancel</button>
              </div>
              <progress
                aria-label="Auto-Reclose safety dwell"
                max={AUTO_RECLOSE_DWELL_MS / 1000}
                value={AUTO_RECLOSE_DWELL_MS / 1000 - autoResetCountdown}
              />
            </>
          ) : (
            <span role="status">Fault Active: Auto-reclose paused until current drops below 3.00 A</span>
          )}
        </section>
      )}
    </>
  );
}

export function FooterControls({ onError }: { onError: (error: string | null) => void }) {
  const { connection, events, recording, replay } = useGrid();
  const hasSimOrReplay = connection.kind === 'demo' || Boolean(replay);

  return (
    <div className="dock-actions hide-in-presentation" aria-label="Panels and controls">
      <RemoteGridReset />
      <AutoRecloseControls />
      <button type="button" className="btn dock-btn" popoverTarget="events-popover">
        <FileText size={15} strokeWidth={1.5} />
        <span>Events</span>
        {events.length > 0 && <span className="dock-pill-count">{events.length}</span>}
      </button>
      <EventsPopover id="events-popover" />

      <button type="button" className="btn dock-btn" popoverTarget="details-popover">
        <Info size={15} strokeWidth={1.5} />
        <span>Details</span>
      </button>
      <DetailsPopover id="details-popover" />

      <button type="button" className="btn dock-btn" popoverTarget="sessions-popover">
        <Database size={15} strokeWidth={1.5} />
        <span>Sessions</span>
        {recording && <span className="rec-dot">●</span>}
      </button>
      <SessionsPopover id="sessions-popover" onError={onError} />

      {hasSimOrReplay && (
        <>
          <button type="button" className="btn dock-btn dock-btn-primary" popoverTarget="demo-controls-popover">
            <SlidersHorizontal size={15} strokeWidth={1.5} />
            <span>{replay ? 'Replay controls' : 'Demo controls'}</span>
            <ChevronUp size={13} strokeWidth={1.5} />
          </button>
          <DemoControlsPopover id="demo-controls-popover" />
        </>
      )}
    </div>
  );
}
