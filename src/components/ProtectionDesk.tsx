import { ArrowRight } from 'lucide-react';
import { useGrid } from '../context/GridContext.tsx';
import { CONFIRM_MS } from '../services/monitor.ts';
import type { BranchIndex } from '../services/monitor.ts';
import { TRIP_LIMIT } from '../types/grid.ts';

const elapsedText = (ms: number) => (Math.max(0, ms) / 1000).toFixed(2) + 's';

export function durationText(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(seconds / 60);
  return String(minutes).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}

export function BranchRecoveryBadge({ branch, remaining }: { branch: BranchIndex; remaining: number | null }) {
  if (remaining === null) return null;
  return (
    <span className="feeder-recovery-badge">
      B{branch + 1} Restoring{remaining > 0 ? ` (${remaining.toFixed(1)}s)…` : ' · awaiting confirmation'}
    </span>
  );
}

function BranchMeter({ branch }: { branch: BranchIndex }) {
  const { telemetry, monitor, now, recoveryCountdowns } = useGrid();
  const current = branch === 0 ? telemetry?.b1 : telemetry?.b2;
  const fault = branch === 0 ? telemetry?.f1 : telemetry?.f2;
  const start = monitor.pending[branch];
  const remaining = start === null ? 0 : Math.max(0, CONFIRM_MS - (now - start));
  const accent = current === undefined ? 'idle' : current > TRIP_LIMIT ? 'danger' : current >= 2.4 ? 'caution' : 'safe';
  const margin = current === undefined ? null : TRIP_LIMIT - current;
  const pct = Math.min(100, Math.max(0, ((current ?? 0) / 5) * 100));

  let footText = '0–5.00 A range';
  if (margin !== null) {
    if (fault) footText = 'Latched · Reduce current';
    else if (start !== null) footText = remaining > 0 ? `Overload · ${elapsedText(remaining)}` : 'Tripping breaker';
    else if (margin < 0) footText = `${Math.abs(margin).toFixed(2)} A above trip`;
    else footText = `${margin.toFixed(2)} A below trip`;
  }

  return (
    <article className={`branch-meter ${accent}`}>
      <div className="branch-meter-label">
        <span className="branch-tag">I{branch + 1}</span>
        <strong>Branch {branch + 1}</strong>
      </div>

      <div className="branch-meter-val">
        <strong>{current !== undefined ? current.toFixed(2) : '—'}</strong>
        <span>A</span>
      </div>

      <div className="branch-bar-wrap" aria-hidden="true">
        <div className="branch-bar-track">
          <div className="branch-bar-fill" style={{ width: `${pct}%` }} />
          <span className="branch-bar-limit" />
        </div>
        <div className="branch-bar-scale">
          <span>0</span>
          <span>3.00</span>
          <span>5 A</span>
        </div>
      </div>

      <p className="branch-meter-sub">
        {recoveryCountdowns[branch] === null ? footText : <BranchRecoveryBadge branch={branch} remaining={recoveryCountdowns[branch]} />}
      </p>
    </article>
  );
}

export function GaugePanel() {
  const { connection } = useGrid();
  const modeLabel = connection.kind === 'demo'
    ? 'Simulated amps'
    : connection.kind === 'connected'
      ? 'Live amps'
      : connection.kind === 'replay'
        ? 'Replay'
        : 'Standby';

  return (
    <section className="panel compact-panel" aria-labelledby="gauge-title">
      <div className="panel-head">
        <h2 id="gauge-title">Branch currents</h2>
        <span className="panel-meta">{modeLabel}</span>
      </div>
      <div className="branch-grid">
        <BranchMeter branch={0} />
        <BranchMeter branch={1} />
      </div>
      <div className="panel-foot">Trip above 3.00 A for 1.0 s</div>
    </section>
  );
}

export function SequencePanel() {
  const { monitor, telemetry } = useGrid();
  const sequence = monitor.sequence;
  const completed = sequence?.restore !== undefined ? 2 : sequence?.isolate !== undefined ? 1 : sequence ? 0 : -1;

  const stateTitle = monitor.restoredFeeder !== null
    ? `Branch ${monitor.restoredFeeder} feeder restored`
    : sequence
    ? `Branch ${sequence.branch + 1} ${sequence.restore !== undefined ? 'restored' : sequence.isolate !== undefined ? 'isolated' : 'confirming'}`
    : telemetry
      ? 'Monitoring'
      : 'Ready';

  const steps = [
    { label: 'Detect', time: sequence?.detect, caption: 'Overload' },
    { label: 'Isolate', time: sequence?.isolate, caption: 'Open feeder' },
    {
      label: 'Restore',
      time: sequence?.restore,
      caption: telemetry?.f1 && telemetry.f2 ? 'Tie disabled' : 'Engage tie',
    },
  ];

  return (
    <div className="sequence-bar" aria-label="Protection sequence">
      <div className="sequence-head">
        <span>Protection sequence</span>
        <strong>{stateTitle}</strong>
      </div>
      <ol className="sequence-steps">
        {steps.map(({ label, time, caption }, index) => (
          <li
            key={label}
            className={`seq-step ${completed === index ? 'active' : completed > index ? 'complete' : ''}`}
            aria-current={completed === index ? 'step' : undefined}
          >
            {index > 0 && <ArrowRight size={12} strokeWidth={1.5} className="seq-arrow" aria-hidden="true" />}
            <span className="seq-num" aria-hidden="true">{completed > index ? '✓' : index + 1}</span>
            <div className="seq-copy">
              <strong>{label}</strong>
              <span>{time !== undefined && sequence ? elapsedText(time - sequence.detect) : caption}</span>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
