import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { sendSerialCommand, SerialService } from '../services/serialService.ts';
import { autoRecloseSeconds, observeAutoReclose } from '../services/autoReclose.ts';
import type { AutoRecloseDwell } from '../services/autoReclose.ts';
import { startSimulator } from '../services/simulator.ts';
import { createDemoController } from '../services/demoController.ts';
import type { DemoController } from '../services/demoController.ts';
import { acceptMessage, captureSample, emptyDashboard } from '../services/dashboardState.ts';
import type { DashboardState } from '../services/dashboardState.ts';
import { parseGridLine } from '../services/telemetry.ts';
import { WINDOW_MS } from '../services/monitor.ts';
import { MAX_DURATION, MAX_FRAMES } from '../services/recording.ts';
import type { Recording } from '../services/recording.ts';
import { SAMPLE_INTERVAL } from '../types/grid.ts';
import type { Connection, GridTelemetry } from '../types/grid.ts';

type DemoAction = 'fault1' | 'fault2' | 'both' | 'safe' | 'reset' | 'spike';
type Replay = { session: Recording; elapsed: number; playing: boolean };
type ReplayCursor = Replay & { frame: number; sampleAt: number; wallStart: number };

interface GridState extends DashboardState {
  connection: Connection;
  serialSupported: boolean;
  notice: string | null;
  now: number;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  resetGrid: () => Promise<void>;
  autoResetEnabled: boolean;
  setAutoResetEnabled: (enabled: boolean) => void;
  autoResetCountdown: number | null;
  sendRemoteCommand: (cmd: string) => Promise<boolean>;
  toggleDemo: () => Promise<void>;
  clearEvents: () => void;
  automatic: boolean;
  setAutomatic: (enabled: boolean) => void;
  pots: [number, number];
  setPot: (branch: 0 | 1, value: number) => void;
  demoAction: (action: DemoAction) => void;
  recording: boolean;
  session: Recording | null;
  toggleRecording: () => void;
  replay: Replay | null;
  openReplay: (session: Recording) => void;
  seekReplay: (elapsed: number) => void;
  togglePlayback: () => void;
  closeReplay: () => void;
}

const GridContext = createContext<GridState | null>(null);

