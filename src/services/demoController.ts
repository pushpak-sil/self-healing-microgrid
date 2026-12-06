import { FEEDER_RECOVERY_MS, TRIP_LIMIT } from '../types/grid.ts';
import { CONFIRM_MS } from './monitor.ts';
import type { BranchIndex } from './monitor.ts';

type Currents = [number, number];
const SAFE = [1.02, 0.98] as const;
const STATUS = 'STATUS: System Normal (B1 + B2 Active, Tie OFF)';

export function createDemoController(emit: (line: string) => void, initial: Currents = [...SAFE]) {
  let values = initial;
  let lastSent: Currents | null = null;
  let flags: [boolean, boolean] = [false, false];
  const pending: [ReturnType<typeof setTimeout>?, ReturnType<typeof setTimeout>?] = [];
  const recovery: typeof pending = [];
  let spikeTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const publish = (force = false) => {
    const previous = lastSent;
    if (!force && previous && values.every((value, branch) =>
      Math.round(Math.abs(value - previous[branch]) * 100) < 8 &&
      (!flags[branch] || (value < TRIP_LIMIT) === (previous[branch] < TRIP_LIMIT)))) return;
    lastSent = [...values];
    emit('DATA,B1:' + values[0].toFixed(2) + ',B2:' + values[1].toFixed(2) +
      ',F1:' + Number(flags[0]) + ',F2:' + Number(flags[1]) + ',TIE:' + Number(flags[0] !== flags[1]));
  };

  const setValues = (next: Currents) => {
    if (stopped) return;
    values = next;
    for (const branch of [0, 1] as const) {
      if (!flags[branch] || values[branch] >= TRIP_LIMIT) {
        clearTimeout(recovery[branch]);
        recovery[branch] = undefined;
      } else if (recovery[branch] === undefined) {
        recovery[branch] = setTimeout(() => {
          recovery[branch] = undefined;
          flags[branch] = false;
          const restored = branch + 1;
          const peer = 2 - branch;
          const tieMessage = flags[1 - branch] ? ' Tie K3 closed to supply Branch ' + peer + '.' : ' Tie K3 open.';
          emit('SIMULATOR: Branch ' + restored + ' healthy for 1.5s -> Feeder restored.' + tieMessage);
          publish(true);
        }, FEEDER_RECOVERY_MS);
      }

      if (values[branch] <= TRIP_LIMIT || flags[branch]) {
        clearTimeout(pending[branch]);
        pending[branch] = undefined;
      } else if (pending[branch] === undefined) {
        pending[branch] = setTimeout(() => {
          pending[branch] = undefined;
          flags[branch] = true;
          emit('ALERT: BRANCH ' + (branch + 1) + ' FAULT DETECTED -> ISOLATING B' + (branch + 1));
          publish(true);
        }, CONFIRM_MS);
      }
    }
    publish();
  };

  const reset = () => {
    if (stopped) return false;
    if (values.some((value) => value >= TRIP_LIMIT)) {
      emit('WARNING: Reset Rejected -> Fault Condition Still Active');
      return false;
    }
    flags = [false, false];
    for (const branch of [0, 1] as const) {
      clearTimeout(recovery[branch]);
      recovery[branch] = undefined;
    }
    emit('EVENT: Manual Reset Executed -> Normal Grid Restored');
    publish(true);
    emit(STATUS);
    return true;
  };

  emit('SYSTEM: Self-Healing Microgrid Simulator Initialized');
  emit(STATUS);
  publish(true);

  return {
    setValues,
    input(branch: BranchIndex, current: number) {
      const next: Currents = [...values];
      next[branch] = Math.max(0, Math.min(5, current));
      setValues(next);
    },
    levels: () => [...values] as Currents,
    fault(branch: BranchIndex | 'both') {
      setValues([branch === 1 ? values[0] : 3.5, branch === 0 ? values[1] : 3.5]);
    },
    safe: () => setValues([...SAFE]),
    reset,
    spike() {
      if (values[0] > TRIP_LIMIT || flags[0]) return;
      const original = values[0];
      setValues([3.5, values[1]]);
      clearTimeout(spikeTimer);
      spikeTimer = setTimeout(() => {
        if (values[0] === 3.5) setValues([original, values[1]]);
      }, 420);
    },
    stop() {
      stopped = true;
      pending.forEach((timer) => clearTimeout(timer));
      recovery.forEach((timer) => clearTimeout(timer));
      clearTimeout(spikeTimer);
    },
  };
}

export type DemoController = ReturnType<typeof createDemoController>;
