import '@wokwi/elements';
import { useEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { ArduinoUnoElement, LCD1602Element, PotentiometerElement } from '@wokwi/elements';
import { describeCircuit, lcdLines } from '../services/monitor.ts';
import { thermalWireColor, type SolvedCircuitPhysics } from '../services/mnaSolver.ts';
import type { Connection, GridTelemetry } from '../types/grid.ts';
import {
  Terminal,
  UART_COMMAND_SIGNAL,
  Wire,
  type InspectorData,
  type NetGroupId,
  type NetTone,
} from './CircuitStage.tsx';

interface WorkbenchSchematicProps {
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

export function WorkbenchSchematicSvg({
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
}: WorkbenchSchematicProps) {
  const unoRef = useRef<ArduinoUnoElement | null>(null);
  const lcdRef = useRef<LCD1602Element | null>(null);
  const rv1Ref = useRef<PotentiometerElement | null>(null);
  const rv2Ref = useRef<PotentiometerElement | null>(null);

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
  const vbTone: NetTone = hasTelemetry ? 'vb' : 'off';
  const v5Tone: NetTone = hasTelemetry ? '5v' : 'off';
  const sigTone: NetTone = hasTelemetry ? 'signal' : 'off';

  const load1Tone: NetTone = !hasTelemetry ? 'off' : k1Closed ? 'vb' : 'fault';
  const load1AfterNodeTone: NetTone = !hasTelemetry ? 'off' : backup === 1 ? 'backup' : k1Closed ? 'vb' : 'fault';
  const load2Tone: NetTone = !hasTelemetry ? 'off' : k2Closed ? 'vb' : 'fault';
  const load2AfterNodeTone: NetTone = !hasTelemetry ? 'off' : backup === 2 ? 'backup' : k2Closed ? 'vb' : 'fault';
  const tieTone: NetTone = backup ? 'backup' : 'off';

  const line1Padded = (hasTelemetry ? lcd1 : 'LCD UNPOWERED   ').padEnd(16, ' ').slice(0, 16);
  const line2Padded = (hasTelemetry ? lcd2 : 'SWITCH SW1 OFF  ').padEnd(16, ' ').slice(0, 16);

  useEffect(() => {
    if (unoRef.current) {
      unoRef.current.ledPower = hasTelemetry;
      unoRef.current.ledTX = hasTelemetry;
      unoRef.current.led13 = Boolean(backup);
    }
    if (lcdRef.current) {
      lcdRef.current.backlight = hasTelemetry;
      lcdRef.current.text = `${line1Padded}${line2Padded}`;
    }
    if (rv1Ref.current) {
      rv1Ref.current.value = Math.round(b1 * 100);
    }
    if (rv2Ref.current) {
      rv2Ref.current.value = Math.round(b2 * 100);
    }
  }, [hasTelemetry, backup, line1Padded, line2Padded, b1, b2]);

  const branch1ThermalStroke = k1Closed ? thermalWireColor('', physics.branch1Thermal) : '';
  const branch2ThermalStroke = k2Closed ? thermalWireColor('', physics.branch2Thermal) : '';

  // Uno positioned at (432, 224) at scale(0.86) => 236 x 174 px (x=432..668, y=224..398)
  const ux = 432;
  const uy = 224;
  const us = 0.86;
  const pTopY = uy + 9 * us; // 231.74
  const pBotY = uy + 191.5 * us; // 388.69
  const pinD11 = ux + 144 * us; // 555.8
  const pinD10 = ux + 153.5 * us; // 564.0
  const pinD6 = ux + 198.5 * us; // 602.7
  const pinD5 = ux + 208 * us; // 610.9
  const pinD4 = ux + 217.5 * us; // 619.0
  const pinD2 = ux + 236.5 * us; // 635.4

  const pinGND = ux + 169.5 * us; // 577.8
  const pinVIN = ux + 188.5 * us; // 594.1
  const pinA0 = ux + 208 * us; // 610.9
  const pinA1 = ux + 217.5 * us; // 619.0
  const pinA4 = ux + 246 * us; // 643.6
  const pinA5 = ux + 255.5 * us; // 651.7

  const activeFlowLabel = !hasTelemetry
    ? 'Standby: SW1 open — 0.00 A flow'
    : telemetry?.f1 && telemetry?.f2
      ? 'Fault latched: K1 & K2 open — both loads 0.00 A'
      : backup === 1
        ? 'Backup flow: +VB → K2 → Node 2 → K3 Tie → LP1 (K1 isolated 0 A)'
        : backup === 2
          ? 'Backup flow: +VB → K1 → Node 1 → K3 Tie → LP2 (K2 isolated 0 A)'
          : `Active flow: +VB → K1 (${(physics.lamp1CurrentA * 1000).toFixed(0)} mA) & K2 (${(physics.lamp2CurrentA * 1000).toFixed(0)} mA) · Sag -${physics.batterySagMv.toFixed(0)} mV`;

  return (
    <svg
      className={`circuit-svg${probeMode ? ' is-probe-cursor' : ''}`}
      viewBox="0 0 1168 644"
      preserveAspectRatio={expanded ? 'xMinYMid meet' : 'xMidYMid meet'}
      role="group"
      aria-label="Photorealistic Hardware Workbench self-healing microgrid schematic"
    >
      <defs>
        <linearGradient id="wb-cell-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#9333ea" />
          <stop offset="48%" stopColor="#7e22ce" />
          <stop offset="100%" stopColor="#581c87" />
        </linearGradient>
        <linearGradient id="wb-pcb-blue" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#1e40af" />
          <stop offset="100%" stopColor="#172554" />
        </linearGradient>
        <linearGradient id="wb-relay-cube" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#1d4ed8" />
        </linearGradient>
        <linearGradient id="wb-hc05-pcb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#15803d" />
          <stop offset="100%" stopColor="#14532d" />
        </linearGradient>
        <radialGradient id="wb-cob-warm" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="55%" stopColor="#facc15" />
          <stop offset="100%" stopColor="#eab308" stopOpacity="0.15" />
        </radialGradient>
        <radialGradient id="wb-cob-cyan" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#ecfeff" />
          <stop offset="55%" stopColor="#22d3ee" />
          <stop offset="100%" stopColor="#0891b2" stopOpacity="0.15" />
        </radialGradient>
      </defs>

      {/* Top Workbench Banner & Active Path */}
      <text className="sch-sub" x="24" y="16" style={{ fontWeight: 600, letterSpacing: '0.02em' }}>
        Real hardware workbench · @wokwi/elements + MNA solver
      </text>
      <text
        className="sch-sub"
        x="1144"
        y="16"
        textAnchor="end"
        style={{
          fontWeight: 700,
          fill: !hasTelemetry ? 'var(--cad-muted)' : telemetry?.f1 && telemetry?.f2 ? 'var(--net-fault)' : backup ? 'var(--net-backup)' : 'var(--net-5v)',
        }}
      >
        {activeFlowLabel}
      </text>

      {/* ================= 1. MAIN +VB 11.1 V POWER HARNESS (NEVER CROSSES OVER PCB) ================= */}
      <Wire d="M184 84H198V50H218" tone="vb" net="vb" flow={hasTelemetry} current={1.4} highlighted={activeNet === 'vb'} />
      <Wire d="M280 50H726" tone={vbTone} net="vb" flow={hasTelemetry && (Boolean(k1Closed) || Boolean(k2Closed))} current={1.5} highlighted={activeNet === 'vb'} />
      {/* Tap to LM2596 IN+ */}
      <Wire d="M306 50V94" tone={vbTone} net="vb" flow={hasTelemetry} current={1.2} highlighted={activeNet === 'vb'} />
      {/* Tap to Arduino VIN routed strictly OUTSIDE Uno's left channel x=402 */}
      <Wire d={`M402 50V422H${pinVIN}V${pBotY}`} tone={vbTone} net="vb" flow={hasTelemetry} current={1.1} highlighted={activeNet === 'vb'} />
      {/* Independent Relay Power Feeds (flow stops immediately on tripped breaker!) */}
      <Wire d="M726 50V148H758" tone={!hasTelemetry ? 'off' : k1Closed ? 'vb' : 'fault'} net="vb" flow={Boolean(k1Closed)} current={b1} highlighted={activeNet === 'vb'} />
      <Wire d="M736 50V394H758" tone={!hasTelemetry ? 'off' : k2Closed ? 'vb' : 'fault'} net="vb" flow={Boolean(k2Closed)} current={b2} highlighted={activeNet === 'vb'} />

      {[[306, 50], [402, 50], [726, 50]].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="3.5" fill={hasTelemetry ? 'var(--net-vb)' : 'var(--net-off)'} />
      ))}

      {/* ================= 2. 0 V COMMON GND RETURN HARNESS ================= */}
      <Wire
        d="M1122 108H1146V624H20V130H38 M1122 356H1146 M306 170V182H20"
        tone="gnd"
        net="gnd"
        flow={lp1Lit || lp2Lit}
        current={lp1Lit || lp2Lit ? Math.max(0.8, (lp1Lit ? b1 : 0) + (lp2Lit ? b2 : 0)) : 0}
        highlighted={activeNet === 'gnd'}
      />
      <Wire
        d={`M${pinGND} ${pBotY}V432H392V624 M76 268V282H20 M76 372V386H20 M47 470H20 M808 578V624`}
        tone="gnd"
        net="gnd"
        highlighted={activeNet === 'gnd'}
      />
      {[[1146, 356], [20, 182], [20, 282], [20, 386], [20, 470], [392, 624], [808, 624]].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="3.1" fill="var(--net-gnd)" />
      ))}

      {/* ================= 3. +5 V REGULATED WIRING ================= */}
      <Wire
        d="M382 128H420V192H32V290H92V268 M32 290V478H47 M92 372V394H32 M420 192H710V336 M710 88H758 M710 212H758 M710 336H758 M792 484H770V416H710V336"
        tone={v5Tone}
        net="5v"
        highlighted={activeNet === '5v'}
      />
      {[[420, 192], [32, 290], [32, 394], [710, 88], [710, 212], [710, 336]].map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="3" fill={hasTelemetry ? 'var(--net-5v)' : 'var(--net-off)'} />
      ))}

      {/* ================= 4. ANALOG, I2C, RELAY SIGNAL & UART JUMPERS TO REAL UNO PINS ================= */}
      {/* Potentiometer Wipers -> UNO A0 / A1 (strictly below Uno PCB, clear of captions) */}
      <Wire d={`M84 268V286H380V440H${pinA0}V${pBotY}`} tone={sigTone} net="rv1" highlighted={activeNet === 'rv1'} />
      <Wire d={`M84 372V390H370V450H${pinA1}V${pBotY}`} tone={sigTone} net="rv2" highlighted={activeNet === 'rv2'} />

      {/* LCD I2C SDA / SCL -> UNO A4 / A5 (along dedicated bottom channels below caption) */}
      <Wire d={`M47 485H26V596H${pinA4}V${pBotY}`} tone={sigTone} net="i2c" highlighted={activeNet === 'i2c'} />
      <Wire d={`M47 493H14V606H${pinA5}V${pBotY}`} tone={sigTone} net="i2c" highlighted={activeNet === 'i2c'} />

      {/* Digital Relay Drive Lines D4 (K1), D6 (K3), D5 (K2) from Top Header */}
      <Wire d={`M${pinD4} ${pTopY}V114H758`} tone={!hasTelemetry ? 'off' : k1Closed ? '5v' : 'fault'} net="d4" highlighted={activeNet === 'd4'} />
      <Wire d={`M${pinD6} ${pTopY}V176H690V238H758`} tone={!hasTelemetry ? 'off' : k3Closed ? 'backup' : 'signal'} net="d6" highlighted={activeNet === 'd6'} />
      <Wire d={`M${pinD5} ${pTopY}V186H680V362H758`} tone={!hasTelemetry ? 'off' : k2Closed ? '5v' : 'fault'} net="d5" highlighted={activeNet === 'd5'} />

      {/* Unused N/C Pins cleanly spaced ABOVE header (clear of +5V line y=192) */}
      <line x1={pinD2} y1={pTopY} x2={pinD2} y2="210" stroke="var(--net-off)" strokeWidth="1.4" strokeDasharray="2 2" />
      <path d={`M${pinD2 - 3.5} 204l7 7m0-7l-7 7`} stroke="var(--net-fault)" strokeWidth="1.4" />
      <text className="sch-sub" x={pinD2 + 6} y="210" style={{ fontSize: '9px' }}>D2 N/C</text>

      {/* UART command and telemetry jumpers routed outside the Uno */}
      <Wire d={`M792 538H408V202H${pinD10}V${pTopY}`} tone={sigTone} net="uart" highlighted={activeNet === 'uart'} />
      <Wire
        d={`M${pinD11} ${pTopY}V214H414V514H792`}
        tone={sigTone}
        net="uart"
        highlighted={activeNet === 'uart'}
      />

      {/* ================= 5. LOAD & BACKUP POWER WIRING WITH CLEAR ISOLATED vs ACTIVE DIRECTION ================= */}
      <g style={branch1ThermalStroke ? { color: branch1ThermalStroke } : undefined}>
        <Wire d="M950 96H992" tone={load1Tone} net="load1" flow={Boolean(k1Closed)} current={b1} highlighted={activeNet === 'load1'} />
      </g>
      <Wire d="M992 96H1040" tone={load1AfterNodeTone} net={backup === 1 ? 'tie' : 'load1'} flow={lp1Lit} current={backup === 1 ? b2 : b1} highlighted={activeNet === 'load1' || activeNet === 'tie'} />

      <g style={branch2ThermalStroke ? { color: branch2ThermalStroke } : undefined}>
        <Wire d="M950 344H1012" tone={load2Tone} net="load2" flow={Boolean(k2Closed)} current={b2} highlighted={activeNet === 'load2'} />
      </g>
      <Wire d="M1012 344H1040" tone={load2AfterNodeTone} net={backup === 2 ? 'tie' : 'load2'} flow={lp2Lit} current={backup === 2 ? b1 : b2} highlighted={activeNet === 'load2' || activeNet === 'tie'} />

      <Wire
        d={backup === 1 ? 'M1012 344V250H950 M950 218H992V96' : 'M992 96V218H950 M950 250H1012V344'}
        tone={tieTone}
        net="tie"
        flow={Boolean(backup)}
        current={backup === 1 ? b2 : b1}
        highlighted={activeNet === 'tie'}
      />

      {/* Explicit Directional Chevrons & Isolated Status Pills on Feeder Paths */}
      {k1Closed && <polygon points="964,91 974,96 964,101" fill="var(--net-vb)" />}
      {lp1Lit && <polygon points="1014,91 1024,96 1014,101" fill={backup === 1 ? 'var(--net-backup)' : 'var(--net-vb)'} />}
      {k2Closed && <polygon points="972,339 982,344 972,349" fill="var(--net-vb)" />}
      {lp2Lit && <polygon points="1020,339 1030,344 1020,349" fill={backup === 2 ? 'var(--net-backup)' : 'var(--net-vb)'} />}

      {backup === 1 && (
        <g fill="var(--net-backup)">
          <polygon points="987,160 992,150 997,160" />
          <polygon points="1007,290 1012,280 1017,290" />
        </g>
      )}
      {backup === 2 && (
        <g fill="var(--net-backup)">
          <polygon points="987,150 992,160 997,150" />
          <polygon points="1007,280 1012,290 1017,280" />
        </g>
      )}

      {hasTelemetry && (
        <g>
          <rect x="954" y="64" width="66" height="19" rx="4" fill="var(--cad-box)" stroke={k1Closed ? 'var(--net-vb)' : 'var(--net-fault)'} strokeWidth="1.2" />
          <text x="987" y="77" textAnchor="middle" fontFamily="var(--sans)" fontSize="9.5" fontWeight="700" fill={k1Closed ? 'var(--net-vb)' : 'var(--net-fault)'}>
            {k1Closed ? `${b1.toFixed(2)} A` : 'OPEN · 0 A'}
          </text>

          <rect x="954" y="362" width="66" height="19" rx="4" fill="var(--cad-box)" stroke={k2Closed ? 'var(--net-vb)' : 'var(--net-fault)'} strokeWidth="1.2" />
          <text x="987" y="375" textAnchor="middle" fontFamily="var(--sans)" fontSize="9.5" fontWeight="700" fill={k2Closed ? 'var(--net-vb)' : 'var(--net-fault)'}>
            {k2Closed ? `${b2.toFixed(2)} A` : 'OPEN · 0 A'}
          </text>
        </g>
      )}

      {backup && (
        <g>
          <rect x="956" y="224" width="80" height="20" rx="4" fill="var(--cad-box)" stroke="var(--net-backup)" strokeWidth="1.4" />
          <text x="996" y="238" textAnchor="middle" className="sch-rail-tag net-backup" style={{ fontSize: '9px' }}>
            {backup === 1 ? '▲ BKUP LP1' : '▼ BKUP LP2'}
          </text>
        </g>
      )}

      {/* ================= 6. PHOTOREALISTIC HARDWARE MODULES ================= */}

      {/* BT1 — 3x18650 Purple Cell Battery Holder */}
      <g className={`sch-interactive${activeData?.id === 'BT1' ? ' is-active' : ''}`} data-component="BT1" role="button" tabIndex={0} aria-label="BT1 3x18650 Battery Pack" {...hoverComp('BT1')}>
        <rect x="38" y="64" width="146" height="84" rx="8" fill="#1e293b" stroke="#475569" strokeWidth="1.8" />
        {[0, 1, 2].map((c) => (
          <g key={c}>
            <rect x="46" y={71 + c * 24} width="128" height="19" rx="5" fill="url(#wb-cell-grad)" stroke="#a855f7" strokeWidth="0.8" />
            <rect x="172" y={75 + c * 24} width="5" height="11" rx="1" fill="#cbd5e1" />
            <rect x="42" y={76 + c * 24} width="4" height="9" rx="1" fill="#94a3b8" />
          </g>
        ))}
        <rect x="108" y="64" width="6" height="84" fill="#e2e8f0" opacity="0.85" />
        <text x="111" y="162" textAnchor="middle" className="sch-pin-label">
          BT1 · {physics.batteryPackV.toFixed(2)} V (3×18650)
        </text>
      </g>

      {/* SW1 — KCD1 Snap-In Black Rocker Switch */}
      <g className={`sch-interactive${activeData?.id === 'SW1' ? ' is-active' : ''}`} data-component="SW1" role="button" tabIndex={0} aria-label="SW1 KCD1 Rocker Switch" {...hoverComp('SW1')}>
        <rect x="218" y="32" width="62" height="36" rx="5" fill="#18181b" stroke="#52525b" strokeWidth="1.6" />
        <rect x="226" y="38" width="46" height="24" rx="3" fill={hasTelemetry ? '#27272a' : '#3f3f46'} stroke="#71717a" strokeWidth="1" />
        <line
          x1="232"
          y1="50"
          x2={hasTelemetry ? '266' : '262'}
          y2={hasTelemetry ? '50' : '40'}
          stroke={hasTelemetry ? '#f59e0b' : '#a1a1aa'}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <text x="233" y="53" fill="#e4e4e7" fontSize="8" fontWeight="700" fontFamily="var(--sans)">I</text>
        <text x="262" y="53" fill="#a1a1aa" fontSize="8" fontWeight="700" fontFamily="var(--sans)">O</text>
        <text x="249" y="26" textAnchor="middle" className="sch-pin-label" style={{ fill: hasTelemetry ? 'var(--net-vb)' : 'var(--cad-muted)' }}>
          {hasTelemetry ? 'SW1 · ON' : 'SW1 · OFF'}
        </text>
      </g>

      {/* U1 — LM2596 Blue Buck Converter PCB (Caption Integrated Cleanly on PCB Silkscreen) */}
      <g className={`sch-interactive${activeData?.id === 'U1' ? ' is-active' : ''}`} data-component="U1" role="button" tabIndex={0} aria-label="U1 LM2596 Buck Converter" {...hoverComp('U1')}>
        <rect x="228" y="94" width="154" height="76" rx="6" fill="url(#wb-pcb-blue)" stroke="#3b82f6" strokeWidth="1.5" />
        <circle cx="256" cy="126" r="13" fill="#cbd5e1" stroke="#475569" strokeWidth="1.5" />
        <path d="M247 118a13 13 0 0 1 18 0z" fill="#1e293b" />
        <circle cx="354" cy="144" r="12" fill="#cbd5e1" stroke="#475569" strokeWidth="1.5" />
        <rect x="314" y="102" width="28" height="28" rx="5" fill="#1f2937" stroke="#64748b" strokeWidth="1.2" />
        <text x="328" y="120" textAnchor="middle" fill="#cbd5e1" fontSize="9" fontWeight="700" fontFamily="var(--mono)">330</text>
        <rect x="280" y="114" width="22" height="20" rx="2" fill="#0f172a" stroke="#94a3b8" strokeWidth="1" />
        <rect x="286" y="146" width="22" height="14" rx="2" fill="#2563eb" stroke="#93c5fd" strokeWidth="1" />
        <circle cx="302" cy="153" r="3" fill="#eab308" />
        <circle cx="366" cy="108" r="3.4" fill={hasTelemetry ? '#ef4444' : '#450a0a'} />
        <text x="236" y="107" fill="#e2e8f0" fontSize="8" fontWeight="700" fontFamily="var(--mono)">IN+</text>
        <text x="374" y="131" textAnchor="end" fill="#e2e8f0" fontSize="8" fontWeight="700" fontFamily="var(--mono)">OUT+</text>
        <text x="236" y="162" fill="#93c5fd" fontSize="8" fontWeight="700" fontFamily="var(--mono)">
          LM2596 · {hasTelemetry ? `${physics.rail5vV.toFixed(2)}V` : 'OFF'}
        </text>
      </g>

      {/* RV1 & RV2 Compact Scaled @wokwi/elements Potentiometers */}
      {[0, 1].map((idx) => {
        const id = idx === 0 ? 'RV1' : 'RV2';
        const y = idx === 0 ? 206 : 310;
        const amps = idx === 0 ? b1 : b2;
        const over = amps > 3;
        return (
          <g key={id} className={`sch-interactive${activeData?.id === id ? ' is-active' : ''}`} data-component={id} role="button" tabIndex={0} aria-label={`Branch ${idx + 1} potentiometer`} {...hoverComp(id)}>
            <rect className="sch-box-subtle" x="46" y={y} width="206" height="72" rx="7" />
            <foreignObject x="52" y={y + 6} width="76" height="76" style={{ pointerEvents: 'none' }}>
              <div style={{ transform: 'scale(0.82)', transformOrigin: 'top left', pointerEvents: 'none' }}>
                <wokwi-potentiometer ref={idx === 0 ? rv1Ref : rv2Ref} min={0} max={500} value={Math.round(amps * 100)} />
              </div>
            </foreignObject>
            <text className="sch-id" x="126" y={y + 20}>POT {idx + 1} · 10 kΩ</text>
            <text className="sch-sub" x="126" y={y + 35}>Branch {idx + 1}</text>
            <text className="sch-title" x="126" y={y + 51} style={{ fill: over ? 'var(--net-fault)' : 'var(--cad-ink)', fontWeight: 700 }}>
              {hasTelemetry ? `${amps.toFixed(2)} A` : '0–5.00 A'}
            </text>
            <text className="sch-pin-label" x="126" y={y + 65}>A{idx}: {physics.nodes[idx === 0 ? 'U2.A0' : 'U2.A1'].toFixed(2)} V</text>
          </g>
        );
      })}

      {/* LCD1 Compact Scaled @wokwi/elements Blue 16x2 I2C LCD (Label Clear Above Wires) */}
      <g className={`sch-interactive${activeData?.id === 'LCD1' ? ' is-active' : ''}`} data-component="LCD1" role="button" tabIndex={0} aria-label="LCD1 16x2 I2C Display" {...hoverComp('LCD1')}>
        <foreignObject x="44" y="444" width="260" height="120" style={{ pointerEvents: 'none' }}>
          <div style={{ transform: 'scale(0.78)', transformOrigin: 'top left', pointerEvents: 'none' }}>
            <wokwi-lcd1602
              ref={lcdRef}
              background="blue"
              color="white"
              pins="i2c"
              backlight={hasTelemetry}
              text={`${line1Padded}${line2Padded}`}
            />
          </div>
        </foreignObject>
        <text x="164" y="566" textAnchor="middle" className="sch-pin-label">LCD1 · 16×2 I²C (0x27)</text>
      </g>

      {/* U2 Compact Scaled @wokwi/elements Arduino Uno R3 (Label Cleanly Inside Open Left Area Below Board) */}
      <g className={`sch-interactive${activeData?.id === 'U2' ? ' is-active' : ''}`} data-component="U2" role="button" tabIndex={0} aria-label="U2 Arduino Uno R3" {...hoverComp('U2')}>
        <foreignObject x={ux} y={uy} width="242" height="178" style={{ pointerEvents: 'none' }}>
          <div style={{ transform: `scale(${us})`, transformOrigin: 'top left', pointerEvents: 'none' }}>
            <wokwi-arduino-uno
              ref={unoRef}
              ledPower={hasTelemetry}
              ledTX={hasTelemetry}
              led13={Boolean(backup)}
            />
          </div>
        </foreignObject>
        <text x="434" y="413" className="sch-pin-label">
          U2 · Arduino Uno R3 (5 V)
        </text>
      </g>

      {/* On-Board Uno Reset Button Hit Zone */}
      <g className={`sch-interactive${activeData?.id === 'U2.RST' ? ' is-active' : ''}`} data-component="U2.RST" role="button" tabIndex={0} aria-label="Arduino On-Board Reset Pushbutton" {...hoverComp('U2.RST')}>
        <circle cx={ux + 19} cy={uy + 14} r="13" fill="transparent" stroke={activeData?.id === 'U2.RST' ? 'var(--net-backup)' : 'transparent'} strokeWidth="2" />
      </g>

      {/* K1, K3, K2 — HW-307 Blue Songle Relay PCBs (Clean Internal Layout, No Overflow Badges) */}
      {([
        { id: 'K1', label: 'Board #1', top: 60, closed: k1Closed, isTie: false, sparkKey: sparkKeys[0] },
        { id: 'K3', label: 'BACK UP', top: 184, closed: k3Closed, isTie: true, sparkKey: 0 },
        { id: 'K2', label: 'Board #2', top: 308, closed: k2Closed, isTie: false, sparkKey: sparkKeys[1] },
      ] as const).map(({ id, label, top, closed, isTie, sparkKey }) => {
        const badgeText = isTie
          ? (closed ? 'TIE CLOSED' : hasTelemetry ? 'OPEN' : 'STANDBY')
          : (closed === true ? 'CLOSED' : closed === false ? 'TRIPPED' : 'STANDBY');
        const badgeColor = isTie
          ? (closed ? 'var(--net-backup)' : 'var(--cad-muted)')
          : (closed === true ? 'var(--net-5v)' : closed === false ? 'var(--net-fault)' : 'var(--cad-muted)');

        return (
          <g key={id} className={`sch-interactive${activeData?.id === id ? ' is-active' : ''}`} data-component={id} role="button" tabIndex={0} aria-label={`${id} HW-307 Relay Module`} {...hoverComp(id)}>
            <rect x="758" y={top} width="192" height="104" rx="6" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />
            <circle cx="766" cy={top + 8} r="2.5" fill="#94a3b8" />
            <circle cx="766" cy={top + 96} r="2.5" fill="#94a3b8" />

            <rect x="810" y={top + 10} width="96" height="84" rx="4" fill="url(#wb-relay-cube)" stroke="#60a5fa" strokeWidth="1.2" />
            <text x="858" y={top + 26} textAnchor="middle" fill="#eff6ff" fontSize="9.5" fontWeight="700" fontFamily="var(--mono)">SONGLE</text>
            <text x="858" y={top + 38} textAnchor="middle" fill="#bfdbfe" fontSize="8" fontFamily="var(--mono)">SRD-05VDC-SL-C</text>

            <rect x="818" y={top + 46} width="80" height="38" rx="3" fill="#0b1736" opacity="0.88" stroke="#60a5fa" strokeWidth="0.9" />
            <text x="824" y={top + 60} fill="#93c5fd" fontSize="8" fontWeight="600">{id} · {label}</text>
            <text x="824" y={top + 74} fill={badgeColor} fontSize="8.5" fontWeight="700">{badgeText}</text>
            <path
              d={isTie ? 'M876 0v20' : 'M888 0h-20'}
              transform={`translate(0, ${top + (isTie ? 55 : 68)}) rotate(${isTie ? (closed ? 0 : 34) : (closed ? 14 : -24)} ${isTie ? 876 : 888} 0)`}
              stroke={closed ? (isTie ? '#22d3ee' : '#f59e0b') : '#94a3b8'}
              strokeWidth="2.4"
              strokeLinecap="round"
            />

            <rect x="778" y={top + 42} width="20" height="16" rx="2" fill="#1e293b" stroke="#64748b" />
            <circle cx="782" cy={top + 74} r="3" fill={hasTelemetry ? '#22c55e' : '#334155'} />
            <circle cx="794" cy={top + 74} r="3" fill={closed ? '#f59e0b' : closed === false ? '#ef4444' : '#334155'} />
            <text x="765" y={top + 31} fill="#e2e8f0" fontSize="7.5" fontFamily="var(--mono)">VCC</text>
            <text x="765" y={top + 57} fill="#e2e8f0" fontSize="7.5" fontFamily="var(--mono)">IN</text>
            <text x="765" y={top + 91} fill="#e2e8f0" fontSize="7.5" fontFamily="var(--mono)">GND</text>

            <rect x="914" y={top + 10} width="32" height="84" rx="3" fill="#1d4ed8" stroke="#93c5fd" strokeWidth="1" />
            {[top + 24, top + 52, top + 80].map((cy, idx) => (
              <g key={idx}>
                <circle cx="930" cy={cy} r="7.5" fill="#94a3b8" stroke="#1e293b" strokeWidth="1" />
                <line x1="925" y1={cy - 3} x2="935" y2={cy + 3} stroke="#1e293b" strokeWidth="1.6" />
              </g>
            ))}

            {sparkKey > 0 && closed === false && (
              <g key={sparkKey} className="trip-spark">
                <path d={`M944 ${top + 32}l-8 -8m14 -2l3 -11m7 12l10 -5m-4 14l9 4`} />
              </g>
            )}
          </g>
        );
      })}

      {/* LP1 & LP2 — 12 V Aluminum COB LED Modules */}
      {[1, 2].map((branch) => {
        const id = `LP${branch}`;
        const top = branch === 1 ? 66 : 314;
        const lit = branch === 1 ? lp1Lit : lp2Lit;
        const viaBackup = backup === branch;
        const nodeV = branch === 1 ? physics.node1V : physics.node2V;
        const lampA = branch === 1 ? physics.lamp1CurrentA : physics.lamp2CurrentA;
        return (
          <g key={id} className={`sch-interactive${activeData?.id === id ? ' is-active' : ''}`} data-component={id} role="button" tabIndex={0} aria-label={`${id} COB LED`} {...hoverComp(id)}>
            <rect x="1040" y={top} width="82" height="82" rx="8" fill="#f8fafc" stroke={viaBackup ? 'var(--net-backup)' : lit ? '#f59e0b' : '#94a3b8'} strokeWidth={lit ? '2.2' : '1.4'} />
            <circle cx="1048" cy={top + 8} r="2.5" fill="#64748b" />
            <circle cx="1114" cy={top + 74} r="2.5" fill="#64748b" />
            <circle
              cx="1081"
              cy={top + 41}
              r="22"
              fill={lit ? (viaBackup ? 'url(#wb-cob-cyan)' : 'url(#wb-cob-warm)') : '#eab308'}
              opacity={lit ? 1 : 0.35}
              stroke="#ca8a04"
              strokeWidth="1.4"
            />
            <text x="1081" y={top - 8} textAnchor="middle" className="sch-pin-label">
              {id} · {lit ? `${nodeV.toFixed(1)} V / ${(lampA * 1000).toFixed(0)} mA` : 'OFF'}
            </text>
          </g>
        );
      })}

      {/* HC-05 — Green PCB + Gold Meander Antenna Bluetooth Module */}
      <g className={`sch-interactive${activeData?.id === 'HC-05' ? ' is-active' : ''}`} data-component="HC-05" role="button" tabIndex={0} aria-label="HC-05 Bluetooth SPP Module" {...hoverComp('HC-05')}>
        <rect x="792" y="464" width="194" height="114" rx="7" fill="url(#wb-hc05-pcb)" stroke="#22c55e" strokeWidth="1.4" />
        <rect x="802" y="470" width="174" height="102" rx="4" fill="#38bdf8" opacity="0.14" stroke="#bae6fd" strokeWidth="0.8" />
        <rect x="866" y="486" width="38" height="38" rx="3" fill="#0f172a" stroke="#64748b" strokeWidth="1" />
        <rect x="834" y="528" width="24" height="18" rx="2" fill="#0f172a" stroke="#64748b" strokeWidth="0.9" />
        <path d="M932 482h34v10h-22v10h22v10h-22v10h34" fill="none" stroke="#facc15" strokeWidth="2.4" strokeLinecap="square" />
        <circle cx="832" cy="492" r="3.6" fill={hasTelemetry ? '#22d3ee' : '#1e293b'} />
        <text x="806" y="489" fill="#f0fdf4" fontSize="8" fontWeight="700" fontFamily="var(--mono)">VCC</text>
        <text x="806" y="518" fill="#f0fdf4" fontSize="8" fontWeight="700" fontFamily="var(--mono)">RXD</text>
        <text x="806" y="542" fill="#f0fdf4" fontSize="8" fontWeight="700" fontFamily="var(--mono)">TXD</text>
        <text x="806" y="566" fill="#f0fdf4" fontSize="8" fontWeight="700" fontFamily="var(--mono)">GND</text>
        <text x="889" y="594" textAnchor="middle" className="sch-pin-label">
          HC-05 Bluetooth SPP · {connection.kind === 'connected' ? 'LIVE COM' : connection.kind === 'demo' ? 'DEMO' : '9600 baud'}
        </text>
      </g>

      {/* ================= 7. PROBEABLE MNA TERMINAL NODES ================= */}
      <Terminal id="BT1.+" x={184} y={84} netName="Battery +" voltage={`${physics.batteryPackV.toFixed(2)} V`} tone={vbTone} netGroup="vb"
        liveText={`MNA Solved: ${physics.batteryPackV.toFixed(2)} V (Sag -${physics.batterySagMv.toFixed(0)} mV).`}
        plain="Unswitched 3x18650 pack terminal." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="SW1.OUT" x={280} y={50} netName="+VB Bus" voltage={`${physics.busVbV.toFixed(2)} V`} tone={vbTone} netGroup="vb"
        liveText={`MNA Solved: ${physics.busVbV.toFixed(2)} V DC.`}
        plain="Switched +VB rail after KCD1 rocker switch." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U1.OUT+" x={382} y={128} netName="+5V Rail" voltage={`${physics.rail5vV.toFixed(2)} V`} tone={v5Tone} netGroup="5v"
        liveText={`MNA Solved: ${physics.rail5vV.toFixed(2)} V (${physics.coilCurrentMa.toFixed(1)} mA relay coils).`}
        plain="LM2596 regulated 5 V output rail." onInspect={inspect} onLeave={scheduleLeave} />

      <Terminal id="U2.D4" x={pinD4} y={pTopY} netName="D4 (K1)" voltage={`${physics.nodes['U2.D4'].toFixed(2)} V`} tone={!hasTelemetry ? 'off' : k1Closed ? '5v' : 'fault'} netGroup="d4"
        liveText={`MNA Pin: ${physics.nodes['U2.D4'].toFixed(2)} V (${k1Closed ? 'LOW ON' : 'HIGH OFF'}).`}
        plain="Active-LOW trigger wired from Arduino pin 4 to K1." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D6" x={pinD6} y={pTopY} netName="D6 (K3)" voltage={`${physics.nodes['U2.D6'].toFixed(2)} V`} tone={!hasTelemetry ? 'off' : k3Closed ? 'backup' : 'signal'} netGroup="d6"
        liveText={`MNA Pin: ${physics.nodes['U2.D6'].toFixed(2)} V (${k3Closed ? 'LOW TIE' : 'HIGH OPEN'}).`}
        plain="Active-LOW trigger wired from Arduino pin 6 to K3." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D5" x={pinD5} y={pTopY} netName="D5 (K2)" voltage={`${physics.nodes['U2.D5'].toFixed(2)} V`} tone={!hasTelemetry ? 'off' : k2Closed ? '5v' : 'fault'} netGroup="d5"
        liveText={`MNA Pin: ${physics.nodes['U2.D5'].toFixed(2)} V (${k2Closed ? 'LOW ON' : 'HIGH OFF'}).`}
        plain="Active-LOW trigger wired from Arduino pin 5 to K2." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D10" x={pinD10} y={pTopY} {...UART_COMMAND_SIGNAL} tone={sigTone} netGroup="uart" onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="HC-05.TXD" x={792} y={538} {...UART_COMMAND_SIGNAL} tone={sigTone} netGroup="uart" onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.D11" x={pinD11} y={pTopY} netName="D11 TX" voltage={`${physics.nodes['U2.D11'].toFixed(2)} V`} tone={sigTone} netGroup="uart"
        liveText={`MNA Pin: ${physics.nodes['U2.D11'].toFixed(2)} V direct UART TX.`}
        plain="Direct 9600-baud serial output pin wired to HC-05 RXD." onInspect={inspect} onLeave={scheduleLeave} />

      <Terminal id="U2.A0" x={pinA0} y={pBotY} netName="Analog A0" voltage={`${physics.nodes['U2.A0'].toFixed(2)} V`} tone={sigTone} netGroup="rv1"
        liveText={`MNA Wiper: ${physics.nodes['U2.A0'].toFixed(2)} V (I1=${b1.toFixed(2)} A).`}
        plain="Pot 1 analog sense pin on Arduino A0." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="U2.A1" x={pinA1} y={pBotY} netName="Analog A1" voltage={`${physics.nodes['U2.A1'].toFixed(2)} V`} tone={sigTone} netGroup="rv2"
        liveText={`MNA Wiper: ${physics.nodes['U2.A1'].toFixed(2)} V (I2=${b2.toFixed(2)} A).`}
        plain="Pot 2 analog sense pin on Arduino A1." onInspect={inspect} onLeave={scheduleLeave} />

      <Terminal id="node1" x={992} y={96} netName="Load Node 1" voltage={`${physics.node1V.toFixed(2)} V`} tone={load1AfterNodeTone} netGroup={backup === 1 ? 'tie' : 'load1'}
        liveText={`MNA Node 1: ${physics.node1V.toFixed(2)} V · ${(physics.lamp1CurrentA * 1000).toFixed(0)} mA COB`}
        plain="Branch 1 load junction." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="node2" x={1012} y={344} netName="Load Node 2" voltage={`${physics.node2V.toFixed(2)} V`} tone={load2AfterNodeTone} netGroup={backup === 2 ? 'tie' : 'load2'}
        liveText={`MNA Node 2: ${physics.node2V.toFixed(2)} V · ${(physics.lamp2CurrentA * 1000).toFixed(0)} mA COB`}
        plain="Branch 2 load junction." onInspect={inspect} onLeave={scheduleLeave} />
      <Terminal id="LP1.−" x={1122} y={108} netName="0 V GND" voltage="0.00 V" tone="gnd" netGroup="gnd"
        liveText="0.00 V common negative return." plain="Returns to LM2596 GND and BT1 −." onInspect={inspect} onLeave={scheduleLeave} />
    </svg>
  );
}
