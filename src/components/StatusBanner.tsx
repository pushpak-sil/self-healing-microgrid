import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { useGrid } from '../context/GridContext.tsx';
import type { GridTelemetry } from '../types/grid.ts';

export function describeGridStatus(data: GridTelemetry, restoredFeeder: 1 | 2 | null = null) {
  switch (data.systemStatus) {
    case 'TOTAL_BLACKOUT':
      return {
        tone: 'fault' as const,
        title: data.tie ? 'Dual fault · Tie closed' : 'TOTAL BLACKOUT',
        detail: data.tie ? 'Both branches are faulted.' : 'Both branches faulted. Backup disabled.',
      };
    case 'B1_ISOLATED':
    case 'B2_ISOLATED': {
      const isolated = data.f1 ? 1 : 2;
      const healthy = data.f1 ? 2 : 1;
      return {
        tone: (data.tie ? 'tie' : 'fault') as 'tie' | 'fault',
        title: restoredFeeder === healthy ? `Branch ${healthy} Restored` : `Branch ${isolated} isolated`,
        detail: data.tie
          ? restoredFeeder === healthy
            ? `Supplying Branch ${isolated} load via Backup Tie K3.`
            : `Breaker K${isolated} is open; backup tie K3 feeds Lamp ${isolated} from Branch ${healthy}.`
          : `Branch ${isolated} tripped with no backup feed available.`,
      };
    }
    case 'NORMAL':
      return {
        tone: 'healthy' as const,
        title: 'Grid normal',
        detail: 'Both lamps have a primary feed — backup tie open',
      };
  }
}

export function StatusBanner() {
  const { connection, serialSupported, telemetry, monitor, recoveryCountdowns } = useGrid();
  const awaiting = connection.kind === 'connected' || connection.kind === 'demo' || connection.kind === 'replay';
  const info = telemetry
    ? describeGridStatus(telemetry, monitor.restoredFeeder)
    : {
        tone: 'idle' as const,
        title: awaiting ? 'Awaiting data' : 'Standby',
        detail: awaiting
          ? 'Connected — turn a potentiometer or wait for the next frame'
          : serialSupported
            ? 'Connect Bluetooth for live hardware, or start Demo Mode'
            : 'Start Demo Mode to simulate faults, or open in Chrome/Edge over HTTPS',
      };

  const Icon = info.tone === 'healthy'
    ? CheckCircle2
    : info.tone === 'fault'
      ? ShieldAlert
      : info.tone === 'tie'
        ? AlertTriangle
        : Info;

  return (
    <section className={`status-strip ${info.tone}`} aria-live="polite" aria-label="Grid protection status">
      <Icon size={15} strokeWidth={1.5} className="status-icon" aria-hidden="true" />
      <span className="status-strip-title">{info.title}</span>
      <span className="status-strip-detail">{info.detail}</span>
      {telemetry?.f1 && telemetry.f2 && recoveryCountdowns.map((remaining, branch) => remaining !== null && (
        <span key={branch} className="feeder-recovery-badge" aria-live="off">
          Branch {branch + 1} below threshold: {remaining > 0 ? `auto-restoring in ${remaining.toFixed(1)}s…` : 'awaiting confirmation'}
        </span>
      ))}
    </section>
  );
}
