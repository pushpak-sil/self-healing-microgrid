import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useGrid } from '../context/GridContext.tsx';
import { CONFIRM_MS, WINDOW_MS } from '../services/monitor.ts';
import { TRIP_LIMIT } from '../types/grid.ts';

const timeMark = (offset: number) => (offset === 0 ? 'Now' : '−' + Number((Math.abs(offset) / 1000).toFixed(0)) + 's');

export function Oscilloscope() {
  const { samples, connection, monitor, now } = useGrid();
  const hasSamples = samples.length > 0;
  const end = connection.kind === 'replay' ? now : samples.at(-1)?.timestamp ?? 0;
  const points = useMemo(
    () => (hasSamples ? samples.map((sample) => ({ ...sample, offset: sample.timestamp - end })) : []),
    [samples, end, hasSamples],
  );
  const active = connection.kind === 'connected' || connection.kind === 'demo' || connection.kind === 'replay';
  const recent = hasSamples ? monitor.windows.filter((item) => item.end >= end - WINDOW_MS && item.start <= end) : [];
  const pending = hasSamples
    ? monitor.pending.flatMap((start, branch) => (start !== null && start <= end
      ? [{ branch, start, end: Math.min(start + CONFIRM_MS, end), trip: false }] : []))
    : [];

  return (
    <section className="panel scope-panel" aria-labelledby="scope-title">
      <div className="panel-head">
        <h2 id="scope-title">Current history</h2>
        <span className="panel-meta">Last 60 s</span>
      </div>

      <div className="chart-legend-bar">
        <span><i className="legend-line i1" />I1</span>
        <span><i className="legend-line i2" />I2</span>
        <span><i className="legend-line trip" />3.00 A trip</span>
        <span><i className="legend-box" />Confirmation</span>
      </div>

      <div className="chart-wrap">
        <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 360, height: 220 }}>
          <LineChart data={points} margin={{ top: 8, right: 14, bottom: 2, left: -4 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 4" />
            <XAxis
              type="number"
              dataKey="offset"
              domain={[-WINDOW_MS, 0]}
              allowDataOverflow
              ticks={[-60_000, -45_000, -30_000, -15_000, 0]}
              tickFormatter={timeMark}
              tick={{ fill: 'var(--text-muted)', fontSize: 10 }}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              type="number"
              domain={[0, 5.5]}
              allowDataOverflow
              ticks={[0, 1.5, 3, 4.5, 5.5]}
              tickFormatter={(value: number) => `${value.toFixed(1)}A`}
              tick={{ fill: 'var(--text-muted)', fontSize: 10 }}
              tickLine={false}
              axisLine={false}
              width={40}
            />
            {[...recent, ...pending].filter((window) => window.start < window.end).map((window) => (
              <ReferenceArea
                key={window.branch + ':' + window.start}
                x1={Math.max(-WINDOW_MS, window.start - end)}
                x2={Math.min(0, window.end - end, window.start - end + CONFIRM_MS)}
                fill="var(--tone-caution)"
                fillOpacity={0.18}
                strokeOpacity={0}
                ifOverflow="hidden"
              />
            ))}
            {recent.filter((point) => point.trip && point.end <= end).map((point) => (
              <ReferenceLine
                key={'trip:' + point.branch + ':' + point.end}
                x={point.end - end}
                stroke="var(--tone-danger)"
                strokeDasharray="3 3"
              />
            ))}
            {hasSamples && (
              <Tooltip
                labelFormatter={(offset) => timeMark(Number(offset))}
                formatter={(value, name) => [`${Number(value).toFixed(2)} A`, name]}
                contentStyle={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)', borderRadius: 6, color: 'var(--text-primary)', fontSize: 11 }}
              />
            )}
            <ReferenceLine y={TRIP_LIMIT} stroke="var(--tone-danger)" strokeWidth={1.3} strokeDasharray="5 4" />
            <Line type="stepAfter" dataKey="b1" name="I1" stroke="var(--chart-i1)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="stepAfter" dataKey="b2" name="I2" stroke="var(--chart-i2)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
        {!hasSamples && (
          <p className="chart-empty">{active ? 'Waiting for samples…' : 'Connect Bluetooth or start Demo Mode'}</p>
        )}
      </div>

      <div className="panel-foot">Last reported values held between updates</div>
    </section>
  );
}
