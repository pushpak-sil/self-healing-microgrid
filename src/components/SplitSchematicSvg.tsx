import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { describeCircuit, lcdLines } from '../services/monitor.ts';
import { thermalWireColor, type SolvedCircuitPhysics } from '../services/mnaSolver.ts';
import type { Connection, GridTelemetry } from '../types/grid.ts';
import {
  GroundSymbol,
  PowerFlag5V,
  Terminal,
  UART_COMMAND_SIGNAL,
  Wire,
  type InspectorData,
  type NetGroupId,
  type NetTone,
} from './CircuitStage.tsx';

interface SplitSchematicProps {
  expanded: boolean;
  telemetry: GridTelemetry | null;
  connection: Connection;
  physics: SolvedCircuitPhysics;
  probeMode: boolean;
  activeData: InspectorData | null;
  activeNet?: NetGroupId;
  sparkKeys: [number, number];
  hoverComp: (id: string) => {
    onPointerEnter: (e: ReactPointerEvent) => void;
    onPointerLeave: () => void;
    onFocus: () => void;
    onClick: (e: React.MouseEvent) => void;
    onKeyDown: (e: ReactKeyboardEvent) => void;
  };
  inspect: (data: InspectorData, isPin: boolean) => void;
  scheduleLeave: () => void;
}

