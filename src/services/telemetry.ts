import type { EventSource, EventType, GridEvent, GridTelemetry, SystemStatus } from '../types/grid.ts';

const dataPattern = /^DATA,B1:(\d+(?:\.\d+)?),B2:(\d+(?:\.\d+)?),F1:([01]),F2:([01]),TIE:([01])$/;
const eventPattern = /^(ALERT|WARNING|EVENT|STATUS|SYSTEM|SIMULATOR):\s*(.+)$/;
type IncomingEventSource = Exclude<EventSource, 'TX'>;
const eventTypes: Record<IncomingEventSource, EventType> = {
  ALERT: 'alert',
  WARNING: 'warning',
  EVENT: 'reset',
  STATUS: 'info',
  SYSTEM: 'info',
  SIMULATOR: 'info',
};

type GridMessage =
  | { kind: 'telemetry'; data: GridTelemetry }
  | { kind: 'event'; data: Omit<GridEvent, 'id'> };

export function parseGridLine(line: string, timestamp = Date.now()): GridMessage | null {
  const input = line.trim();
  const packet = dataPattern.exec(input);

  if (packet) {
    const [, b1Value, b2Value, f1Value, f2Value, tieValue] = packet;
    const b1 = Number(b1Value);
    const b2 = Number(b2Value);
    if (b1 > 5 || b2 > 5) return null;

    const f1 = f1Value === '1';
    const f2 = f2Value === '1';
    let systemStatus: SystemStatus = 'NORMAL';
    if (f1 && f2) systemStatus = 'TOTAL_BLACKOUT';
    else if (f1) systemStatus = 'B1_ISOLATED';
    else if (f2) systemStatus = 'B2_ISOLATED';

    return {
      kind: 'telemetry',
      data: { b1, b2, f1, f2, tie: tieValue === '1', k1: !f1, k2: !f2, systemStatus, lastUpdated: timestamp },
    };
  }

  const event = eventPattern.exec(input);
  if (!event) return null;
  const source = event[1] as IncomingEventSource;
  return { kind: 'event', data: { timestamp, text: input, source, type: eventTypes[source] } };
}

export function eventsToCsv(events: readonly GridEvent[]) {
  const escape = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  const rows = events.map(({ id, timestamp, type, text }) =>
    [id, new Date(timestamp).toISOString(), type, escape(text)].join(','),
  );
  return ['id,timestamp,type,text', ...rows].join('\r\n') + '\r\n';
}
