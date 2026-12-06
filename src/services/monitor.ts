import { FEEDER_RECOVERY_MS, TRIP_LIMIT } from '../types/grid.ts';
import type { GridTelemetry } from '../types/grid.ts';

export const CONFIRM_MS = 1000;
export const WINDOW_MS = 60_000;
export type BranchIndex = 0 | 1;
export interface TripWindow { branch: BranchIndex; start: number; end: number; trip: boolean }
export interface Sequence { branch: BranchIndex; detect: number; isolate?: number; restore?: number }

export interface Monitor {
  started: number | null;
  peaks: [number, number];
  pending: [number | null, number | null];
  recoverySince: [number | null, number | null];
  restoredFeeder: 1 | 2 | null;
  arrivals: number[];
  windows: TripWindow[];
  trips: number;
  faultSince: number | null;
  faultTotal: number;
  sequence: Sequence | null;
}

export function emptyMonitor(): Monitor {
  return {
    started: null, peaks: [0, 0], pending: [null, null], recoverySince: [null, null],
    restoredFeeder: null, windows: [], arrivals: [],
    trips: 0, faultSince: null, faultTotal: 0, sequence: null,
  };
}

export function feederRecoverySeconds(start: number | null, now: number) {
  if (start === null) return null;
  return Math.min(FEEDER_RECOVERY_MS, Math.max(0, FEEDER_RECOVERY_MS - (now - start))) / 1000;
}

export function describeCircuit(data: GridTelemetry) {
  const { k1, k2, tie } = data;
  const backup = tie && (k1 !== k2) ? (k1 ? 2 : 1) : null;
  return {
    backup,
    lamps: [k1 || (tie && k2), k2 || (tie && k1)] as const,
    relays: [k1, k2, tie] as const,
  };
}

export function lcdLines(data: GridTelemetry | null): readonly [string, string] {
  if (!data) return ['SELF HEALING', 'WAITING FOR DATA'];
  if (data.f1 && data.f2) return ['BOTH FAULTED', 'BACKUP DISABLED'];
  if (data.f1) return ['B1: ISOLATED', 'B2: BACKUP CMD'];
  if (data.f2) return ['B2: ISOLATED', 'B1: BACKUP CMD'];
  return ['B1:' + data.b1.toFixed(1) + ' B2:' + data.b2.toFixed(1), 'SYSTEM NORMAL'];
}

export function observeTelemetry(state: Monitor, before: GridTelemetry | null, data: GridTelemetry) {
  const now = data.lastUpdated;
  const pending = [...state.pending] as Monitor['pending'];
  const recoverySince = [...state.recoverySince] as Monitor['recoverySince'];
  const windows = state.windows.filter((window) => window.end >= now - WINDOW_MS);
  const messages: string[] = [];
  const currents = [data.b1, data.b2];
  const flags = [data.f1, data.f2];
  const oldFlags = [before?.f1 ?? false, before?.f2 ?? false];
  let sequence = state.sequence;
  let trips = state.trips;

  for (const branch of [0, 1] as const) {
    const start = pending[branch];
    const label = 'Branch ' + (branch + 1);
    recoverySince[branch] = flags[branch] && currents[branch] < TRIP_LIMIT
      ? recoverySince[branch] ?? now
      : null;
    if (flags[branch]) {
      pending[branch] = null;
      if (!oldFlags[branch]) {
        trips++;
        if (start !== null) windows.push({ branch, start, end: now, trip: true });
        else windows.push({ branch, start: now, end: now, trip: true });
        sequence = { branch, detect: start ?? now, isolate: now };
      }
    } else if (currents[branch] > TRIP_LIMIT) {
      if (start === null) {
        pending[branch] = now;
        sequence = { branch, detect: now };
        messages.push('STATUS: ' + label + ' overload detected. Trip confirmation started.');
      }
    } else if (start !== null) {
      pending[branch] = null;
      windows.push({ branch, start, end: now, trip: false });
      const detail = now - start < CONFIRM_MS ? 'transient ignored.' : 'overload cleared without a trip.';
      messages.push('STATUS: ' + label + ' ' + detail);
    }
  }

  const backup = describeCircuit(data).backup;
  const feeder = backup === null ? null : backup === 1 ? 2 : 1;
  const restoredFeeder = feeder !== null && (before?.f1 && before.f2 || state.restoredFeeder === feeder)
    ? feeder
    : null;
  if (backup !== null && (!before || describeCircuit(before).backup !== backup)) {
    messages.push('STATUS: Backup active for Branch ' + backup + '.');
  }
  if (backup !== null && sequence?.branch === backup - 1 && sequence.isolate !== undefined && sequence.restore === undefined) {
    sequence = { ...sequence, restore: now };
  }

  if (!data.f1 && !data.f2 && pending.every((item) => item === null)) sequence = null;
  const inFault = data.f1 || data.f2;
  const faultSince = inFault ? state.faultSince ?? now : null;
  const faultTotal = state.faultTotal + (!inFault && state.faultSince !== null ? now - state.faultSince : 0);
  const monitor: Monitor = {
    started: state.started ?? now,
    pending,
    recoverySince,
    restoredFeeder,
    windows: windows.slice(-120),
    arrivals: [...state.arrivals.filter((time) => time >= now - 1000).slice(-999), now],
    peaks: [Math.max(state.peaks[0], data.b1), Math.max(state.peaks[1], data.b2)],
    trips,
    faultSince,
    faultTotal,
    sequence,
  };
  return { monitor, messages };
}