export function GridProvider({ children }: { children: ReactNode }) {
  const [connection, setConnection] = useState<Connection>(() => ({
    kind: new URLSearchParams(window.location.search).get('demo') === '1' ? 'demo' : 'disconnected',
  }));
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState(emptyDashboard);
  const [clock, setClock] = useState(Date.now);
  const [automatic, setAutomatic] = useState(false);
  const [autoResetEnabled, setAutoResetEnabledState] = useState(false);
  const [autoResetCountdown, setAutoResetCountdown] = useState<number | null>(null);
  const [pots, setPots] = useState<[number, number]>([1.02, 0.98]);
  const [recording, setRecording] = useState(false);
  const [session, setSession] = useState<Recording | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const serialSupported = window.isSecureContext && Boolean(navigator.serial);
  const mode = useRef(connection.kind);
  const autoResetEnabledRef = useRef(false);
  const autoResetDwell = useRef<AutoRecloseDwell>(null);
  const serial = useRef<SerialService | null>(null);
  const model = useRef(view);
  const demo = useRef<DemoController | null>(null);
  const autoDemo = useRef<ReturnType<typeof startSimulator> | null>(null);
  const capture = useRef<{ session: Recording; bytes: number } | null>(null);
  const playback = useRef<ReplayCursor | null>(null);
  const beforeReplay = useRef<DashboardState | null>(null);
  const lastCapture = useRef(0);

  const update = useCallback((next: DashboardState) => {
    if (model.current === next) return;
    model.current = next;
    setView(next);
  }, []);

  const syncAutoReclose = useCallback((telemetry: GridTelemetry | null) => {
    const active = mode.current === 'connected' || mode.current === 'demo';
    const now = performance.now();
    const previous = autoResetDwell.current;
    const next = observeAutoReclose(previous, active && autoResetEnabledRef.current ? telemetry : null, now);
    if (next === previous) return;
    autoResetDwell.current = next;
    setAutoResetCountdown(autoRecloseSeconds(next, now));
  }, []);

  const setAutoResetEnabled = useCallback((enabled: boolean) => {
    autoResetEnabledRef.current = enabled;
    setAutoResetEnabledState(enabled);
    syncAutoReclose(model.current.telemetry);
  }, [syncAutoReclose]);

  const finishCapture = useCallback((now: number) => {
    const active = capture.current;
    if (!active) return;
    capture.current = null;
    setRecording(false);
    const recorded = active.session;
    if (recorded.frames.length) {
      recorded.duration = Math.min(MAX_DURATION, Math.max(recorded.frames.at(-1)!.at, now - recorded.started));
      setSession(recorded);
    }
  }, []);

  const ingestLine = useCallback((line: string) => {
    const timestamp = Date.now();
    const message = parseGridLine(line, timestamp);
    if (!message) {
      if (line.startsWith('DATA,') && timestamp - lastCapture.current > 1000) {
        lastCapture.current = timestamp;
        const warning = parseGridLine('WARNING: Out-of-range or malformed telemetry packet ignored.', timestamp);
        if (warning) update(acceptMessage(model.current, warning));
      }
      return;
    }

    const active = capture.current;
    if (active) {
      const recorded = active.session;
      const previous = recorded.frames.at(-1)?.at ?? 0;
      const at = Math.max(previous, timestamp - recorded.started);
      const normalized = line.trim();
      if (recorded.frames.length < MAX_FRAMES && at <= MAX_DURATION && active.bytes + normalized.length + 100 < 12_000_000) {
        recorded.frames.push({ at, line: normalized });
        active.bytes += normalized.length + 100;
      } else {
        finishCapture(timestamp);
        setNotice('Recording limit reached. Download the saved session to keep it.');
      }
    }
    if (message.kind === 'telemetry') syncAutoReclose(message.data);
    update(acceptMessage(model.current, message));
  }, [finishCapture, syncAutoReclose, update]);

  const toggleRecording = useCallback(() => {
    const now = Date.now();
    if (capture.current) return finishCapture(now);
    if (mode.current !== 'connected' && mode.current !== 'demo') return;
    const data = model.current.telemetry;
    const initial = data ? 'DATA,B1:' + data.b1.toFixed(2) + ',B2:' + data.b2.toFixed(2) +
      ',F1:' + Number(data.f1) + ',F2:' + Number(data.f2) + ',TIE:' + Number(data.tie) : '';
    capture.current = { session: { version: 1, started: now, duration: 0, frames: initial ? [{ at: 0, line: initial }] : [] }, bytes: 150 };
    setRecording(true);
  }, [finishCapture]);

  const changeConnection = useCallback((next: Connection) => {
    mode.current = next.kind;
    syncAutoReclose(null);
    if (next.kind === 'connected') syncAutoReclose(model.current.telemetry);
    setConnection(next);
  }, [syncAutoReclose]);

  const clearMeasurements = useCallback(() => {
    const { events, nextId } = model.current;
    update(emptyDashboard(events, nextId));
  }, [update]);

  const connect = useCallback(async () => {
    if (!serialSupported || mode.current !== 'disconnected') return;

    const service = new SerialService();
    serial.current = service;
    clearMeasurements();
    setNotice(null);
    changeConnection({ kind: 'connecting' });
    try {
      const label = await service.connect(
        (line) => {
          if (serial.current === service) ingestLine(line);
        },
        () => {
          if (serial.current !== service) return;
          serial.current = null;
          clearMeasurements();
          changeConnection({ kind: 'disconnected' });
          setNotice('Bluetooth serial connection lost. Reconnect the COM port to resume live data.');
          ingestLine('WARNING: Serial connection lost');
          finishCapture(Date.now());
        },
      );
      if (serial.current === service) {
        changeConnection({ kind: 'connected', label });
        ingestLine('SYSTEM: Serial port opened at 9600 baud');
      }
    } catch (error) {
      if (serial.current !== service) return;
      serial.current = null;
      changeConnection({ kind: 'disconnected' });
      if (error instanceof DOMException && error.name === 'NotFoundError') return;
      const detail = error instanceof Error ? error.message : 'Unknown error.';
      setNotice('Could not open the serial port. Close any terminal using the port, then retry. ' + detail);
    }
  }, [changeConnection, clearMeasurements, finishCapture, ingestLine, serialSupported]);

  const stopSerial = useCallback(async () => {
    const service = serial.current;
    serial.current = null;
    if (!service) return;
    changeConnection({ kind: 'disconnecting' });
    await service.disconnect();
    ingestLine('SYSTEM: Serial port closed');
    finishCapture(Date.now());
  }, [changeConnection, finishCapture, ingestLine]);

  const disconnect = useCallback(async () => {
    if (mode.current !== 'connected') return;
    await stopSerial();
    clearMeasurements();
    changeConnection({ kind: 'disconnected' });
  }, [changeConnection, clearMeasurements, stopSerial]);

  const toggleDemo = useCallback(async () => {
    if (mode.current === 'connecting' || mode.current === 'disconnecting' || mode.current === 'replay') return;
    const wasDemo = mode.current === 'demo';
    if (mode.current === 'connected') await stopSerial();
    clearMeasurements();
    setNotice(null);
    setAutomatic(false);
    changeConnection({ kind: wasDemo ? 'disconnected' : 'demo' });
    if (wasDemo) {
      ingestLine('SYSTEM: Hardware simulator stopped');
      finishCapture(Date.now());
    }
  }, [changeConnection, clearMeasurements, finishCapture, ingestLine, stopSerial]);

  const applyReplay = useCallback((current: ReplayCursor, elapsed: number, rewind = false) => {
    let next = rewind ? emptyDashboard() : model.current;
    const { frames, started } = current.session;
    let frame = rewind ? 0 : current.frame;
    let sampleAt = rewind ? 0 : current.sampleAt;
    const firstVisibleSample = Math.ceil((elapsed - WINDOW_MS) / SAMPLE_INTERVAL) * SAMPLE_INTERVAL;
    sampleAt = Math.max(sampleAt, firstVisibleSample);

    while ((frames[frame]?.at ?? Infinity) <= elapsed || sampleAt <= elapsed) {
      if (frame < frames.length && frames[frame].at <= elapsed &&
          (frames[frame].at <= sampleAt || sampleAt > elapsed)) {
        const packet = frames[frame++];
        const message = parseGridLine(packet.line, started + packet.at);
        if (message) next = acceptMessage(next, message);
      } else {
        next = captureSample(next, started + sampleAt);
        sampleAt += SAMPLE_INTERVAL;
      }
    }

    current.frame = frame;
    current.sampleAt = sampleAt;
    current.elapsed = elapsed;
    if (elapsed >= current.session.duration) current.playing = false;
    update(next);
    setReplay({ session: current.session, elapsed: current.elapsed, playing: current.playing });
  }, [update]);

  const openReplay = useCallback((next: Recording) => {
    if (mode.current !== 'disconnected' && mode.current !== 'replay') return;
    if (mode.current !== 'replay') beforeReplay.current = model.current;
    const current: ReplayCursor = { session: next, elapsed: 0, playing: false, frame: 0, sampleAt: 0, wallStart: 0 };
    playback.current = current;
    setNotice(null);
    changeConnection({ kind: 'replay' });
    applyReplay(current, 0, true);
  }, [applyReplay, changeConnection]);

  const seekReplay = useCallback((elapsed: number) => {
    const current = playback.current;
    if (!current) return;
    current.playing = false;
    applyReplay(current, Math.min(current.session.duration, Math.max(0, elapsed)), true);
  }, [applyReplay]);

  const togglePlayback = useCallback(() => {
    const current = playback.current;
    if (!current || !current.session.duration) return;
    if (!current.playing && current.elapsed >= current.session.duration) applyReplay(current, 0, true);
    current.playing = !current.playing;
    current.wallStart = performance.now() - current.elapsed;
    setReplay({ session: current.session, elapsed: current.elapsed, playing: current.playing });
  }, [applyReplay]);

  const closeReplay = useCallback(() => {
    playback.current = null;
    setReplay(null);
    update(beforeReplay.current ?? emptyDashboard());
    beforeReplay.current = null;
    changeConnection({ kind: 'disconnected' });
  }, [changeConnection, update]);

  const demoAction = useCallback((action: DemoAction) => {
    const controller = demo.current;
    if (!controller) return;
    switch (action) {
      case 'fault1': controller.fault(0); break;
      case 'fault2': controller.fault(1); break;
      case 'both': controller.fault('both'); break;
      case 'safe': controller.safe(); break;
      case 'reset': controller.reset(); break;
      case 'spike': controller.spike(); break;
    }
    setPots(controller.levels());
  }, []);

  const sendRemoteCommand = useCallback(async (cmd: string) => {
    if (mode.current !== 'connected' || !serial.current) return false;
    return sendSerialCommand(cmd);
  }, []);

  const logReset = useCallback((source: 'TX' | 'AUTO-RECLOSE', message: string) => {
    update(acceptMessage(model.current, {
      kind: 'event',
      data: { timestamp: Date.now(), source, type: 'info', text: source + ': ' + message },
    }));
  }, [update]);

  const resetGrid = useCallback(async (source: 'manual' | 'auto' = 'manual') => {
    if (typeof autoResetDwell.current === 'number') {
      autoResetDwell.current = 'attempted';
      setAutoResetCountdown(null);
    }

    if (mode.current === 'demo') {
      if (autoDemo.current) autoDemo.current.reset();
      else demoAction('reset');
      const telemetry = model.current.telemetry;
      if (source === 'auto' && telemetry && !telemetry.f1 && !telemetry.f2) {
        logReset('AUTO-RECLOSE', 'Clearance confirmed (< 3.00 A for 2.5s). Simulated auto-reset.');
      }
      return;
    }
    if (mode.current !== 'connected') return;
    if (await sendRemoteCommand('R')) {
      if (source === 'auto') {
        logReset('AUTO-RECLOSE', 'Clearance confirmed (< 3.00 A for 2.5s). Transmitted [R] auto-reset.');
      } else {
        logReset('TX', 'Remote Reset Command [R] sent to microgrid');
      }
    } else {
      ingestLine('WARNING: Remote Reset Command [R] could not be sent.');
    }
  }, [demoAction, ingestLine, logReset, sendRemoteCommand]);

  const autoResetArmed = autoResetCountdown !== null;
  useEffect(() => {
    if (!autoResetArmed) return;
    const timer = window.setInterval(() => {
      const remaining = autoRecloseSeconds(autoResetDwell.current, performance.now());
      if (remaining === null) return;
      if (remaining === 0) {
        void resetGrid('auto');
      } else {
        setAutoResetCountdown(remaining);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [autoResetArmed, resetGrid]);

  useEffect(() => {
    if (connection.kind !== 'demo') return;
    const emit = (line: string) => {
      if (mode.current !== 'demo') return;
      ingestLine(line);
      if (demo.current) setPots(demo.current.levels());
    };
    if (automatic) {
      const controller = startSimulator(emit, true);
      autoDemo.current = controller;
      return () => {
        controller.stop();
        autoDemo.current = null;
      };
    }
    const timer = window.setTimeout(() => {
      demo.current = createDemoController(emit);
      setPots(demo.current.levels());
    }, 0);
    return () => {
      window.clearTimeout(timer);
      demo.current?.stop();
      demo.current = null;
    };
  }, [connection.kind, automatic, ingestLine]);

  // Adaptive ticker: 50ms only while a 1.0s trip ring or replay playback is active, otherwise 1000ms.
  const hasPendingTrip = view.monitor.pending.some((item) => item !== null);
  const isPlayingReplay = Boolean(replay?.playing);
  const tickInterval = hasPendingTrip || isPlayingReplay ? 50 : 1000;

  useEffect(() => {
    const timer = window.setInterval(() => {
      const timestamp = Date.now();
      setClock(timestamp);
      const current = playback.current;
      if (current?.playing) {
        applyReplay(current, Math.min(current.session.duration, Math.floor(performance.now() - current.wallStart)));
      }
      if (capture.current && timestamp - capture.current.session.started >= MAX_DURATION) finishCapture(timestamp);
    }, tickInterval);
    return () => window.clearInterval(timer);
  }, [applyReplay, finishCapture, tickInterval]);

  useEffect(() => {
    const ticker = window.setInterval(() => {
      if (mode.current === 'connected' || mode.current === 'demo') update(captureSample(model.current, Date.now()));
    }, SAMPLE_INTERVAL);
    return () => window.clearInterval(ticker);
  }, [update]);

  useEffect(() => () => {
    const service = serial.current;
    serial.current = null;
    void service?.disconnect();
  }, []);

  const clearEvents = useCallback(() => update({ ...model.current, events: [] }), [update]);
  const setPot = useCallback((branch: 0 | 1, value: number) => {
    if (!demo.current) return;
    demo.current.input(branch, value);
    setPots(demo.current.levels());
  }, []);

  const now = replay ? replay.session.started + replay.elapsed : clock;
  const value = useMemo<GridState>(() => ({
    ...view, connection, serialSupported, notice, now, connect, disconnect, resetGrid, sendRemoteCommand, toggleDemo,
    clearEvents, automatic, setAutomatic, pots, setPot, demoAction,
    autoResetEnabled, setAutoResetEnabled, autoResetCountdown,
    recording, session, toggleRecording, replay, openReplay, seekReplay, togglePlayback, closeReplay,
  }), [
    view, connection, serialSupported, notice, now, connect, disconnect, resetGrid, sendRemoteCommand, toggleDemo,
    clearEvents, automatic, pots, setPot, demoAction,
    autoResetEnabled, setAutoResetEnabled, autoResetCountdown,
    recording, session, toggleRecording, replay, openReplay, seekReplay, togglePlayback, closeReplay,
  ]);

  return <GridContext.Provider value={value}>{children}</GridContext.Provider>;
}

export function useGrid() {
  const grid = useContext(GridContext);
  if (!grid) throw new Error('useGrid must be used within GridProvider.');
  return grid;
}
