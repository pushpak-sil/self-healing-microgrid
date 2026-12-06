export type SystemStatus = 'NORMAL' | 'B1_ISOLATED' | 'B2_ISOLATED' | 'TOTAL_BLACKOUT';

export interface GridTelemetry {
  b1: number;
  b2: number;
  f1: boolean;
  f2: boolean;
  tie: boolean;
  k1: boolean;
  k2: boolean;
  systemStatus: SystemStatus;
  lastUpdated: number;
}

export type EventType = 'info' | 'alert' | 'warning' | 'reset';
export type EventSource = 'ALERT' | 'WARNING' | 'EVENT' | 'STATUS' | 'SYSTEM' | 'TX' | 'SIMULATOR';

export interface GridEvent {
  id: number;
  timestamp: number;
  text: string;
  type: EventType;
  source: EventSource;
}

export interface CurrentSample {
  timestamp: number;
  b1: number;
  b2: number;
}

export type Connection =
  | { kind: 'disconnected' | 'connecting' | 'disconnecting' | 'demo' | 'replay' }
  | { kind: 'connected'; label: string };

export const TRIP_LIMIT = 3;
export const FEEDER_RECOVERY_MS = 1500;
export const SAMPLE_INTERVAL = 250;
