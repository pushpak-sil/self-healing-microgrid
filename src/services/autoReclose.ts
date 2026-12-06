import { TRIP_LIMIT } from '../types/grid.ts';
import type { GridTelemetry } from '../types/grid.ts';

export const AUTO_RECLOSE_DWELL_MS = 2500;
export type AutoRecloseDwell = number | 'attempted' | null;

export function observeAutoReclose(previous: AutoRecloseDwell, telemetry: GridTelemetry | null, now: number): AutoRecloseDwell {
  if (!telemetry || !(telemetry.f1 || telemetry.f2) || telemetry.b1 >= TRIP_LIMIT || telemetry.b2 >= TRIP_LIMIT) {
    return null;
  }
  return previous ?? now + AUTO_RECLOSE_DWELL_MS;
}

export function autoRecloseSeconds(dwell: AutoRecloseDwell, now: number): number | null {
  return typeof dwell === 'number' ? Math.max(0, Math.min(AUTO_RECLOSE_DWELL_MS / 1000, Math.ceil((dwell - now) / 100) / 10)) : null;
}