export function SplitSchematicSvg({
  expanded,
  telemetry,
  connection,
  physics,
  probeMode,
  activeData,
  activeNet,
  sparkKeys,
  hoverComp,
  inspect,
  scheduleLeave,
}: SplitSchematicProps) {
  const circuit = telemetry ? describeCircuit(telemetry) : null;
  const backup = circuit?.backup ?? null;
  const k1Closed = circuit?.relays[0];
  const k2Closed = circuit?.relays[1];
  const k3Closed = circuit?.relays[2];
  const lp1Lit = Boolean(circuit?.lamps[0]);
  const lp2Lit = Boolean(circuit?.lamps[1]);
  const b1 = telemetry?.b1 ?? 0;
  const b2 = telemetry?.b2 ?? 0;
  const [lcd1, lcd2] = lcdLines(telemetry);

  const hasTelemetry = Boolean(telemetry);
  const branch1ThermalStroke = k1Closed ? thermalWireColor('', physics.branch1Thermal) : '';
  const branch2ThermalStroke = k2Closed ? thermalWireColor('', physics.branch2Thermal) : '';
  const vbTone: NetTone = hasTelemetry ? 'vb' : 'off';
  const v5Tone: NetTone = hasTelemetry ? '5v' : 'off';
  const sigTone: NetTone = hasTelemetry ? 'signal' : 'off';

  const load1Tone: NetTone = !hasTelemetry ? 'off' : k1Closed ? 'vb' : 'fault';
  const load1AfterNodeTone: NetTone = !hasTelemetry ? 'off' : backup === 1 ? 'backup' : k1Closed ? 'vb' : 'fault';
  const load2Tone: NetTone = !hasTelemetry ? 'off' : k2Closed ? 'vb' : 'fault';
  const load2AfterNodeTone: NetTone = !hasTelemetry ? 'off' : backup === 2 ? 'backup' : k2Closed ? 'vb' : 'fault';
  const tieTone: NetTone = backup ? 'backup' : 'off';

  return (
    <svg
      className={`circuit-svg${probeMode ? ' is-probe-cursor' : ''}`}
      viewBox="0 0 1168 644"
      preserveAspectRatio={expanded ? 'xMinYMid meet' : 'xMidYMid meet'}
      role="group"
      aria-label="Split Power and Control self-healing microgrid circuit schematic"
    >
      {/* ================= SECTION HEADERS & DIVIDER RULE ================= */}
      <text className="sch-sub" x="28" y="16" style={{ fontWeight: 600, letterSpacing: '0.02em' }}>
        11.1 V power &amp; lamp feeds
      </text>
      <text
        className="sch-sub"
        x="1140"
        y="16"
        textAnchor="end"
        style={{
          fontWeight: 600,
          fill: !hasTelemetry ? 'var(--cad-muted)' : telemetry?.f1 && telemetry?.f2 ? 'var(--net-fault)' : backup ? 'var(--net-backup)' : 'var(--net-5v)',
        }}
      >
        {!hasTelemetry
          ? 'Standby: SW1 open — 0.00 A'
          : telemetry?.f1 && telemetry?.f2
            ? 'Dual fault: K1 & K2 tripped — all loads 0.00 A'
            : backup === 1
              ? 'Backup path: +VB → K2 → Node 2 → K3 Tie → LP1 (K1 isolated 0 A)'
              : backup === 2
                ? 'Backup path: +VB → K1 → Node 1 → K3 Tie → LP2 (K2 isolated 0 A)'
                : 'Normal flow: +VB → K1 → LP1 & K2 → LP2 (K3 open)'}
      </text>

      <line x1="24" y1="354" x2="1144" y2="354" stroke="var(--cad-divider)" strokeWidth="1.2" strokeDasharray="4 4" />
      <text className="sch-sub" x="28" y="370" style={{ fontWeight: 600, letterSpacing: '0.02em' }}>
        Control &amp; telemetry · 5 V logic
      </text>
      <text className="sch-sub" x="1140" y="370" textAnchor="end">
        All +5 V flags share U1 OUT+ · All GND flags share common 0 V return
      </text>

      {/* ================= 1. TOP +VB 11.1 V POWER BUSBAR (STOP PULSES INTO TRIPPED BREAKERS) ================= */}
      <Wire d="M68 78V50H140" tone="vb" net="vb" flow={hasTelemetry} current={1.6} highlighted={activeNet === 'vb'} />
      <Wire d="M208 50H644" tone={vbTone} net="vb" flow={hasTelemetry} current={1.6} highlighted={activeNet === 'vb'} />
      <Wire d="M644 50H1058V108" tone={!hasTelemetry ? 'off' : k2Closed ? 'vb' : 'fault'} net="vb" flow={Boolean(k2Closed)} current={b2} highlighted={activeNet === 'vb'} />
      <Wire d="M280 50V88" tone={vbTone} net="vb" flow={hasTelemetry} current={1.6} highlighted={activeNet === 'vb'} />
      <Wire d="M396 50V382" tone={vbTone} net="vb" flow={hasTelemetry} current={1.4} highlighted={activeNet === 'vb'} />
      <Wire d="M644 50V108" tone={!hasTelemetry ? 'off' : k1Closed ? 'vb' : 'fault'} net="vb" flow={Boolean(k1Closed)} current={b1} highlighted={activeNet === 'vb'} />

      {[[280, 50], [396, 50], [644, 50]].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="3.6" fill={hasTelemetry ? 'var(--net-vb)' : 'var(--net-off)'} />
      ))}

      <text className="sch-rail-tag net-vb" x="610" y="37" textAnchor="middle" style={{ opacity: hasTelemetry ? 1 : 0.45 }}>
        +VB · 11.1 V ({hasTelemetry ? 'ENERGIZED BUS' : 'SWITCH OPEN — OFF'})
      </text>

      {/* ================= 2. LOAD FEEDERS & HORIZONTAL K3 TIE BRIDGE ================= */}
      <g style={branch1ThermalStroke ? { color: branch1ThermalStroke } : undefined}>
        <Wire d="M644 164V226" tone={load1Tone} net="load1" flow={Boolean(k1Closed)} current={b1} highlighted={activeNet === 'load1'} />
      </g>
      <Wire d="M644 226V250" tone={load1AfterNodeTone} net={backup === 1 ? 'tie' : 'load1'} flow={lp1Lit} current={backup === 1 ? b2 : b1} highlighted={activeNet === 'load1' || activeNet === 'tie'} />

      <g style={branch2ThermalStroke ? { color: branch2ThermalStroke } : undefined}>
        <Wire d="M1058 164V226" tone={load2Tone} net="load2" flow={Boolean(k2Closed)} current={b2} highlighted={activeNet === 'load2'} />
      </g>
      <Wire d="M1058 226V250" tone={load2AfterNodeTone} net={backup === 2 ? 'tie' : 'load2'} flow={lp2Lit} current={backup === 2 ? b1 : b2} highlighted={activeNet === 'load2' || activeNet === 'tie'} />

      <Wire
        d={backup === 1 ? 'M1058 226H878 M810 226H644' : 'M644 226H810 M878 226H1058'}
        tone={tieTone}
        net="tie"
        flow={Boolean(backup)}
        current={backup === 1 ? b2 : b1}
        highlighted={activeNet === 'tie'}
      />

      {/* Directional Power Arrows on Top Feeds */}
      {k1Closed && <polygon points="639,206 644,216 649,206" fill="var(--net-vb)" />}
      {k2Closed && <polygon points="1053,206 1058,216 1063,206" fill="var(--net-vb)" />}
      {backup === 1 && <polygon points="730,221 720,226 730,231" fill="var(--net-backup)" />}
      {backup === 2 && <polygon points="956,221 966,226 956,231" fill="var(--net-backup)" />}

      {/* Branch Current Readout / Isolation Pills on Vertical Feeder Drops */}
      {hasTelemetry && (
        <g>
          <rect x="654" y="178" width="64" height="19" rx="4" fill="var(--cad-box)" stroke={k1Closed ? 'var(--net-vb)' : 'var(--net-fault)'} strokeWidth="1.2" />
          <text x="686" y="191" textAnchor="middle" fontFamily="var(--sans)" fontSize="9.5" fontWeight="700" fill={k1Closed ? 'var(--net-vb)' : 'var(--net-fault)'}>
            {k1Closed ? `${b1.toFixed(2)} A` : 'OPEN · 0 A'}
          </text>

          <rect x="984" y="178" width="64" height="19" rx="4" fill="var(--cad-box)" stroke={k2Closed ? 'var(--net-vb)' : 'var(--net-fault)'} strokeWidth="1.2" />
          <text x="1016" y="191" textAnchor="middle" fontFamily="var(--sans)" fontSize="9.5" fontWeight="700" fill={k2Closed ? 'var(--net-vb)' : 'var(--net-fault)'}>
            {k2Closed ? `${b2.toFixed(2)} A` : 'OPEN · 0 A'}
          </text>
        </g>
      )}

      {backup && (
        <g>
          <rect x="812" y="156" width="104" height="20" rx="4" fill="var(--cad-box)" stroke="var(--net-backup)" strokeWidth="1.4" />
          <text x="864" y="170" textAnchor="middle" className="sch-rail-tag net-backup" style={{ fontSize: '9.5px' }}>
            {backup === 1 ? '← BACKUP LP1' : 'BACKUP LP2 →'}
          </text>
        </g>
      )}

      {/* ================= 3. DISTRIBUTED +5 V & GND FLAGS ================= */}
      <PowerFlag5V x={344} y={120} dir="right" active={hasTelemetry} highlighted={activeNet === '5v'} />
      <GroundSymbol x={68} y={152} dir="down" highlighted={activeNet === 'gnd'} />
      <GroundSymbol x={280} y={160} dir="down" highlighted={activeNet === 'gnd'} />

      <PowerFlag5V x={458} y={114} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
      <GroundSymbol x={552} y={164} dir="down" highlighted={activeNet === 'gnd'} />

      <PowerFlag5V x={776} y={184} dir="up" active={hasTelemetry} highlighted={activeNet === '5v'} />
      <GroundSymbol x={866} y={280} dir="down" highlighted={activeNet === 'gnd'} />

      <PowerFlag5V x={872} y={114} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
      <GroundSymbol x={1000} y={164} dir="down" highlighted={activeNet === 'gnd'} />

      <GroundSymbol x={644} y={288} dir="down" highlighted={activeNet === 'gnd'} flow={lp1Lit} current={b1} />
      <GroundSymbol x={1058} y={288} dir="down" highlighted={activeNet === 'gnd'} flow={lp2Lit} current={b2} />

      <PowerFlag5V x={76} y={412} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
      <GroundSymbol x={76} y={444} dir="left" highlighted={activeNet === 'gnd'} />
      <PowerFlag5V x={76} y={512} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
      <GroundSymbol x={76} y={544} dir="left" highlighted={activeNet === 'gnd'} />

      <GroundSymbol x={443} y={612} dir="down" highlighted={activeNet === 'gnd'} />
      <PowerFlag5V x={733} y={424} dir="up" active={hasTelemetry} highlighted={activeNet === '5v'} />
      <Wire d="M826 460H846" tone="gnd" net="gnd" highlighted={activeNet === 'gnd'} />
      <GroundSymbol x={846} y={460} dir="down" highlighted={activeNet === 'gnd'} />

      <PowerFlag5V x={968} y={434} dir="up" active={hasTelemetry} highlighted={activeNet === '5v'} />
      <GroundSymbol x={1010} y={552} dir="down" highlighted={activeNet === 'gnd'} />

      {/* ================= 4. ZERO-CROSSING NESTED CONTROL & TELEMETRY WIRES ================= */}
      {/* Potentiometer Analog Inputs */}
      <Wire d="M252 436H340" tone={sigTone} net="rv1" highlighted={activeNet === 'rv1'} />
      <Wire d="M252 526H340" tone={sigTone} net="rv2" highlighted={activeNet === 'rv2'} />

      {/* Unused external reset pin */}
      <line x1="316" y1="586" x2="340" y2="586" stroke="var(--net-off)" strokeWidth="1.6" strokeDasharray="3 3" />
      <path d="M308 582l7 8m0-8l-7 8" stroke="var(--net-fault)" strokeWidth="1.5" />
      <text className="sch-sub" x="302" y="589" textAnchor="end" style={{ fontSize: '9.5px' }}>N/C (No ext switch)</text>

      {/* Relay Nested Control Bus (Zero Crossings Across Divider) */}
      <Wire d="M546 414H564V176H496V164" tone={!hasTelemetry ? 'off' : k1Closed ? '5v' : 'fault'} net="d4" highlighted={activeNet === 'd4'} />
      <Wire d="M546 440H578V324H820V280" tone={!hasTelemetry ? 'off' : k3Closed ? 'backup' : 'signal'} net="d6" highlighted={activeNet === 'd6'} />
      <Wire d="M546 466H592V338H954V164" tone={!hasTelemetry ? 'off' : k2Closed ? '5v' : 'fault'} net="d5" highlighted={activeNet === 'd5'} />

      {/* I2C LCD Lines */}
      <Wire d="M546 492H640 M546 518H640" tone={sigTone} net="i2c" highlighted={activeNet === 'i2c'} />

      {/* UART command and telemetry wires */}
      <Wire d="M916 486H854V554H546" tone={sigTone} net="uart" highlighted={activeNet === 'uart'} />
      <Wire d="M546 584H868V504H916" tone={sigTone} net="uart" highlighted={activeNet === 'uart'} />

      {/* ================= 5. TOP ZONE COMPONENTS (BT1, SW1, U1, K1, K3, K2, LP1, LP2) ================= */}
      {/* BT1 Battery Pack */}
      <g className={`sch-interactive${activeData?.id === 'BT1' ? ' is-active' : ''}`} data-component="BT1" role="button" tabIndex={0} aria-label="BT1 Battery Pack" {...hoverComp('BT1')}>
        <rect className="sch-box" x="28" y="78" width="122" height="74" rx="7" />
        <rect className="sch-card-head" x="29" y="79" width="120" height="22" rx="6" />
        <line className="sch-card-divider" x1="28" y1="101" x2="150" y2="101" />
        <text className="sch-id" x="37" y="94">BT1</text>
        <text className="sch-badge-text" x="142" y="94" textAnchor="end" fill="var(--net-vb)">11.1 V</text>

        <line className="sch-sym" x1="42" y1="113" x2="68" y2="113" strokeWidth="2" />
        <line className="sch-sym" x1="48" y1="121" x2="62" y2="121" strokeWidth="3.2" />
        <line className="sch-sym" x1="42" y1="129" x2="68" y2="129" strokeWidth="2" />
        <line className="sch-sym" x1="48" y1="137" x2="62" y2="137" strokeWidth="3.2" />
        <text className="sch-pin-label" x="76" y="118" fill="var(--net-vb)">+</text>
        <text className="sch-pin-label" x="76" y="143">−</text>
        <text className="sch-title" x="88" y="121">3×18650</text>
        <text className="sch-sub" x="88" y="138">1200 mAh</text>
      </g>

      {/* SW1 Rocker Switch */}
      <g className={`sch-interactive${activeData?.id === 'SW1' ? ' is-active' : ''}`} data-component="SW1" role="button" tabIndex={0} aria-label="SW1 Main Rocker Switch" {...hoverComp('SW1')}>
        <rect className="sch-box" x="134" y="39" width="80" height="22" rx="5" />
        <line
          x1="142"
          y1="50"
          x2={hasTelemetry ? '206' : '200'}
          y2={hasTelemetry ? '50' : '35'}
          stroke={hasTelemetry ? 'var(--net-vb)' : 'var(--cad-muted)'}
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <text className="sch-pin-label" x="174" y="32" textAnchor="middle" style={{ fill: hasTelemetry ? 'var(--net-vb)' : 'var(--cad-muted)' }}>
          {hasTelemetry ? 'SW1 · ON' : 'SW1 · OFF'}
        </text>
      </g>

      {/* U1 LM2596 Buck Converter */}
      <g className={`sch-interactive${activeData?.id === 'U1' ? ' is-active' : ''}`} data-component="U1" role="button" tabIndex={0} aria-label="U1 LM2596 Buck Converter" {...hoverComp('U1')}>
        <rect className="sch-box" x="218" y="88" width="126" height="72" rx="7" />
        <rect className="sch-card-head" x="219" y="89" width="124" height="21" rx="6" />
        <line className="sch-card-divider" x1="218" y1="110" x2="344" y2="110" />
        <text className="sch-id" x="226" y="103">U1 · LM2596</text>
        <text className="sch-badge-text" x="337" y="103" textAnchor="end" fill={hasTelemetry ? 'var(--net-5v)' : 'var(--cad-muted)'}>
          {hasTelemetry ? '5V' : 'OFF'}
        </text>
        <text className="sch-pin-label" x="280" y="121" textAnchor="middle" style={{ fontSize: '9px' }}>IN+</text>
        <text className="sch-pin-label" x="338" y="123" textAnchor="end" style={{ fontSize: '9px' }}>OUT+</text>
        <path className="sch-sym" d="M228 133q5 -7 10 0q5 -7 10 0q5 -7 10 0" />
        <text className="sch-title" x="266" y="137">5.0 V · 3 A</text>
        <text className="sch-sub" x="280" y="153" textAnchor="middle">Shared GND</text>
      </g>

      {/* K1 & K2 Horizontal Branch Breaker Pair */}
      {([
        { id: 'K1', branch: 1, x: 458, closed: k1Closed, pin: 'D4', sparkKey: sparkKeys[0], amps: b1 },
        { id: 'K2', branch: 2, x: 872, closed: k2Closed, pin: 'D5', sparkKey: sparkKeys[1], amps: b2 },
      ] as const).map(({ id, branch, x, closed, pin, sparkKey, amps }) => {
        const stateClass = closed === true ? 'is-closed' : closed === false ? 'is-tripped' : '';
        const statusText = closed === true ? 'CLOSED' : closed === false ? 'TRIPPED' : 'STANDBY';
        const statusColor = closed === true ? 'var(--net-5v)' : closed === false ? 'var(--net-fault)' : 'var(--cad-muted)';
        const coilColor = closed === true ? 'var(--net-5v)' : closed === false ? 'var(--net-fault)' : 'var(--net-off-ink)';
        const contactX = x + 186;
        const ncX = x + 216;
        const inX = branch === 1 ? 496 : 954;
        const gndX = branch === 1 ? 552 : 1000;
        const duration = Math.max(0.32, 1.3 - Math.min(5, Math.max(0, amps)) / 5) + 's';

        return (
          <g key={id} className={`sch-interactive sch-relay ${stateClass}${activeData?.id === id ? ' is-active' : ''}`}
            data-component={id} role="button" tabIndex={0} aria-label={`${id} Branch ${branch} Breaker`} {...hoverComp(id)}>
            <rect className="sch-box" x={x} y="74" width="236" height="90" rx="7" />
            <rect className="sch-card-head" x={x + 1} y="75" width="234" height="22" rx="6" />
            <line className="sch-card-divider" x1={x} y1="97" x2={x + 236} y2="97" />

            <text className="sch-id" x={x + 10} y="90">{id}</text>
            <text className="sch-badge-text" x={x + 226} y="90" textAnchor="end" fill={statusColor}>{statusText}</text>

            <text className="sch-pin-label" x={x + 8} y="117">VCC</text>
            <text className="sch-pin-label" x={inX} y="158" textAnchor="middle">IN</text>
            <text className="sch-pin-label" x={gndX} y="158" textAnchor="middle">GND</text>

            <rect x={x + 38} y="106" width="14" height="26" rx="3" fill="var(--cad-bg)" stroke={coilColor} strokeWidth="1.5" />
            <path d={`M${x + 40} 113h10 M${x + 40} 119h10 M${x + 40} 125h10`} stroke={coilColor} strokeWidth="1.5" />
            <circle cx={x + 62} cy="113" r="2.6" fill={hasTelemetry ? 'var(--net-5v)' : 'var(--cad-divider)'} />
            <circle cx={x + 71} cy="113" r="2.6" fill={closed === true ? 'var(--net-vb)' : closed === false ? 'var(--net-fault)' : 'var(--cad-divider)'} />
            <text className="sch-sub" x={x + 81} y="116">Board #{branch}</text>
            <text className="sch-sub" x={x + 62} y="132">{closed === undefined ? `${pin}: —` : closed ? `${pin}: LOW` : `${pin}: HIGH`}</text>
            <line x1={x + 128} y1="125" x2={contactX - 10} y2="125" stroke={coilColor} strokeWidth="1.1" strokeDasharray="2 3" opacity="0.55" />

            {/* Top-down power contact: NO (top) -> COM (bottom -> Node 1/2) */}
            <text className="sch-pin-label" x={contactX - 10} y="111" textAnchor="end">NO</text>
            <text className="sch-pin-label" x={ncX} y="123" textAnchor="middle">NC ×</text>
            <text className="sch-pin-label" x={contactX - 10} y="147" textAnchor="end">COM</text>

            <circle cx={contactX} cy="108" r="2.4" fill={hasTelemetry ? 'var(--net-vb)' : 'var(--net-off)'} />
            <circle cx={ncX} cy="108" r="2" fill="var(--net-off)" />
            <line x1={contactX} y1="144" x2={contactX} y2="164" stroke={closed ? 'var(--net-vb)' : 'var(--net-off)'} strokeWidth="2.4" />
            <path
              className={`relay-arm ${closed === true ? 'closed' : closed === false ? 'open' : 'standby'}`}
              style={{ transformOrigin: `${contactX}px 144px`, transform: `rotate(${closed === true ? '0deg' : '38deg'})` }}
              d={`M${contactX} 144V108`}
            />
            {closed === true && (
              <path d={`M${contactX} 108V144`} className="wire-flow" style={{ animationDuration: duration }} />
            )}
            {sparkKey > 0 && closed === false && (
              <g key={sparkKey} className="trip-spark">
                <path d={`M${contactX} 108l-6 -6m9 -1l2 -8m6 9l7 -4`} />
              </g>
            )}
          </g>
        );
      })}

      {/* K3 Backup Tie Relay (Horizontally Bridging Node 1 and Node 2) */}
      <g className={`sch-interactive sch-relay ${k3Closed ? 'is-tie-on' : ''}${activeData?.id === 'K3' ? ' is-active' : ''}`}
        data-component="K3" role="button" tabIndex={0} aria-label="K3 Backup Tie Relay" {...hoverComp('K3')}>
        <rect className="sch-box" x="754" y="184" width="180" height="96" rx="7" />
        <rect className="sch-card-head" x="755" y="185" width="178" height="22" rx="6" />
        <line className="sch-card-divider" x1="754" y1="207" x2="934" y2="207" />

        <text className="sch-id" x="764" y="200">K3 · TIE</text>
        <text className="sch-badge-text" x="924" y="200" textAnchor="end" fill={k3Closed ? 'var(--net-backup)' : 'var(--cad-muted)'}>
          {k3Closed ? 'TIE CLOSED' : hasTelemetry ? 'OPEN' : 'STANDBY'}
        </text>

        {/* Horizontal Bridge Contacts (COM 810 -> NO 878) */}
        <text className="sch-pin-label" x="782" y="220" textAnchor="middle">COM</text>
        <text className="sch-pin-label" x="902" y="220" textAnchor="middle">NO</text>
        <text className="sch-pin-label" x="902" y="250" textAnchor="middle">NC ×</text>

        <line x1="754" y1="226" x2="810" y2="226" stroke={backup ? 'var(--net-backup)' : 'var(--net-off)'} strokeWidth="2.4" />
        <line x1="878" y1="226" x2="934" y2="226" stroke={backup ? 'var(--net-backup)' : 'var(--net-off)'} strokeWidth="2.4" />
        <circle cx="878" cy="226" r="2.4" fill={backup ? 'var(--net-backup)' : 'var(--net-off)'} />
        <circle cx="878" cy="245" r="2" fill="var(--net-off)" />
        <path
          className={`relay-arm ${k3Closed ? 'tie-closed' : 'tie-open'}`}
          style={{ transformOrigin: '810px 226px', transform: `rotate(${k3Closed ? '0deg' : '15deg'})` }}
          d="M810 226H878"
        />

        <circle cx="765" cy="260" r="2.6" fill={hasTelemetry ? 'var(--net-5v)' : 'var(--cad-divider)'} />
        <circle cx="774" cy="260" r="2.6" fill={k3Closed ? 'var(--net-backup)' : 'var(--cad-divider)'} />
        <text className="sch-sub" x="784" y="263">{k3Closed === undefined ? 'D6: —' : k3Closed ? 'D6: LOW' : 'D6: HIGH'}</text>
        <text className="sch-pin-label" x="820" y="275" textAnchor="middle" style={{ fontSize: '9px' }}>IN</text>
        <text className="sch-pin-label" x="866" y="275" textAnchor="middle" style={{ fontSize: '9px' }}>GND</text>
      </g>

      {/* LP1 & LP2 Classic Lamp Symbols Below Nodes */}
      {[1, 2].map((branch) => {
        const id = `LP${branch}`;
        const cx = branch === 1 ? 644 : 1058;
        const lit = branch === 1 ? lp1Lit : lp2Lit;
        const viaBackup = backup === branch;
        const statusColor = viaBackup ? 'var(--net-backup)' : lit ? 'var(--net-vb)' : 'var(--cad-muted)';
        const statusLabel = !hasTelemetry ? '12 V' : viaBackup ? 'BACKUP' : lit ? 'PRIMARY' : 'OFF';

        return (
          <g key={id} className={`sch-interactive${activeData?.id === id ? ' is-active' : ''}`}
            data-component={id} role="button" tabIndex={0} aria-label={`${id} Branch ${branch} Lamp`} {...hoverComp(id)}>
            <circle cx={cx} cy="270" r="24" fill="transparent" />
            <circle cx={cx} cy="270" r="18" className={`lamp-circle ${viaBackup ? 'backup-lit' : lit ? 'lit' : ''}`} />
            <path d={`M${cx - 10} 260l20 20 M${cx + 10} 260l-20 20`} stroke={lit ? '#92400e' : 'var(--cad-muted)'} strokeWidth="1.6" />
            <text className="sch-id" x={cx + 26} y="267">{id}</text>
            <text className="sch-badge-text" x={cx + 26} y="281" fill={statusColor}>{statusLabel}</text>
          </g>
        );
      })}

      {/* ================= 6. BOTTOM ZONE COMPONENTS (RV1, RV2, U2, LCD1, R1/R2, HC-05) ================= */}
      {/* RV1 & RV2 Potentiometers */}
      {[0, 1].map((idx) => {
        const id = idx === 0 ? 'RV1' : 'RV2';
        const y = idx === 0 ? 396 : 488;
        const amps = idx === 0 ? telemetry?.b1 : telemetry?.b2;
        const over = amps !== undefined && amps > 3;
        const angle = -130 + 52 * (amps ?? 0);
        return (
          <g key={id} className={`sch-interactive${activeData?.id === id ? ' is-active' : ''}`} data-component={id} role="button" tabIndex={0} aria-label={`Branch ${idx + 1} potentiometer`} {...hoverComp(id)}>
            <rect className="sch-box" x="76" y={y} width="176" height="76" rx="7" />
            <rect className="sch-card-head" x="77" y={y + 1} width="174" height="21" rx="6" />
            <line className="sch-card-divider" x1="76" y1={y + 22} x2="252" y2={y + 22} />
            <text className="sch-id" x="85" y={y + 15}>POT {idx + 1}</text>
            <text className="sch-badge-text" x="243" y={y + 15} textAnchor="end" fill="var(--cad-muted)">10 kΩ</text>

            <text className="sch-title" x="85" y={y + 39}>Branch {idx + 1}</text>
            <text className="sch-sub" x="85" y={y + 55} style={{ fill: over ? 'var(--net-fault)' : amps !== undefined ? 'var(--cad-ink)' : undefined, fontWeight: 700 }}>
              {amps === undefined ? '0–5.00 A' : `${amps.toFixed(2)} A`}
            </text>
            <text className="sch-pin-label" x="85" y={y + 68}>0–5 V → A{idx}</text>

            <circle className="pot-dial" cx="228" cy={y + 49} r="12.5" />
            <path d={`M ${228 + 12.5 * Math.cos((-90 + 26) * Math.PI / 180)} ${y + 49 + 12.5 * Math.sin((-90 + 26) * Math.PI / 180)} A 12.5 12.5 0 0 1 ${228 + 12.5 * Math.cos((-90 + 130) * Math.PI / 180)} ${y + 49 + 12.5 * Math.sin((-90 + 130) * Math.PI / 180)}`}
              fill="none" stroke="var(--net-fault)" strokeWidth="2.1" opacity={hasTelemetry ? 0.85 : 0.22} />
            <path className="pot-needle" d={`M228 ${y + 49}v-8`} style={{ stroke: hasTelemetry ? 'var(--net-signal)' : 'var(--net-off)', strokeWidth: 2 }} transform={`rotate(${angle} 228 ${y + 49})`} />
            <circle cx="228" cy={y + 49} r="2.2" fill={hasTelemetry ? 'var(--cad-ink)' : 'var(--cad-muted)'} />
          </g>
        );
      })}

      {/* U2 Arduino Uno Controller */}
      <g className={`sch-interactive${activeData?.id === 'U2' ? ' is-active' : ''}`} data-component="U2" role="button" tabIndex={0} aria-label="U2 Arduino Uno" {...hoverComp('U2')}>
        <rect className="sch-box" x="340" y="382" width="206" height="230" rx="8" />
        <rect className="sch-card-head" x="341" y="383" width="204" height="22" rx="7" />
        <line className="sch-card-divider" x1="340" y1="405" x2="546" y2="405" />

        <text className="sch-id" x="350" y="398">U2 · ARDUINO UNO</text>
        <text className="sch-badge-text" x="537" y="398" textAnchor="end" fill="var(--net-signal)">5V LOGIC</text>

        <text className="sch-pin-label" x="396" y="418" textAnchor="middle">VIN</text>

        <text className="sch-title" x="443" y="452" textAnchor="middle">ATmega328P</text>
        <rect x="421" y="462" width="44" height="84" rx="4" fill="var(--cad-box-subtle)" stroke="var(--cad-stroke)" strokeWidth="1.2" />
        {[0, 1, 2, 3, 4].map((pinIdx) => (
          <g key={pinIdx}>
            <rect x="416" y={471 + pinIdx * 14} width="5" height="4" fill="var(--cad-muted)" />
            <rect x="465" y={471 + pinIdx * 14} width="5" height="4" fill="var(--cad-muted)" />
          </g>
        ))}
        <text x="443" y="504" textAnchor="middle" fill="var(--cad-muted)" fontFamily="var(--sans)" fontSize="8" fontWeight="600" letterSpacing="0.06em" transform="rotate(-90 443 504)">ATMEGA328P</text>

        <circle cx="422" cy="568" r="3.4" fill={hasTelemetry ? 'var(--net-5v)' : 'var(--cad-divider)'} />
        <text className="sch-pin-label" x="414" y="571" textAnchor="end" style={{ fontSize: '9px' }}>ON</text>
        <circle cx="468" cy="568" r="3.4" fill={hasTelemetry ? 'var(--net-backup)' : 'var(--cad-divider)'} />
        <text className="sch-pin-label" x="460" y="571" textAnchor="end" style={{ fontSize: '9px' }}>TX</text>

        <text className="sch-pin-label" x="443" y="604" textAnchor="middle">GND</text>

        <text className="sch-pin-label" x="348" y="440">A0</text>
        <text className="sch-pin-label" x="348" y="530">A1</text>
        <text className="sch-pin-label" x="348" y="590">D2 RST</text>

        <text className="sch-pin-label" x="537" y="418" textAnchor="end">D4 (K1)</text>
        <text className="sch-pin-label" x="537" y="444" textAnchor="end">D6 (K3)</text>
        <text className="sch-pin-label" x="537" y="470" textAnchor="end">D5 (K2)</text>
        <text className="sch-pin-label" x="537" y="496" textAnchor="end">A4 SDA</text>
        <text className="sch-pin-label" x="537" y="522" textAnchor="end">A5 SCL</text>
        <text className="sch-pin-label" x="537" y="558" textAnchor="end">D10 (RX)</text>
        <text className="sch-pin-label" x="537" y="588" textAnchor="end">D11 TX</text>
      </g>

      {/* U2 On-Board Physical Reset Pushbutton (Cleanly Centered in Top Header Bay) */}
      <g className={`sch-interactive${activeData?.id === 'U2.RST' ? ' is-active' : ''}`} data-component="U2.RST" role="button" tabIndex={0} aria-label="Arduino On-Board Reset Pushbutton" {...hoverComp('U2.RST')}>
        <rect className="sch-box" x="424" y="411" width="28" height="18" rx="4" />
        <circle cx="438" cy="420" r="4.2" fill="#e2e8f0" stroke="#475569" strokeWidth="1.2" />
        <text className="sch-sub" x="457" y="423" style={{ fontSize: '8.5px', fontWeight: 600 }}>RST</text>
      </g>

      {/* LCD1 16x2 I2C Display */}
      <g className={`sch-interactive${activeData?.id === 'LCD1' ? ' is-active' : ''}`} data-component="LCD1" role="button" tabIndex={0} aria-label="LCD1 16x2 I2C Display" {...hoverComp('LCD1')}>
        <rect className="sch-box" x="640" y="424" width="186" height="106" rx="7" />
        <rect className="sch-card-head" x="641" y="425" width="184" height="22" rx="6" />
        <line className="sch-card-divider" x1="640" y1="447" x2="826" y2="447" />
        <text className="sch-id" x="649" y="440">LCD1 · 16×2 I²C</text>
        <text className="sch-badge-text" x="817" y="440" textAnchor="end" fill={hasTelemetry ? 'var(--net-signal)' : 'var(--cad-muted)'}>0x27</text>

        <rect
          x="650"
          y="454"
          width="142"
          height="58"
          rx="4.5"
          fill={hasTelemetry ? '#0b2566' : 'var(--cad-box-subtle)'}
          stroke={hasTelemetry ? '#3b82f6' : 'var(--cad-stroke)'}
          strokeWidth="1.5"
        />
        <rect x="653" y="457" width="136" height="52" rx="3" fill="none" stroke={hasTelemetry ? 'rgba(186, 230, 253, 0.22)' : 'transparent'} strokeWidth="0.9" />
        <text x="658" y="478" fill={hasTelemetry ? '#e0f2fe' : 'var(--cad-muted)'} fontFamily="var(--mono)" fontSize="10" fontWeight="600">
          {hasTelemetry ? lcd1.slice(0, 16) : 'LCD UNPOWERED'}
        </text>
        <text x="658" y="498" fill={hasTelemetry ? '#e0f2fe' : 'var(--cad-muted)'} fontFamily="var(--mono)" fontSize="10" fontWeight="600">
          {hasTelemetry ? lcd2.slice(0, 16) : 'SWITCH SW1 OFF'}
        </text>
        <text className="sch-pin-label" x="648" y="523" style={{ fontSize: '8.5px' }}>SDA / SCL</text>
        <text className="sch-pin-label" x="820" y="463" textAnchor="end" style={{ fontSize: '8.5px' }}>GND</text>
        <circle cx="646" cy="521" r="1.6" fill="var(--cad-muted)" opacity="0.55" />
        <circle cx="819" cy="521" r="1.6" fill="var(--cad-muted)" opacity="0.55" />
      </g>

      {/* HC-05 Bluetooth Module (6-Pin Header + N/C Markers + RF Waves) */}
      <g className={`sch-interactive${activeData?.id === 'HC-05' ? ' is-active' : ''}`} data-component="HC-05" role="button" tabIndex={0} aria-label="HC-05 Bluetooth Module" {...hoverComp('HC-05')}>
        <rect className="sch-box" x="916" y="434" width="190" height="118" rx="7" />
        <rect className="sch-card-head" x="917" y="435" width="188" height="22" rx="6" />
        <line className="sch-card-divider" x1="916" y1="457" x2="1106" y2="457" />

        <text className="sch-id" x="926" y="450">HC-05 · SPP</text>
        <circle cx="1078" cy="446" r="3.6" fill={hasTelemetry ? 'var(--net-backup)' : 'var(--net-off)'} />
        <text className="sch-badge-text" x="1098" y="450" textAnchor="end" fill={hasTelemetry ? 'var(--net-backup)' : 'var(--cad-muted)'}>BT</text>

        <text className="sch-pin-label" x="924" y="472" style={{ fontSize: '9px' }}>EN</text>
        <text className="sch-pin-label" x="924" y="490" style={{ fontSize: '9px' }}>TXD</text>
        <text className="sch-pin-label" x="924" y="508" style={{ fontSize: '9px' }}>RXD</text>
        <text className="sch-pin-label" x="924" y="527" style={{ fontSize: '9px' }}>STATE</text>
        <text className="sch-pin-label" x="968" y="471" textAnchor="middle" style={{ fontSize: '9px' }}>VCC</text>
        <text className="sch-pin-label" x="1010" y="544" textAnchor="middle" style={{ fontSize: '9px' }}>GND</text>

        <text className="sch-title" x="976" y="500">UART · 9600</text>
        <text className="sch-sub" x="976" y="516">D11 TX / D10 RX</text>
        <path d="M1076 474h14v7h-10v7h10v7h-10v7h14" fill="none" stroke={hasTelemetry ? 'var(--net-signal)' : 'var(--net-off)'} strokeWidth="1.7" />
      </g>

      {[468, 523].map((py) => (
        <g key={py}>
          <line x1="905" y1={py} x2="916" y2={py} stroke="var(--net-off)" strokeWidth="1.3" />
          <path d={`M896 ${py - 4}l6 8m0-8l-6 8`} stroke="var(--net-fault)" strokeWidth="1.4" />
        </g>
      ))}

      <path className={`rf-arc${hasTelemetry ? ' live' : ''}`} d="M1116 476q8 11 0 22" />
      <path className={`rf-arc${hasTelemetry ? ' live' : ''}`} d="M1126 469q13 18 0 36" />
      <text className="sch-sub" x="1142" y="486" style={{ fill: connection.kind === 'connected' ? 'var(--net-5v)' : connection.kind === 'demo' ? 'var(--net-signal)' : undefined, fontWeight: 700 }}>
        {connection.kind === 'connected' ? 'LIVE' : connection.kind === 'demo' ? 'DEMO' : '9600'}
      </text>
      <text className="sch-pin-label" x="1142" y="500">↔ UI</text>

      {/* ================= 7. INTERACTIVE TERMINAL NODES ================= */}
      <Terminal id="BT1.+" x={68} y={78} netName="Battery +" voltage="11.1 V" tone={vbTone} netGroup="vb"
        liveText="11.1 V positive battery lead." plain="Positive output of the 3-cell 18650 battery pack." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="BT1.−" x={68} y={152} netName="0 V Common Ground" voltage="0 V" tone="gnd" netGroup="gnd"
        liveText="0 V battery negative reference." plain="Negative return of BT1 connected to common GND." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="SW1.IN" x={140} y={50} netName="Battery +" voltage="11.1 V" tone="vb" netGroup="vb"
        liveText="Battery + before master switch." plain="Feed into KCD1 rocker switch SW1." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="SW1.OUT" x={208} y={50} netName="+VB" voltage="11.1 V" tone={vbTone} netGroup="vb"
        liveText={hasTelemetry ? 'Energized at 11.1 V.' : 'Disconnected in Standby.'} plain="Main switched 11.1 V power rail." onInspect={inspect} onLeave={scheduleLeave} />

      <Terminal id="U1.IN+" x={280} y={88} netName="+VB" voltage="11.1 V" tone={vbTone} netGroup="vb"
        liveText="11.1 V buck input." plain="Switched +VB input to LM2596 regulator." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U1.OUT+" x={344} y={120} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v"
        liveText={hasTelemetry ? 'Steady +5 V output.' : 'Off in Standby.'} plain="Generates the regulated +5 V rail shared across all +5 V flags." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U1.GND" x={280} y={160} netName="0 V Common Ground" voltage="0 V" tone="gnd" netGroup="gnd"
        liveText="Shared IN−/OUT− return." plain="Buck converter common negative terminal." onInspect={inspect} onLeave={scheduleLeave} />

      <Terminal id="K1.NO" x={644} y={108} netName="+VB" voltage="11.1 V" tone={vbTone} netGroup="vb"
        liveText="Switched 11.1 V input." plain="K1 normally-open contact fed by +VB rail." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="K1.COM" x={644} y={164} netName="Load Node 1" voltage={lp1Lit ? '11.1 V' : '0 V'} tone={load1Tone} netGroup="load1"
        liveText={k1Closed ? `Passing ${b1.toFixed(2)} A to Node 1.` : 'Open — isolated from Node 1.'} plain="K1 output down to Node 1 and LP1." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="K2.NO" x={1058} y={108} netName="+VB" voltage="11.1 V" tone={vbTone} netGroup="vb"
        liveText="Switched 11.1 V input." plain="K2 normally-open contact fed by +VB rail." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="K2.COM" x={1058} y={164} netName="Load Node 2" voltage={lp2Lit ? '11.1 V' : '0 V'} tone={load2Tone} netGroup="load2"
        liveText={k2Closed ? `Passing ${b2.toFixed(2)} A to Node 2.` : 'Open — isolated from Node 2.'} plain="K2 output down to Node 2 and LP2." onInspect={inspect} onLeave={scheduleLeave} />

      <Terminal id="node1" x={644} y={226} netName="Load Node 1" voltage={lp1Lit ? '11.1 V' : '0 V'} tone={load1AfterNodeTone} netGroup={backup === 1 ? 'tie' : 'load1'}
        liveText={!hasTelemetry ? 'Standby.' : backup === 1 ? 'Energized via K3 backup!' : lp1Lit ? 'Energized via K1.' : '0 V.'}
        plain="Junction joining K1.COM, K3.COM, and LP1." onInspect={inspect} onLeave={scheduleLeave} />
      <text className="sch-pin-label" x="630" y="220" textAnchor="end">Node 1</text>

      <Terminal id="node2" x={1058} y={226} netName="Load Node 2" voltage={lp2Lit ? '11.1 V' : '0 V'} tone={load2AfterNodeTone} netGroup={backup === 2 ? 'tie' : 'load2'}
        liveText={!hasTelemetry ? 'Standby.' : backup === 2 ? 'Energized via K3 backup!' : lp2Lit ? 'Energized via K2.' : '0 V.'}
        plain="Junction joining K2.COM, K3.NO, and LP2." onInspect={inspect} onLeave={scheduleLeave} />
      <text className="sch-pin-label" x="1072" y="220">Node 2</text>

      <Terminal id="K3.COM" x={754} y={226} netName="Tie Bus" voltage={lp1Lit ? '11.1 V' : '0 V'} tone={tieTone} netGroup="tie"
        liveText={k3Closed ? 'Bridging Node 1.' : 'Idle.'} plain="K3 common terminal wired horizontally to Node 1." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="K3.NO" x={934} y={226} netName="Tie Bus" voltage={lp2Lit ? '11.1 V' : '0 V'} tone={tieTone} netGroup="tie"
        liveText={k3Closed ? 'Bridging Node 2.' : 'Idle.'} plain="K3 normally-open terminal wired horizontally to Node 2." onInspect={inspect} onLeave={scheduleLeave} />

      <Terminal id="RV1.2" x={252} y={436} netName="Pot 1 wiper → A0" voltage="0–5 V" tone={sigTone} netGroup="rv1"
        liveText={hasTelemetry ? `Sending ${b1.toFixed(2)} A scaled signal.` : 'Waiting.'} plain="Branch 1 wiper output to Arduino A0." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="RV2.2" x={252} y={526} netName="Pot 2 wiper → A1" voltage="0–5 V" tone={sigTone} netGroup="rv2"
        liveText={hasTelemetry ? `Sending ${b2.toFixed(2)} A scaled signal.` : 'Waiting.'} plain="Branch 2 wiper output to Arduino A1." onInspect={inspect} onLeave={scheduleLeave} />

      <Terminal id="U2.DC" x={396} y={382} netName="+VB VIN" voltage="11.1 V" tone={vbTone} netGroup="vb"
        liveText="11.1 V VIN supply." plain="Powers Arduino Uno from switched +VB bus." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D4" x={546} y={414} netName="K1 Control" voltage={k1Closed ? '0 V (LOW)' : '5 V (HIGH)'} tone={!hasTelemetry ? 'off' : k1Closed ? '5v' : 'fault'} netGroup="d4"
        liveText={k1Closed === undefined ? 'Standby.' : k1Closed ? 'LOW — K1 closed.' : 'HIGH — K1 tripped.'} plain="Drives K1 breaker." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D6" x={546} y={440} netName="K3 Control" voltage={k3Closed ? '0 V (LOW)' : '5 V (HIGH)'} tone={!hasTelemetry ? 'off' : k3Closed ? 'backup' : 'signal'} netGroup="d6"
        liveText={k3Closed === undefined ? 'Standby.' : k3Closed ? 'LOW — K3 closed!' : 'HIGH — K3 open.'} plain="Drives K3 backup tie." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D5" x={546} y={466} netName="K2 Control" voltage={k2Closed ? '0 V (LOW)' : '5 V (HIGH)'} tone={!hasTelemetry ? 'off' : k2Closed ? '5v' : 'fault'} netGroup="d5"
        liveText={k2Closed === undefined ? 'Standby.' : k2Closed ? 'LOW — K2 closed.' : 'HIGH — K2 tripped.'} plain="Drives K2 breaker." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D2" x={340} y={586} netName="Unused D2" voltage="N/C" tone="off" netGroup="d2"
        liveText="Unwired on hardware board." plain="Optional INPUT_PULLUP reset pin in firmware; use U2.RST button instead." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D10" x={546} y={554} {...UART_COMMAND_SIGNAL} tone={sigTone} netGroup="uart" onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D11" x={546} y={584} netName="Arduino TX (D11)" voltage="5 V logic" tone={sigTone} netGroup="uart"
        liveText="Streaming 9600-baud telemetry." plain="Direct serial TX wire from D11 to HC-05 RXD." onInspect={inspect} onLeave={scheduleLeave} />

      <Terminal id="HC-05.VCC" x={968} y={434} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v"
        liveText="5 V HC-05 power." plain="Supplies 5 V to the Bluetooth module." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="HC-05.TXD" x={916} y={486} {...UART_COMMAND_SIGNAL} tone={sigTone} netGroup="uart" onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="HC-05.RXD" x={916} y={504} netName="D11 Serial" voltage="5 V logic" tone={sigTone} netGroup="uart"
        liveText="Receiving Arduino D11 TX." plain="Connected directly to Arduino pin D11." onInspect={inspect} onLeave={scheduleLeave} />
    </svg>
  );
}
