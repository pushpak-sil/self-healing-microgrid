import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { X } from 'lucide-react';
import { describeCircuit, lcdLines } from '../services/monitor.ts';
import { resolveProbeVoltage, solveMicrogridPhysics, thermalWireColor } from '../services/mnaSolver.ts';
import { SplitSchematicSvg } from './SplitSchematicSvg.tsx';
import { WorkbenchSchematicSvg } from './WorkbenchSchematicSvg.tsx';
import type { Connection, GridTelemetry } from '../types/grid.ts';

const Scene3DTwin = lazy(() => import('./Scene3DTwin.tsx'));

export type NetTone = 'vb' | '5v' | 'signal' | 'backup' | 'fault' | 'gnd' | 'off';
export type NetGroupId = 'vb' | '5v' | 'gnd' | 'rv1' | 'rv2' | 'i2c' | 'd2' | 'd4' | 'd5' | 'd6' | 'uart' | 'load1' | 'load2' | 'tie';
export type LiveTone = 'ok' | 'warn' | 'bad' | 'tie' | 'neutral';
type CircuitLayout = 'twin' | 'split' | 'workbench' | 'three';

export interface InspectorData {
  id: string;
  title: string;
  live: string;
  liveTone: LiveTone;
  plain: string;
  why?: string;
  spec: string;
  net?: NetGroupId;
  pinned?: boolean;
}

interface CutoutMeta {
  src: string;
  caption: string;
  why: string;
}

function getCutoutMeta(id: string): CutoutMeta {
  const base = id.split('.')[0];
  if (id === 'U2.RST') {
    return {
      src: './cutouts/u2-rst.jpg',
      caption: 'On-Board MCU Reset Button & USB-B Port',
      why: 'Every Arduino Uno includes a built-in hardware RESET tactile switch wired straight to the ATmega328P reset pin. Pressing it restarts setup(), immediately clearing latched faults without needing an external button.',
    };
  }
  switch (base) {
    case 'BT1':
      return {
        src: './cutouts/bt1.jpg',
        caption: '3 × 18650 Lithium-Ion Series Pack (11.1 V)',
        why: 'Three 3.7 V 18650 cells in series provide a compact, high-current 11.1 V DC microgrid bus capable of driving both 12 V COB lamps alongside the 5 V buck regulator without mains AC.',
      };
    case 'SW1':
      return {
        src: './cutouts/sw1.jpg',
        caption: 'KCD1 Main Rocker Power Switch',
        why: 'Provides a safe physical DC master disconnect between the 18650 battery positive lead and all downstream electronics during wiring checks, demonstrations, and standby.',
      };
    case 'U1':
      return {
        src: './cutouts/u1.jpg',
        caption: 'LM2596 DC-DC Step-Down Buck Converter',
        why: 'Stepping 11.1 V efficiently down to a regulated 5.00 V prevents burning out the relay coils, LCD backlight, potentiometers, and HC-05, while its shared IN−/OUT− terminal anchors the board common GND.',
      };
    case 'RV1':
      return {
        src: './cutouts/rv1.jpg',
        caption: 'Branch 1 Load Control Potentiometer (10 kΩ)',
        why: 'Acts as a real-time analog current sensor emulator (0–5 V wired to Arduino A0) so faults > 3.00 A and short spikes < 1.0 s can be safely demonstrated on the desk without damaging real power supplies.',
      };
    case 'RV2':
      return {
        src: './cutouts/rv2.jpg',
        caption: 'Branch 2 Load Control Potentiometer (10 kΩ)',
        why: 'Produces a 0–5 V analog voltage on Arduino A1 representing Branch 2 load current (0.00–5.00 A), allowing independent fault testing and K3 backup tie validation.',
      };
    case 'LCD1':
      return {
        src: './cutouts/lcd1.jpg',
        caption: '16×2 Character LCD with PCF8574 I²C Backpack',
        why: 'Using an I²C serial backpack needs only two signal pins (A4 SDA & A5 SCL) instead of 6+ parallel GPIO wires, keeping live local branch currents and trip status visible right on the board.',
      };
    case 'U2':
      return {
        src: './cutouts/u2.jpg',
        caption: 'Arduino Uno R3 Controller (ATmega328P)',
        why: 'Runs the protection firmware loop every 150 ms: samples A0/A1, enforces the 1.0 s inverse-time fault confirmation delay (> 3.00 A), drives active-LOW relays D4–D6, updates LCD1, and streams CSV packets via D11 TX.',
      };
    case 'K1':
      return {
        src: './cutouts/k1.jpg',
        caption: 'K1 Relay Module (HW-307 · Branch 1 Breaker)',
        why: 'Electrically isolates high-current Branch 1 load switching from the 5 V Arduino microcontroller. Stays energized (D4 LOW) during normal operation and opens (D4 HIGH) when Branch 1 faults.',
      };
    case 'K2':
      return {
        src: './cutouts/k2.jpg',
        caption: 'K2 Relay Module (HW-307 · Branch 2 Breaker)',
        why: 'Dedicated primary circuit breaker for Branch 2 controlled by active-LOW pin D5. Trips open after 1.0 s of > 3.00 A overcurrent so faults never propagate upstream.',
      };
    case 'K3':
      return {
        src: './cutouts/k3.jpg',
        caption: 'K3 Backup Tie Relay (HW-307 · BACK UP)',
        why: 'Provides self-healing redundancy between Load Node 1 (COM) and Load Node 2 (NO). It closes (D6 LOW) ONLY when a single branch faults so the healthy breaker keeps both COB lamps illuminated.',
      };
    case 'LP1':
      return {
        src: './cutouts/lp1.jpg',
        caption: 'LP1 Branch 1 Load (12 V COB LED Module)',
        why: 'Chip-on-Board 12 V LED gives clear, instant visual feedback during project demos—staying brightly lit via Branch 2 through K3 even after its own K1 breaker trips open.',
      };
    case 'LP2':
      return {
        src: './cutouts/lp2.jpg',
        caption: 'LP2 Branch 2 Load (12 V COB LED Module)',
        why: 'Warm-amber 12 V COB LED represents critical Branch 2 consumers. Its negative wire returns via the shared 0 V GND bus directly to U1 and BT1 −.',
      };
    case 'HC-05':
      return {
        src: './cutouts/hc05.jpg',
        caption: 'HC-05 Bluetooth SPP Module',
        why: 'Exchanges telemetry and commands at 9600 baud. Arduino D11 sends telemetry to HC-05 RXD, and HC-05 TXD sends commands to Arduino D10.',
      };
    default:
      return {
        src: './cutouts/board.jpg',
        caption: 'Self-Healing Microgrid Hardware Prototype',
        why: 'Complete wired DC microgrid demonstrator combining 11.1 V battery storage, 5 V buck regulation, ATmega328P overcurrent protection, a 3-relay self-healing bus tie, 16×2 I²C LCD, and wireless HC-05 telemetry.',
      };
  }
}

function getComponentInfo(id: string, telemetry: GridTelemetry | null, connection: Connection): InspectorData {
  const circuit = telemetry ? describeCircuit(telemetry) : null;
  const backup = circuit?.backup ?? null;
  const [lcd1, lcd2] = lcdLines(telemetry);

  switch (id) {
    case 'BT1':
      return {
        id: 'BT1',
        title: 'Main Battery Pack (3 × 18650)',
        live: telemetry ? 'Supplying 11.1 V DC power to the grid.' : 'Ready — awaiting live telemetry.',
        liveTone: telemetry ? 'ok' : 'neutral',
        plain: 'Provides the main 11.1 V DC power that lights both 12 V lamps and runs the Arduino controller.',
        spec: '3 × 3.7 V cells · 1200 mAh · 11.1 V nominal',
        net: 'vb',
      };
    case 'SW1':
      return {
        id: 'SW1',
        title: 'Main Rocker Power Switch',
        live: telemetry ? 'Closed — passing +VB (11.1 V) downstream.' : 'Open (Standby) — +VB bus disconnected.',
        liveTone: telemetry ? 'ok' : 'neutral',
        plain: 'Manual on/off power switch between the battery pack and the rest of the circuit.',
        spec: 'KCD1 rocker · Main DC disconnect',
        net: 'vb',
      };
    case 'U1':
      return {
        id: 'U1',
        title: '5V Buck Converter (LM2596)',
        live: telemetry ? 'Stepping 11.1 V battery down to a steady +5V rail.' : 'Regulates +VB down to +5V.',
        liveTone: telemetry ? 'ok' : 'neutral',
        plain: 'Lowers 11.1 V down to 5 V. Its shared negative rail (IN−/OUT−) is the common GND hub where BT1 − and the COB LED negative returns meet.',
        spec: 'In: 4.5–40 V · Out: 5.00 V · 3 A max · Shared GND',
        net: '5v',
      };
    case 'RV1': {
      const b1 = telemetry?.b1;
      const over = b1 !== undefined && b1 > 3;
      return {
        id: 'RV1',
        title: 'Branch 1 Load Dial (Potentiometer)',
        live: b1 === undefined ? 'Waiting for Branch 1 reading.' : `Set to ${b1.toFixed(2)} A ${over ? '— exceeds 3.00 A limit' : '— within 3.00 A limit'}`,
        liveTone: b1 === undefined ? 'neutral' : over ? 'bad' : b1 >= 2.4 ? 'warn' : 'ok',
        plain: 'Simulates how much electrical current Branch 1 is drawing (0 to 5 A).',
        spec: '10 kΩ · 0–5 V wiper -> Arduino A0',
        net: 'rv1',
      };
    }
    case 'RV2': {
      const b2 = telemetry?.b2;
      const over = b2 !== undefined && b2 > 3;
      return {
        id: 'RV2',
        title: 'Branch 2 Load Dial (Potentiometer)',
        live: b2 === undefined ? 'Waiting for Branch 2 reading.' : `Set to ${b2.toFixed(2)} A ${over ? '— exceeds 3.00 A limit' : '— within 3.00 A limit'}`,
        liveTone: b2 === undefined ? 'neutral' : over ? 'bad' : b2 >= 2.4 ? 'warn' : 'ok',
        plain: 'Simulates how much electrical current Branch 2 is drawing (0 to 5 A).',
        spec: '10 kΩ · 0–5 V wiper -> Arduino A1',
        net: 'rv2',
      };
    }
    case 'U2':
      return {
        id: 'U2',
        title: 'Arduino Uno Controller',
        live: !telemetry ? 'Standby — waiting for packets.'
          : telemetry.f1 && telemetry.f2 ? 'Both branches faulted — K1 & K2 open, K3 disabled.'
          : backup === 1 ? 'Branch 1 faulted — tripped K1 and closed backup tie K3.'
          : backup === 2 ? 'Branch 2 faulted — tripped K2 and closed backup tie K3.'
          : 'Normal operation — monitoring both branches every 150 ms.',
        liveTone: !telemetry ? 'neutral' : telemetry.f1 && telemetry.f2 ? 'bad' : backup ? 'tie' : 'ok',
        plain: 'Reads both dials every 150 ms. If current stays above 3.00 A for 1.0 s, it trips that breaker and closes K3.',
        spec: 'ATmega328P · 5 V logic · 16 MHz',
      };
    case 'U2.RST':
      return {
        id: 'U2.RST',
        title: 'On-Board Arduino Reset Pushbutton',
        live: 'Physical tactile MCU reset switch mounted near USB-B port.',
        liveTone: 'ok',
        plain: 'Reboots the ATmega328P microcontroller and restarts setup(), clearing any latched fault immediately (separate from the unused D2 header pin).',
        spec: 'ATmega328P RESET -> GND · Active LOW · Built-in',
        net: 'gnd',
      };
    case 'LCD1':
      return {
        id: 'LCD1',
        title: 'On-Board 16×2 Display',
        live: `Showing: "${lcd1}" / "${lcd2}"`,
        liveTone: telemetry ? (backup ? 'tie' : telemetry.f1 && telemetry.f2 ? 'bad' : 'ok') : 'neutral',
        plain: 'Blue 16×2 screen with PCF8574 I²C backpack (VCC, GND, SDA A4, SCL A5) showing live readings directly on the hardware board.',
        spec: '16×2 I²C (0x27) · SDA A4 / SCL A5',
        net: 'i2c',
      };
    case 'K1': {
      const closed = circuit?.relays[0];
      return {
        id: 'K1',
        title: 'K1 — Branch 1 Circuit Breaker (Board #1)',
        live: closed === undefined ? 'Standby.'
          : closed ? `CLOSED (D4 LOW) — powering Lamp 1 at ${telemetry?.b1.toFixed(2)} A.`
          : 'TRIPPED OPEN (D4 HIGH) — Branch 1 isolated.',
        liveTone: closed === undefined ? 'neutral' : closed ? 'ok' : 'bad',
        plain: 'Automatic safety switch for Branch 1. Opens after 1.0 s of >3.00 A overcurrent to isolate the fault.',
        spec: 'Active-LOW D4 · 5 V coil · 10 A contacts',
        net: 'load1',
      };
    }
    case 'K2': {
      const closed = circuit?.relays[1];
      return {
        id: 'K2',
        title: 'K2 — Branch 2 Circuit Breaker (Board #2)',
        live: closed === undefined ? 'Standby.'
          : closed ? `CLOSED (D5 LOW) — powering Lamp 2 at ${telemetry?.b2.toFixed(2)} A.`
          : 'TRIPPED OPEN (D5 HIGH) — Branch 2 isolated.',
        liveTone: closed === undefined ? 'neutral' : closed ? 'ok' : 'bad',
        plain: 'Automatic safety switch for Branch 2. Opens after 1.0 s of >3.00 A overcurrent.',
        spec: 'Active-LOW D5 · 5 V coil · 10 A contacts',
        net: 'load2',
      };
    }
    case 'K3': {
      const closed = circuit?.relays[2];
      return {
        id: 'K3',
        title: 'K3 — Backup Tie Switch (Board: BACK UP)',
        live: closed === undefined ? 'Standby — tie open.'
          : closed ? `CLOSED (D6 LOW) — routing backup power to Lamp ${backup ?? '?'}.`
          : telemetry?.f1 && telemetry?.f2 ? 'LOCKED OPEN (D6 HIGH) — disabled (dual fault).'
          : 'OPEN (D6 HIGH) — both branches run independently.',
        liveTone: closed === undefined ? 'neutral' : closed ? 'tie' : telemetry?.f1 && telemetry?.f2 ? 'bad' : 'neutral',
        plain: 'Self-healing bridge between node 1 and node 2. Closes only when one branch trips so the healthy side keeps both lamps lit.',
        spec: 'Active-LOW D6 · COM->node1, NO->node2',
        net: 'tie',
      };
    }
    case 'LP1': {
      const lit = circuit?.lamps[0];
      return {
        id: 'LP1',
        title: 'LP1 — Branch 1 COB LED Lamp',
        live: !circuit ? 'Awaiting telemetry.'
          : backup === 1 ? 'Lit via backup — supplied from Branch 2 through K3'
          : lit ? 'Lit — supplied by primary breaker K1'
          : 'Off (dark) — no healthy feed available',
        liveTone: !circuit ? 'neutral' : backup === 1 ? 'tie' : lit ? 'ok' : 'bad',
        plain: '12 V COB LED load for Branch 1. Stays lit during a Branch 1 fault via the K3 backup tie.',
        spec: '12 V DC COB LED · ~2.4 W (~0.2 A)',
        net: backup === 1 ? 'tie' : 'load1',
      };
    }
    case 'LP2': {
      const lit = circuit?.lamps[1];
      return {
        id: 'LP2',
        title: 'LP2 — Branch 2 COB LED Lamp',
        live: !circuit ? 'Awaiting telemetry.'
          : backup === 2 ? 'Lit via backup — supplied from Branch 1 through K3'
          : lit ? 'Lit — supplied by primary breaker K2'
          : 'Off (dark) — no healthy feed available',
        liveTone: !circuit ? 'neutral' : backup === 2 ? 'tie' : lit ? 'ok' : 'bad',
        plain: '12 V COB LED load for Branch 2. Stays lit during a Branch 2 fault if Branch 1 is healthy.',
        spec: '12 V DC COB LED · ~2.4 W (~0.2 A)',
        net: backup === 2 ? 'tie' : 'load2',
      };
    }
    case 'U2.D10':
    case 'HC-05.TXD':
      return terminalInfo(id, UART_COMMAND_SIGNAL, telemetry ? 'signal' : 'off', 'uart');
    default:
      return {
        id: 'HC-05',
        title: 'HC-05 Bluetooth Serial Link',
        live: connection.kind === 'connected' ? `Transmitting live packets (${connection.label}, 9600 baud).`
          : connection.kind === 'demo' ? 'Simulator active (mirroring hardware Bluetooth packets).'
          : connection.kind === 'replay' ? 'Replaying recorded session telemetry.'
          : 'Waiting for Bluetooth COM port connection.',
        liveTone: connection.kind === 'connected' || connection.kind === 'demo' ? 'tie' : 'neutral',
        plain: 'Sends telemetry from Arduino D11 to the dashboard and forwards dashboard commands from HC-05 TXD to Arduino D10.',
        spec: 'Bluetooth SPP · 3.3 V · 9600 baud 8N1',
        net: 'uart',
      };
  }
}

interface WireProps {
  d: string;
  tone: NetTone;
  net: NetGroupId;
  flow?: boolean;
  current?: number;
  highlighted?: boolean;
}

export function Wire({ d, tone, net, flow = false, current = 1, highlighted = false }: WireProps) {
  const duration = Math.max(0.32, 1.3 - Math.min(5, Math.max(0, current)) / 5) + 's';
  return (
    <g className={`net-group net-${tone}${highlighted ? ' highlighted' : ''}`} data-net={net}>
      <path d={d} className="wire-base" />
      {flow && <path d={d} className="wire-flow" style={{ animationDuration: duration }} />}
    </g>
  );
}

export function PowerFlag5V({
  x, y, dir = 'up', active, highlighted,
}: {
  x: number; y: number; dir?: 'up' | 'left' | 'right'; active: boolean; highlighted: boolean;
}) {
  const tone: NetTone = active ? '5v' : 'off';
  if (dir === 'left') {
    return (
      <g className={`net-group net-${tone}${highlighted ? ' highlighted' : ''}`} data-net="5v">
        <path d={`M${x} ${y}h-14`} className="wire-base" />
        <line x1={x - 14} y1={y - 7} x2={x - 14} y2={y + 7} stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        <text x={x - 18} y={y + 3.5} textAnchor="end" className="sch-rail-tag" style={{ fontSize: '10px' }}>+5V</text>
      </g>
    );
  }
  if (dir === 'right') {
    return (
      <g className={`net-group net-${tone}${highlighted ? ' highlighted' : ''}`} data-net="5v">
        <path d={`M${x} ${y}h14`} className="wire-base" />
        <line x1={x + 14} y1={y - 7} x2={x + 14} y2={y + 7} stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        <text x={x + 19} y={y + 3.5} textAnchor="start" className="sch-rail-tag" style={{ fontSize: '10px' }}>+5V</text>
      </g>
    );
  }
  return (
    <g className={`net-group net-${tone}${highlighted ? ' highlighted' : ''}`} data-net="5v">
      <path d={`M${x} ${y}v-14`} className="wire-base" />
      <line x1={x - 9} y1={y - 14} x2={x + 9} y2={y - 14} stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <text x={x} y={y - 20} textAnchor="middle" className="sch-rail-tag" style={{ fontSize: '10px' }}>+5V</text>
    </g>
  );
}

export function GroundSymbol({
  x, y, dir = 'down', highlighted, flow = false, current = 1,
}: {
  x: number; y: number; dir?: 'down' | 'left'; highlighted: boolean; flow?: boolean; current?: number;
}) {
  const duration = Math.max(0.32, 1.3 - Math.min(5, Math.max(0, current)) / 5) + 's';
  if (dir === 'left') {
    return (
      <g className={`net-group net-gnd${highlighted ? ' highlighted' : ''}`} data-net="gnd">
        <path d={`M${x} ${y}h-13v10`} className="wire-base" />
        <line x1={x - 21} y1={y + 10} x2={x - 5} y2={y + 10} stroke="currentColor" strokeWidth="2.2" />
        <line x1={x - 18} y1={y + 14} x2={x - 8} y2={y + 14} stroke="currentColor" strokeWidth="2" />
        <line x1={x - 15} y1={y + 18} x2={x - 11} y2={y + 18} stroke="currentColor" strokeWidth="1.8" />
      </g>
    );
  }
  return (
    <g className={`net-group net-gnd${highlighted ? ' highlighted' : ''}`} data-net="gnd">
      <path d={`M${x} ${y}v14`} className="wire-base" />
      {flow && <path d={`M${x} ${y}v14`} className="wire-flow" style={{ animationDuration: duration }} />}
      <line x1={x - 9} y1={y + 14} x2={x + 9} y2={y + 14} stroke="currentColor" strokeWidth="2.2" />
      <line x1={x - 6} y1={y + 18} x2={x + 6} y2={y + 18} stroke="currentColor" strokeWidth="2" />
      <line x1={x - 3} y1={y + 22} x2={x + 3} y2={y + 22} stroke="currentColor" strokeWidth="1.8" />
    </g>
  );
}

export const UART_COMMAND_SIGNAL = {
  netName: 'HC-05 TXD → Arduino D10',
  voltage: '3.3 V logic',
  liveText: '9600-baud command line.',
  plain: 'Carries Bluetooth commands from the HC-05 transmit pin to Arduino SoftwareSerial RX.',
};

function componentLabel(id: string) {
  return id.replace(/^RV([12])(?=\.|$)/, 'Pot $1');
}

interface TerminalProps {
  id: string;
  x: number;
  y: number;
  netName: string;
  voltage: string;
  liveText: string;
  plain: string;
  tone: NetTone;
  netGroup: NetGroupId;
  onInspect: (data: InspectorData, pin: boolean) => void;
  onLeave: () => void;
}

function terminalInfo(id: string, { netName, voltage, liveText, plain }: typeof UART_COMMAND_SIGNAL, tone: NetTone, netGroup: NetGroupId): InspectorData {
  return {
    id,
    title: `Terminal ${componentLabel(id)} (${netName})`,
    live: liveText,
    liveTone: tone === 'fault' ? 'bad' : tone === 'backup' ? 'tie' : tone === 'off' ? 'neutral' : 'ok',
    plain,
    spec: `Net: ${netName} · ${voltage}`,
    net: netGroup,
  };
}

export function Terminal({ id, x, y, netName, voltage, liveText, plain, tone, netGroup, onInspect, onLeave }: TerminalProps) {
  const build = () => terminalInfo(id, { netName, voltage, liveText, plain }, tone, netGroup);

  return (
    <g
      className={`sch-terminal net-${tone}`}
      data-terminal={id}
      role="button"
      tabIndex={0}
      aria-label={`${componentLabel(id)}, ${netName}, ${voltage}, ${liveText}`}
      onPointerEnter={() => onInspect(build(), false)}
      onPointerLeave={onLeave}
      onFocus={() => onInspect(build(), false)}
      onClick={(e) => { e.stopPropagation(); onInspect(build(), true); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onInspect(build(), true); }
      }}
    >
      <circle cx={x} cy={y} r={9} className="term-hit" />
      <circle cx={x} cy={y} r={3.8} className="term-dot" />
    </g>
  );
}

export const CircuitStage = memo(function CircuitStage({
  telemetry,
  connection,
  expanded,
  onToggleExpand,
}: {
  telemetry: GridTelemetry | null;
  connection: Connection;
  expanded: boolean;
  onToggleExpand: () => void;
}) {
  const [hovered, setHovered] = useState<InspectorData | null>(null);
  const [pinned, setPinned] = useState<InspectorData | null>(null);
  const [probeMode, setProbeMode] = useState(false);
  const [comRefId, setComRefId] = useState('GND');
  const [layout, setLayout] = useState<CircuitLayout>(() => {
    try {
      const saved = localStorage.getItem('microgrid-circuit-layout');
      if (saved === 'split' || saved === 'workbench' || saved === 'three' || saved === 'twin') return saved;
      return 'twin';
    } catch {
      return 'twin';
    }
  });
  const hideTimer = useRef<number | undefined>(undefined);
  const hudHovered = useRef(false);

  const selectLayout = (next: CircuitLayout) => {
    setLayout(next);
    try { localStorage.setItem('microgrid-circuit-layout', next); } catch { /* ignore */ }
  };

  const prevRelays = useRef<[boolean | undefined, boolean | undefined]>([undefined, undefined]);
  const [sparkKeys, setSparkKeys] = useState<[number, number]>([0, 0]);

  useEffect(() => {
    const k1 = telemetry?.k1;
    const k2 = telemetry?.k2;
    const [p1, p2] = prevRelays.current;
    if ((p1 === true && k1 === false) || (p2 === true && k2 === false)) {
      setSparkKeys(([s1, s2]) => [
        p1 === true && k1 === false ? s1 + 1 : s1,
        p2 === true && k2 === false ? s2 + 1 : s2,
      ]);
    }
    prevRelays.current = [k1, k2];
  }, [telemetry?.k1, telemetry?.k2]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(null);
        setHovered(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const activeData = pinned ?? hovered;
  const activeNet = activeData?.net;

  const inspect = (data: InspectorData, isPin: boolean) => {
    window.clearTimeout(hideTimer.current);
    if (isPin) {
      setPinned((prev) => (prev?.id === data.id ? null : { ...data, pinned: true }));
    } else if (!pinned) {
      setHovered(data);
    }
  };

  const scheduleLeave = () => {
    if (pinned) return;
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!hudHovered.current) setHovered(null);
    }, 100);
  };

  const hoverComp = (id: string) => {
    const info = getComponentInfo(id, telemetry, connection);
    return {
      onPointerEnter: (_e: ReactPointerEvent) => inspect(info, false),
      onPointerLeave: scheduleLeave,
      onFocus: () => inspect(info, false),
      onClick: (e: React.MouseEvent) => { e.stopPropagation(); inspect(info, true); },
      onKeyDown: (e: ReactKeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inspect(info, true); }
      },
    };
  };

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
  const physics = solveMicrogridPhysics(telemetry);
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

  const liveHudData = activeData
    ? (activeData.id.includes('.') || activeData.id.startsWith('node')
      ? activeData
      : getComponentInfo(activeData.id, telemetry, connection))
    : null;
  const activeMeta = getCutoutMeta(liveHudData?.id ?? 'board');
  const vPlusProbe = resolveProbeVoltage(physics, liveHudData?.id ?? 'SW1.OUT');
  const vComProbe = resolveProbeVoltage(physics, comRefId);
  const probeDeltaV = vPlusProbe.voltage - vComProbe.voltage;

  const overviewStatus = !hasTelemetry
    ? 'Switch SW1 is open (Standby) — start Demo Mode or connect Bluetooth to energize.'
    : telemetry?.f1 && telemetry?.f2
      ? 'Dual fault latched — both breakers open, K3 backup disabled.'
      : backup
        ? `Branch ${backup} isolated — backup tie K3 keeps both lamps lit.`
        : 'Normal operation — K1 & K2 closed, feeding both 12 V COB loads.';

  return (
    <section className="panel schematic-panel" aria-labelledby="circuit-title">
      <div className="panel-head">
        <div className="schematic-head-left">
          <h2 id="circuit-title">Live Circuit Diagram</h2>
          <div className="circuit-view-segmented" role="group" aria-label="Circuit diagram layout">
            <button
              type="button"
              className="circuit-seg-btn"
              aria-pressed={layout === 'twin'}
              onClick={() => selectLayout('twin')}
              title="1:1 physical board wiring layout"
            >
              Board Twin
            </button>
            <button
              type="button"
              className="circuit-seg-btn"
              aria-pressed={layout === 'split'}
              onClick={() => selectLayout('split')}
              title="Split Power stage and Control/Telemetry schematic"
            >
              Power &amp; Control
            </button>
            <button
              type="button"
              className="circuit-seg-btn"
              aria-pressed={layout === 'workbench'}
              onClick={() => selectLayout('workbench')}
              title="Photorealistic Wokwi & PCB Workbench with live MNA physics"
            >
              Workbench
            </button>
            <button
              type="button"
              className="circuit-seg-btn"
              aria-pressed={layout === 'three'}
              onClick={() => selectLayout('three')}
              title="Interactive Three.js 3D Digital Twin with X-Ray relay cutaway"
            >
              3D Twin
            </button>
          </div>
        </div>
        <div className="schematic-head-right">
          <div className="schematic-legend" aria-label="Wire color key">
            <span style={{ color: 'var(--net-vb)' }}><i />+VB</span>
            <span style={{ color: 'var(--net-5v)' }}><i />+5V</span>
            <span style={{ color: 'var(--net-signal)' }}><i />Sig</span>
            <span style={{ color: 'var(--net-backup)' }}><i />Bkup</span>
            <span style={{ color: 'var(--net-fault)' }}><i />Trip</span>
            <span style={{ color: 'var(--net-gnd)' }}><i />GND</span>
          </div>
          <button
            type="button"
            className={`probe-btn${probeMode ? ' is-active' : ''}`}
            aria-pressed={probeMode}
            onClick={() => setProbeMode((p) => !p)}
            title="Toggle MNA Virtual Multimeter Probe"
          >
            {probeMode ? `Probe ${probeDeltaV.toFixed(2)}V` : 'Probe'}
          </button>
          <button
            className="expand-btn"
            aria-pressed={expanded}
            onClick={onToggleExpand}
            title="Expand or restore circuit view (Z)"
          >
            {expanded ? 'Show Panels' : 'Expand Circuit'}
          </button>
        </div>
      </div>

      <div className={`schematic-stage-body${expanded ? ' is-expanded' : ''}`}>
        <div
          className="schematic-canvas-wrap"
          onClick={() => { setPinned(null); setHovered(null); }}
        >
          {layout === 'three' ? (
            <Suspense fallback={<div className="scene3d-loading">Loading 3D Digital Twin…</div>}>
              <Scene3DTwin
                telemetry={telemetry}
                connection={connection}
                physics={physics}
                probeMode={probeMode}
                activeData={activeData}
                sparkKeys={sparkKeys}
                hoverComp={hoverComp}
                inspect={inspect}
                scheduleLeave={scheduleLeave}
              />
            </Suspense>
          ) : layout === 'workbench' ? (
            <WorkbenchSchematicSvg
              expanded={expanded}
              telemetry={telemetry}
              connection={connection}
              physics={physics}
              probeMode={probeMode}
              activeData={activeData}
              activeNet={activeNet}
              sparkKeys={sparkKeys}
              hoverComp={hoverComp}
              inspect={inspect}
              scheduleLeave={scheduleLeave}
            />
          ) : layout === 'split' ? (
            <SplitSchematicSvg
              expanded={expanded}
              telemetry={telemetry}
              connection={connection}
              physics={physics}
              probeMode={probeMode}
              activeData={activeData}
              activeNet={activeNet}
              sparkKeys={sparkKeys}
              hoverComp={hoverComp}
              inspect={inspect}
              scheduleLeave={scheduleLeave}
            />
          ) : (
            <svg
              className={`circuit-svg${probeMode ? ' is-probe-cursor' : ''}`}
              viewBox="0 0 1168 644"
              preserveAspectRatio={expanded ? 'xMinYMid meet' : 'xMidYMid meet'}
              role="group"
              aria-label="Interactive self-healing microgrid circuit schematic"
            >
          {/* ================= 1. MAIN POWER BUSBAR (+VB 11.1 V — STOPS PULSING INTO TRIPPED BREAKERS) ================= */}
          <Wire d="M128 72V40H168" tone="vb" net="vb" flow={hasTelemetry} current={1.6} highlighted={activeNet === 'vb'} />
          <Wire d="M228 40H648" tone={vbTone} net="vb" flow={hasTelemetry} current={1.6} highlighted={activeNet === 'vb'} />
          <Wire d="M648 40H896V176" tone={!hasTelemetry ? 'off' : k1Closed ? 'vb' : 'fault'} net="vb" flow={Boolean(k1Closed)} current={b1} highlighted={activeNet === 'vb'} />
          <Wire d="M334 40V72" tone={vbTone} net="vb" flow={hasTelemetry} current={1.6} highlighted={activeNet === 'vb'} />
          <Wire d="M522 40V148" tone={vbTone} net="vb" flow={hasTelemetry} current={1.6} highlighted={activeNet === 'vb'} />
          <Wire d="M648 40V346H896V396" tone={!hasTelemetry ? 'off' : k2Closed ? 'vb' : 'fault'} net="vb" flow={Boolean(k2Closed)} current={b2} highlighted={activeNet === 'vb'} />
          <text className="sch-rail-tag net-vb" x="304" y="25" style={{ opacity: hasTelemetry ? 1 : 0.45 }}>
            +VB · 11.1 V ({hasTelemetry ? 'ENERGIZED BUS' : 'SWITCH OPEN — OFF'})
          </text>

          {[[334, 40], [522, 40], [648, 40]].map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="3.6" fill={hasTelemetry ? 'var(--net-vb)' : 'var(--net-off)'} />
          ))}

          {/* ================= 2. CLOSED-LOOP 0 V COMMON GND RETURN -> BT1 − ================= */}
          <Wire
            d="M1118 192H1144V612H26V136H92 M1118 412H1144 M334 154V164H26"
            tone="gnd"
            net="gnd"
            flow={lp1Lit || lp2Lit}
            current={lp1Lit || lp2Lit ? Math.max(0.8, (lp1Lit ? b1 : 0) + (lp2Lit ? b2 : 0)) : 0}
            highlighted={activeNet === 'gnd'}
          />
          <Wire d="M522 514V612 M932 584V612" tone="gnd" net="gnd" highlighted={activeNet === 'gnd'} />
          {[[1144, 412], [26, 164], [522, 612], [932, 612]].map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="3.2" fill="var(--net-gnd)" />
          ))}
          {(lp1Lit || lp2Lit) && (
            <g fill="var(--cad-secondary)">
              <polygon points="622,608 612,612 622,616" />
              <polygon points="22,366 26,356 30,366" />
            </g>
          )}
          <text className="sch-sub" x="580" y="631" textAnchor="middle" style={{ fill: 'var(--net-off-ink)' }}>
            0 V COMMON GND RETURN (LP1 / LP2 − → U1 IN−/OUT− → BT1 −)
          </text>

          {/* +5V Distribution Flags & Secondary Module Local Grounds */}
          <PowerFlag5V x={406} y={114} dir="right" active={hasTelemetry} highlighted={activeNet === '5v'} />

          {/* Column 1 Left Rail (+5V & Local GND clear of x=26 bus) */}
          <PowerFlag5V x={92} y={214} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
          <GroundSymbol x={92} y={248} dir="left" highlighted={activeNet === 'gnd'} />
          <PowerFlag5V x={92} y={316} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
          <GroundSymbol x={92} y={350} dir="left" highlighted={activeNet === 'gnd'} />
          <PowerFlag5V x={92} y={422} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
          <GroundSymbol x={92} y={464} dir="left" highlighted={activeNet === 'gnd'} />

          {/* Column 3 Relay Rail (+5V & Local GND) */}
          <PowerFlag5V x={720} y={168} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
          <GroundSymbol x={720} y={210} dir="left" highlighted={activeNet === 'gnd'} />
          <PowerFlag5V x={720} y={278} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
          <GroundSymbol x={720} y={320} dir="left" highlighted={activeNet === 'gnd'} />
          <PowerFlag5V x={720} y={388} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />
          <GroundSymbol x={720} y={430} dir="left" highlighted={activeNet === 'gnd'} />

          {/* HC-05 +5V Pin */}
          <PowerFlag5V x={842} y={533} dir="left" active={hasTelemetry} highlighted={activeNet === '5v'} />

          {/* ================= 3. CLEAN ORTHOGONAL SIGNAL TRACES & UNUSED STUBS ================= */}
          <Wire d="M276 226H420" tone={sigTone} net="rv1" highlighted={activeNet === 'rv1'} />
          <Wire d="M276 328H420" tone={sigTone} net="rv2" highlighted={activeNet === 'rv2'} />
          <Wire d="M276 424H420 M276 454H420" tone={sigTone} net="i2c" highlighted={activeNet === 'i2c'} />

          {/* Unused external reset pin */}
          <line x1="402" y1="494" x2="420" y2="494" stroke="var(--net-off)" strokeWidth="1.6" strokeDasharray="3 3" />
          <path d="M394 490l7 8m0-8l-7 8" stroke="var(--net-fault)" strokeWidth="1.5" />
          <text className="sch-sub" x="389" y="497" textAnchor="end" style={{ fontSize: '9.5px' }}>N/C (No ext switch)</text>

          {/* Relay Control Signals */}
          <Wire d="M624 186H720" tone={!hasTelemetry ? 'off' : k1Closed ? '5v' : 'fault'} net="d4" highlighted={activeNet === 'd4'} />
          <Wire d="M624 296H720" tone={!hasTelemetry ? 'off' : k3Closed ? 'backup' : 'signal'} net="d6" highlighted={activeNet === 'd6'} />
          <Wire d="M624 406H720" tone={!hasTelemetry ? 'off' : k2Closed ? '5v' : 'fault'} net="d5" highlighted={activeNet === 'd5'} />

          {/* UART command and telemetry wires. The gap marks an unconnected crossing. */}
          <Wire d="M842 563H746V553 M746 543V450H624" tone={sigTone} net="uart" highlighted={activeNet === 'uart'} />
          <Wire d="M624 490H720V548H842" tone={sigTone} net="uart" highlighted={activeNet === 'uart'} />

          {/* ================= 4. LOAD & BACKUP TIE PATHS ================= */}
          <g style={branch1ThermalStroke ? { color: branch1ThermalStroke } : undefined}>
            <Wire d="M944 192H984" tone={load1Tone} net="load1" flow={Boolean(k1Closed)} current={b1} highlighted={activeNet === 'load1'} />
          </g>
          <Wire d="M984 192H1032" tone={load1AfterNodeTone} net={backup === 1 ? 'tie' : 'load1'} flow={lp1Lit} current={backup === 1 ? b2 : b1} highlighted={activeNet === 'load1' || activeNet === 'tie'} />

          <g style={branch2ThermalStroke ? { color: branch2ThermalStroke } : undefined}>
            <Wire d="M944 412H1008" tone={load2Tone} net="load2" flow={Boolean(k2Closed)} current={b2} highlighted={activeNet === 'load2'} />
          </g>
          <Wire d="M1008 412H1032" tone={load2AfterNodeTone} net={backup === 2 ? 'tie' : 'load2'} flow={lp2Lit} current={backup === 2 ? b1 : b2} highlighted={activeNet === 'load2' || activeNet === 'tie'} />

          <Wire
            d={backup === 1 ? 'M1008 412V320H944 M944 282H984V192' : 'M984 192V282H944 M944 320H1008V412'}
            tone={tieTone}
            net="tie"
            flow={Boolean(backup)}
            current={backup === 1 ? b2 : b1}
            highlighted={activeNet === 'tie'}
          />

          {/* Directional Power Arrows */}
          {k1Closed && <polygon points="956,187 966,192 956,197" fill="var(--net-vb)" />}
          {lp1Lit && <polygon points="1006,187 1016,192 1006,197" fill={backup === 1 ? 'var(--net-backup)' : 'var(--net-vb)'} />}
          {k2Closed && <polygon points="962,407 972,412 962,417" fill="var(--net-vb)" />}
          {lp2Lit && <polygon points="1014,407 1024,412 1014,417" fill={backup === 2 ? 'var(--net-backup)' : 'var(--net-vb)'} />}

          {/* Live Inline Branch Current / Isolation Badges */}
          {hasTelemetry && (
            <g>
              <rect x="948" y="152" width="64" height="18" rx="4" fill="var(--cad-box)" stroke={k1Closed ? 'var(--net-vb)' : 'var(--net-fault)'} strokeWidth="1.2" />
              <text x="980" y="164.5" textAnchor="middle" fontFamily="var(--sans)" fontSize="9.5" fontWeight="700" fill={k1Closed ? 'var(--net-vb)' : 'var(--net-fault)'}>
                {k1Closed ? `${b1.toFixed(2)} A` : 'OPEN · 0 A'}
              </text>

              <rect x="948" y="372" width="64" height="18" rx="4" fill="var(--cad-box)" stroke={k2Closed ? 'var(--net-vb)' : 'var(--net-fault)'} strokeWidth="1.2" />
              <text x="980" y="384.5" textAnchor="middle" fontFamily="var(--sans)" fontSize="9.5" fontWeight="700" fill={k2Closed ? 'var(--net-vb)' : 'var(--net-fault)'}>
                {k2Closed ? `${b2.toFixed(2)} A` : 'OPEN · 0 A'}
              </text>
            </g>
          )}

          {backup && (
            <g>
              {backup === 1
                ? <polygon points="979,240 984,230 989,240" fill="var(--net-backup)" />
                : <polygon points="1003,360 1008,370 1013,360" fill="var(--net-backup)" />}
              <rect x="948" y="290" width="90" height="22" rx="4" fill="var(--cad-box)" stroke="var(--net-backup)" strokeWidth="1.4" />
              <text x="993" y="305" textAnchor="middle" className="sch-rail-tag net-backup" style={{ fontSize: '9.5px' }}>
                {backup === 1 ? 'BACKUP ↑ LP1' : 'BACKUP ↓ LP2'}
              </text>
            </g>
          )}

          {/* ================= 5. STRUCTURED HARDWARE CARDS (1:1 BOARD FIDELITY) ================= */}
          {/* BT1 Battery Pack Card */}
          <g className={`sch-interactive${activeData?.id === 'BT1' ? ' is-active' : ''}`} data-component="BT1" role="button" tabIndex={0} aria-label="BT1 Battery Pack" {...hoverComp('BT1')}>
            <rect className="sch-box" x="92" y="72" width="152" height="82" rx="7" />
            <rect className="sch-card-head" x="93" y="73" width="150" height="22" rx="6" />
            <line className="sch-card-divider" x1="92" y1="95" x2="244" y2="95" />
            <text className="sch-id" x="102" y="88">BT1 · BATTERY</text>
            <text className="sch-badge-text" x="234" y="88" textAnchor="end" fill="var(--net-vb)">11.1 V</text>

            <line className="sch-sym" x1="112" y1="108" x2="144" y2="108" strokeWidth="2" />
            <line className="sch-sym" x1="119" y1="116" x2="137" y2="116" strokeWidth="3.2" />
            <line className="sch-sym" x1="112" y1="124" x2="144" y2="124" strokeWidth="2" />
            <line className="sch-sym" x1="119" y1="132" x2="137" y2="132" strokeWidth="3.2" />
            <line className="sch-sym" x1="112" y1="140" x2="144" y2="140" strokeWidth="2" />
            <line className="sch-sym" x1="119" y1="148" x2="137" y2="148" strokeWidth="3.2" />
            <text className="sch-pin-label" x="100" y="111" fill="var(--net-vb)">+</text>
            <text className="sch-pin-label" x="100" y="140">−</text>

            <text className="sch-title" x="156" y="120">3×18650 Pack</text>
            <text className="sch-sub" x="156" y="137">1200 mAh</text>
          </g>

          {/* SW1 KCD1 Rocker Switch Housing (Visibly Open when Standby / Closed when Active) */}
          <g className={`sch-interactive${activeData?.id === 'SW1' ? ' is-active' : ''}`} data-component="SW1" role="button" tabIndex={0} aria-label="SW1 Main Rocker Switch" {...hoverComp('SW1')}>
            <rect className="sch-box" x="158" y="29" width="80" height="21" rx="5" />
            <line
              x1="168"
              y1="40"
              x2={hasTelemetry ? '228' : '222'}
              y2={hasTelemetry ? '38' : '25'}
              stroke={hasTelemetry ? 'var(--net-vb)' : 'var(--cad-muted)'}
              strokeWidth="2.6"
              strokeLinecap="round"
            />
            <text className="sch-pin-label" x="198" y="21" textAnchor="middle" style={{ fill: hasTelemetry ? 'var(--net-vb)' : 'var(--cad-muted)' }}>
              {hasTelemetry ? 'SW1 · KCD1 ON' : 'SW1 · OFF'}
            </text>
          </g>

          {/* U1 LM2596 Buck Converter Card (Explicit IN+ / OUT+ / Shared GND) */}
          <g className={`sch-interactive${activeData?.id === 'U1' ? ' is-active' : ''}`} data-component="U1" role="button" tabIndex={0} aria-label="U1 LM2596 Buck Converter" {...hoverComp('U1')}>
            <rect className="sch-box" x="258" y="72" width="148" height="82" rx="7" />
            <rect className="sch-card-head" x="259" y="73" width="146" height="22" rx="6" />
            <line className="sch-card-divider" x1="258" y1="95" x2="406" y2="95" />
            <text className="sch-id" x="268" y="88">U1 · LM2596</text>
            <text className="sch-badge-text" x="396" y="88" textAnchor="end" fill={hasTelemetry ? 'var(--net-5v)' : 'var(--cad-muted)'}>
              {hasTelemetry ? 'BUCK 5V' : 'OFF'}
            </text>

            <text className="sch-pin-label" x="334" y="106" textAnchor="middle" style={{ fontSize: '9px' }}>IN+</text>
            <text className="sch-pin-label" x="398" y="117" textAnchor="end" style={{ fontSize: '9px' }}>OUT+</text>
            <path className="sch-sym" d="M270 120q5 -7 10 0q5 -7 10 0q5 -7 10 0" />
            <text className="sch-title" x="308" y="124">5.0 V · 3 A</text>
            <text className="sch-sub" x="334" y="143" textAnchor="middle">IN− / OUT− (GND)</text>
          </g>

          {/* RV1 & RV2 Potentiometer Cards */}
          {[0, 1].map((idx) => {
            const id = idx === 0 ? 'RV1' : 'RV2';
            const y = idx === 0 ? 186 : 288;
            const amps = idx === 0 ? telemetry?.b1 : telemetry?.b2;
            const over = amps !== undefined && amps > 3;
            const angle = -130 + 52 * (amps ?? 0);
            return (
              <g key={id} className={`sch-interactive${activeData?.id === id ? ' is-active' : ''}`} data-component={id} role="button" tabIndex={0} aria-label={`Branch ${idx + 1} potentiometer`} {...hoverComp(id)}>
                <rect className="sch-box" x="92" y={y} width="184" height="82" rx="7" />
                <rect className="sch-card-head" x="93" y={y + 1} width="182" height="22" rx="6" />
                <line className="sch-card-divider" x1="92" y1={y + 23} x2="276" y2={y + 23} />
                <text className="sch-id" x="102" y={y + 16}>POT {idx + 1}</text>
                <text className="sch-badge-text" x="266" y={y + 16} textAnchor="end" fill="var(--cad-muted)">10 kΩ</text>

                <text className="sch-title" x="102" y={y + 41}>Branch {idx + 1} Load</text>
                <text className="sch-sub" x="102" y={y + 57} style={{ fill: over ? 'var(--net-fault)' : amps !== undefined ? 'var(--cad-ink)' : undefined, fontWeight: 700 }}>
                  {amps === undefined ? '0–5.00 A range' : `${amps.toFixed(2)} A`}
                </text>
                <text className="sch-pin-label" x="102" y={y + 72}>0–5 V → A{idx}</text>

                <circle className="pot-dial" cx="250" cy={y + 52} r="13" />
                <path d={`M ${250 + 13 * Math.cos((-90 + 26) * Math.PI / 180)} ${y + 52 + 13 * Math.sin((-90 + 26) * Math.PI / 180)} A 13 13 0 0 1 ${250 + 13 * Math.cos((-90 + 130) * Math.PI / 180)} ${y + 52 + 13 * Math.sin((-90 + 130) * Math.PI / 180)}`}
                  fill="none" stroke="var(--net-fault)" strokeWidth="2.1" opacity={hasTelemetry ? 0.85 : 0.22} />
                <path
                  className="pot-needle"
                  d={`M250 ${y + 52}v-8.5`}
                  style={{ stroke: hasTelemetry ? 'var(--net-signal)' : 'var(--net-off)', strokeWidth: 2 }}
                  transform={`rotate(${angle} 250 ${y + 52})`}
                />
                <circle cx="250" cy={y + 52} r="2.2" fill={hasTelemetry ? 'var(--cad-ink)' : 'var(--cad-muted)'} />
              </g>
            );
          })}

          {/* LCD1 16x2 Display Card with PCF8574 I2C Backpack Pinout */}
          <g className={`sch-interactive${activeData?.id === 'LCD1' ? ' is-active' : ''}`} data-component="LCD1" role="button" tabIndex={0} aria-label="LCD1 16x2 I2C Display" {...hoverComp('LCD1')}>
            <rect className="sch-box" x="92" y="390" width="184" height="98" rx="7" />
            <rect className="sch-card-head" x="93" y="391" width="182" height="22" rx="6" />
            <line className="sch-card-divider" x1="92" y1="413" x2="276" y2="413" />
            <text className="sch-id" x="102" y="406">LCD1 · 16×2 I²C</text>
            <text className="sch-badge-text" x="266" y="406" textAnchor="end" fill={hasTelemetry ? 'var(--net-signal)' : 'var(--cad-muted)'}>0x27</text>

            <rect
              x="101"
              y="420"
              width="146"
              height="60"
              rx="4.5"
              fill={hasTelemetry ? '#0b2566' : 'var(--cad-box-subtle)'}
              stroke={hasTelemetry ? '#3b82f6' : 'var(--cad-stroke)'}
              strokeWidth="1.5"
            />
            <rect x="104" y="423" width="140" height="54" rx="3" fill="none" stroke={hasTelemetry ? 'rgba(186, 230, 253, 0.22)' : 'transparent'} strokeWidth="0.9" />
            <text x="110" y="444" fill={hasTelemetry ? '#e0f2fe' : 'var(--cad-muted)'} fontFamily="var(--mono)" fontSize="10.5" fontWeight="600">
              {hasTelemetry ? lcd1.slice(0, 16) : 'LCD UNPOWERED'}
            </text>
            <text x="110" y="464" fill={hasTelemetry ? '#e0f2fe' : 'var(--cad-muted)'} fontFamily="var(--mono)" fontSize="10.5" fontWeight="600">
              {hasTelemetry ? lcd2.slice(0, 16) : 'SWITCH SW1 OFF'}
            </text>
            <text className="sch-pin-label" x="270" y="427" textAnchor="end" style={{ fontSize: '9px' }}>SDA</text>
            <text className="sch-pin-label" x="270" y="457" textAnchor="end" style={{ fontSize: '9px' }}>SCL</text>
            <circle cx="97" cy="482" r="1.8" fill="var(--cad-muted)" opacity="0.55" />
            <circle cx="270" cy="482" r="1.8" fill="var(--cad-muted)" opacity="0.55" />
          </g>

          {/* ================= 6. ARDUINO UNO (U2 — REAL HARDWARE CONTROLS + UNUSED PINS) ================= */}
          <g className={`sch-interactive${activeData?.id === 'U2' ? ' is-active' : ''}`} data-component="U2" role="button" tabIndex={0} aria-label="U2 Arduino Uno" {...hoverComp('U2')}>
            <rect className="sch-box" x="420" y="148" width="204" height="366" rx="8" />
            <rect className="sch-card-head" x="421" y="149" width="202" height="24" rx="7" />
            <line className="sch-card-divider" x1="420" y1="173" x2="624" y2="173" />

            {/* Real USB-B Port (Unplugged in battery mode) + Barrel Jack (Unplugged via VIN) */}
            <rect x="410" y="182" width="16" height="24" rx="2" fill="#475569" stroke="#94a3b8" strokeWidth="1" />
            <rect x="444" y="142" width="22" height="12" rx="2" fill="#1e293b" stroke="#64748b" strokeWidth="1" />

            <text className="sch-id" x="432" y="165">U2 · ARDUINO UNO</text>
            <text className="sch-badge-text" x="614" y="165" textAnchor="end" fill="var(--net-signal)">5V LOGIC</text>

            {/* Built-in ON Green Power LED (Cleanly spaced away from VIN & D4) */}
            <circle cx="584" cy="218" r="3.6" fill={hasTelemetry ? 'var(--net-5v)' : 'var(--cad-divider)'} />
            <text className="sch-pin-label" x="576" y="221" textAnchor="end" style={{ fontSize: '9px' }}>ON</text>

            <text className="sch-pin-label" x="522" y="191" textAnchor="middle">VIN (+VB)</text>
            <text className="sch-title" x="522" y="218" textAnchor="middle">ATmega328P</text>
            <text className="sch-sub" x="522" y="234" textAnchor="middle">Trip &gt;3.00 A · 1.0 s</text>

            {/* DIP Package */}
            <rect x="498" y="260" width="48" height="100" rx="4" fill="var(--cad-box-subtle)" stroke="var(--cad-stroke)" strokeWidth="1.2" />
            <path d="M516 260a6 6 0 0 0 12 0" fill="none" stroke="var(--cad-stroke)" strokeWidth="1.2" />
            {[0, 1, 2, 3, 4, 5, 6].map((pinIdx) => (
              <g key={pinIdx}>
                <rect x="492" y={272 + pinIdx * 12} width="6" height="4" fill="var(--cad-muted)" />
                <rect x="546" y={272 + pinIdx * 12} width="6" height="4" fill="var(--cad-muted)" />
              </g>
            ))}
            <text x="522" y="312" textAnchor="middle" fill="var(--cad-muted)" fontFamily="var(--sans)" fontSize="8.5" fontWeight="600" letterSpacing="0.06em" transform="rotate(-90 522 312)">ATMEGA328P</text>

            {/* Built-in TX Activity LED */}
            <circle cx="566" cy="466" r="3.6" fill={hasTelemetry ? 'var(--net-backup)' : 'var(--cad-divider)'} />
            <text className="sch-pin-label" x="558" y="469" textAnchor="end" style={{ fontSize: '9px' }}>TX</text>

            <text className="sch-pin-label" x="522" y="504" textAnchor="middle">GND</text>

            <text className="sch-pin-label" x="432" y="230">A0 (I1)</text>
            <text className="sch-pin-label" x="432" y="332">A1 (I2)</text>
            <text className="sch-pin-label" x="432" y="428">A4 SDA</text>
            <text className="sch-pin-label" x="432" y="458">A5 SCL</text>
            <text className="sch-pin-label" x="432" y="497">D2 Soft RST</text>

            <text className="sch-pin-label" x="610" y="190" textAnchor="end">D4 (K1)</text>
            <text className="sch-pin-label" x="610" y="300" textAnchor="end">D6 (K3)</text>
            <text className="sch-pin-label" x="610" y="410" textAnchor="end">D5 (K2)</text>
            <text className="sch-pin-label" x="610" y="454" textAnchor="end">D10 (RX)</text>
            <text className="sch-pin-label" x="610" y="494" textAnchor="end">D11 TX</text>
          </g>

          {/* On-Board Physical Arduino MCU Reset Pushbutton (Separate Interactive Hit Target) */}
          <g
            className={`sch-interactive${activeData?.id === 'U2.RST' ? ' is-active' : ''}`}
            data-component="U2.RST"
            role="button"
            tabIndex={0}
            aria-label="Arduino On-Board Reset Pushbutton"
            {...hoverComp('U2.RST')}
          >
            <rect className="sch-box" x="436" y="182" width="32" height="22" rx="4" />
            <circle cx="452" cy="193" r="5" fill="#e2e8f0" stroke="#475569" strokeWidth="1.3" />
            <text className="sch-sub" x="452" y="214" textAnchor="middle" style={{ fontSize: '8.5px', fontWeight: 600 }}>RST</text>
          </g>

          {/* ================= 7. RELAY MODULES (COLUMN 3 — PWR & IN LEDS + N/C MARKERS) ================= */}
          {([
            { id: 'K1', branch: 1, top: 136, closed: k1Closed, pin: 'D4', amps: backup === 2 ? b1 + b2 : b1, sparkKey: sparkKeys[0] },
            { id: 'K2', branch: 2, top: 356, closed: k2Closed, pin: 'D5', amps: backup === 1 ? b1 + b2 : b2, sparkKey: sparkKeys[1] },
          ] as const).map(({ id, branch, top, closed, pin, amps, sparkKey }) => {
            const yCom = top + 56;
            const yNo = top + 40;
            const yNc = top + 74;
            const stateClass = closed === true ? 'is-closed' : closed === false ? 'is-tripped' : '';
            const statusText = closed === true ? 'CLOSED' : closed === false ? 'TRIPPED' : 'STANDBY';
            const statusColor = closed === true ? 'var(--net-5v)' : closed === false ? 'var(--net-fault)' : 'var(--cad-muted)';
            const coilColor = closed === true ? 'var(--net-5v)' : closed === false ? 'var(--net-fault)' : 'var(--net-off-ink)';
            const duration = Math.max(0.32, 1.3 - Math.min(5, Math.max(0, amps)) / 5) + 's';

            return (
              <g key={id} className={`sch-interactive sch-relay ${stateClass}${activeData?.id === id ? ' is-active' : ''}`}
                data-component={id} role="button" tabIndex={0} aria-label={`${id} Branch ${branch} Breaker`}
                {...hoverComp(id)}>
                <rect className="sch-box" x="720" y={top} width="224" height="90" rx="7" />
                <rect className="sch-card-head" x="721" y={top + 1} width="222" height="22" rx="6" />
                <line className="sch-card-divider" x1="720" y1={top + 23} x2="944" y2={top + 23} />

                <text className="sch-id" x="730" y={top + 16}>{id}</text>
                <text className="sch-badge-text" x="876" y={top + 16} textAnchor="end" fill={statusColor}>{statusText}</text>

                <text className="sch-pin-label" x="728" y={top + 35}>VCC</text>
                <text className="sch-pin-label" x="728" y={top + 53}>IN</text>
                <text className="sch-pin-label" x="728" y={top + 77}>GND</text>

                {/* Electromagnetic Coil + Real HW-307 PWR & IN Status LEDs */}
                <rect x="758" y={top + 35} width="15" height="30" rx="3" fill="var(--cad-bg)" stroke={coilColor} strokeWidth="1.5" />
                <path d={`M760 ${top + 43}h11 M760 ${top + 50}h11 M760 ${top + 57}h11`} stroke={coilColor} strokeWidth="1.5" />
                <circle cx="761" cy={top + 75} r="2.6" fill={hasTelemetry ? 'var(--net-5v)' : 'var(--cad-divider)'} />
                <circle cx="770" cy={top + 75} r="2.6" fill={closed === true ? 'var(--net-vb)' : closed === false ? 'var(--net-fault)' : 'var(--cad-divider)'} />
                <line x1="774" y1={yCom} x2="870" y2={yCom} stroke={coilColor} strokeWidth="1.1" strokeDasharray="2 3" opacity="0.55" />

                <text className="sch-sub" x="784" y={top + 43}>Board #{branch}</text>
                <text className="sch-sub" x="784" y={top + 76}>{closed === undefined ? `${pin}: —` : closed ? `${pin}: LOW` : `${pin}: HIGH`}</text>

                {/* Right Contact Bay + Unused NC Marker */}
                <text className="sch-pin-label" x="884" y={yNo + 3} textAnchor="end">NO</text>
                <text className="sch-pin-label" x="884" y={yNc + 3} textAnchor="end">NC ×</text>
                <text className="sch-pin-label" x="936" y={yCom - 13} textAnchor="end">COM</text>

                <path
                  className={`relay-arm ${closed === true ? 'closed' : closed === false ? 'open' : 'standby'}`}
                  style={{ transformOrigin: `944px ${yCom}px`, transform: `rotate(${closed === true ? '19deg' : '-22deg'})` }}
                  d={`M944 ${yCom}h-50`}
                />
                {closed === true && (
                  <path
                    d={`M896 ${yNo} L944 ${yCom}`}
                    className="wire-flow"
                    style={{ animationDuration: duration }}
                  />
                )}
                {sparkKey > 0 && closed === false && (
                  <g key={sparkKey} className="trip-spark">
                    <path d={`M896 ${yNo}l-7 -6m12 -2l3 -9m6 11l8 -4`} />
                  </g>
                )}
              </g>
            );
          })}

          {/* K3 Backup Tie Relay */}
          <g className={`sch-interactive sch-relay ${k3Closed ? 'is-tie-on' : ''}${activeData?.id === 'K3' ? ' is-active' : ''}`}
            data-component="K3" role="button" tabIndex={0} aria-label="K3 Backup Tie Relay"
            {...hoverComp('K3')}>
            <rect className="sch-box" x="720" y="246" width="224" height="90" rx="7" />
            <rect className="sch-card-head" x="721" y="247" width="222" height="22" rx="6" />
            <line className="sch-card-divider" x1="720" y1="269" x2="944" y2="269" />

            <text className="sch-id" x="730" y="262">K3 · TIE</text>
            <text className="sch-badge-text" x="876" y="262" textAnchor="end" fill={k3Closed ? 'var(--net-backup)' : 'var(--cad-muted)'}>
              {k3Closed ? 'TIE CLOSED' : hasTelemetry ? 'OPEN' : 'STANDBY'}
            </text>

            <text className="sch-pin-label" x="728" y="281">VCC</text>
            <text className="sch-pin-label" x="728" y="299">IN</text>
            <text className="sch-pin-label" x="728" y="323">GND</text>

            <rect x="758" y="281" width="15" height="30" rx="3" fill="var(--cad-bg)" stroke={k3Closed ? 'var(--net-backup)' : 'var(--net-off-ink)'} strokeWidth="1.5" />
            <path d="M760 289h11 M760 296h11 M760 303h11" stroke={k3Closed ? 'var(--net-backup)' : 'var(--net-off-ink)'} strokeWidth="1.5" />
            <circle cx="761" cy="321" r="2.6" fill={hasTelemetry ? 'var(--net-5v)' : 'var(--cad-divider)'} />
            <circle cx="770" cy="321" r="2.6" fill={k3Closed ? 'var(--net-backup)' : 'var(--cad-divider)'} />
            <line x1="774" y1="302" x2="870" y2="302" stroke={k3Closed ? 'var(--net-backup)' : 'var(--net-off-ink)'} strokeWidth="1.1" strokeDasharray="2 3" opacity="0.55" />

            <text className="sch-sub" x="784" y="289">Board: BACK UP</text>
            <text className="sch-sub" x="784" y="322">{k3Closed === undefined ? 'D6: —' : k3Closed ? 'D6: LOW' : 'D6: HIGH'}</text>

            <text className="sch-pin-label" x="937" y="277" textAnchor="end">COM</text>
            <text className="sch-pin-label" x="937" y="331" textAnchor="end">NO</text>
            <text className="sch-pin-label" x="886" y="329" textAnchor="middle">NC ×</text>
            <line x1="912" y1="282" x2="944" y2="282" stroke={k3Closed ? 'var(--net-backup)' : 'var(--net-off)'} strokeWidth="2.5" />
            <line x1="912" y1="320" x2="944" y2="320" stroke={k3Closed ? 'var(--net-backup)' : 'var(--net-off)'} strokeWidth="2.5" />
            <path
              className={`relay-arm ${k3Closed ? 'tie-closed' : 'tie-open'}`}
              style={{ transformOrigin: '912px 282px', transform: `rotate(${k3Closed ? '0deg' : '38deg'})` }}
              d="M912 282v38"
            />
          </g>

          {/* ================= 8. STRUCTURED COB LED MODULES (COLUMN 4 -> CLOSED GND BUS) ================= */}
          {[1, 2].map((branch) => {
            const id = `LP${branch}`;
            const top = branch === 1 ? 148 : 368;
            const cy = top + 54;
            const lit = branch === 1 ? lp1Lit : lp2Lit;
            const viaBackup = backup === branch;
            const statusColor = viaBackup ? 'var(--net-backup)' : lit ? 'var(--net-vb)' : 'var(--cad-muted)';
            const statusLabel = !hasTelemetry ? '12 V' : viaBackup ? 'BKUP' : lit ? 'ON' : 'OFF';

            return (
              <g key={id} className={`sch-interactive${activeData?.id === id ? ' is-active' : ''}`}
                data-component={id} role="button" tabIndex={0} aria-label={`${id} Branch ${branch} Lamp`}
                {...hoverComp(id)}>
                <rect className="sch-box" x="1032" y={top} width="86" height="88" rx="7" />
                <rect className="sch-card-head" x="1033" y={top + 1} width="84" height="22" rx="6" />
                <line className="sch-card-divider" x1="1032" y1={top + 23} x2="1118" y2={top + 23} />
                <text className="sch-id" x="1041" y={top + 16}>{id}</text>
                <text className="sch-badge-text" x="1110" y={top + 16} textAnchor="end" fill={statusColor}>{statusLabel}</text>

                <rect
                  x="1053"
                  y={cy - 22}
                  width="44"
                  height="44"
                  rx="6"
                  fill={lit ? '#fefce8' : 'var(--cad-box-subtle)'}
                  stroke={viaBackup ? 'var(--net-backup)' : lit ? 'var(--net-vb)' : 'var(--cad-stroke)'}
                  strokeWidth={lit ? '2' : '1.4'}
                />
                <circle cx="1059" cy={cy - 16} r="1.8" fill="#94a3b8" />
                <circle cx="1091" cy={cy + 16} r="1.8" fill="#94a3b8" />
                <circle cx="1075" cy={cy} r="14" className={`lamp-circle ${viaBackup ? 'backup-lit' : lit ? 'lit' : ''}`} />
                <text className="sch-pin-label" x="1040" y={cy - 10} style={{ fontSize: '9px' }}>+</text>
                <text className="sch-pin-label" x="1112" y={cy - 10} textAnchor="end" style={{ fontSize: '9px' }}>−</text>
              </g>
            );
          })}

          {/* ================= 9. BOTTOM TELEMETRY BAY (6-PIN HC-05 BLUETOOTH) ================= */}
          <g className={`sch-interactive${activeData?.id === 'HC-05' ? ' is-active' : ''}`} data-component="HC-05" role="button" tabIndex={0} aria-label="HC-05 Bluetooth Module" {...hoverComp('HC-05')}>
            <rect className="sch-box" x="842" y="484" width="170" height="100" rx="7" />
            <rect className="sch-card-head" x="843" y="485" width="168" height="22" rx="6" />
            <line className="sch-card-divider" x1="842" y1="507" x2="1012" y2="507" />

            <text className="sch-id" x="852" y="500">HC-05 · SPP</text>
            <circle cx="984" cy="496" r="3.6" fill={hasTelemetry ? 'var(--net-backup)' : 'var(--net-off)'} />
            <text className="sch-badge-text" x="1004" y="500" textAnchor="end" fill={hasTelemetry ? 'var(--net-backup)' : 'var(--cad-muted)'}>BT</text>

            {/* Real 6-pin header showing connected + unused N/C pins */}
            <text className="sch-pin-label" x="850" y="520" style={{ fontSize: '9px' }}>EN</text>
            <text className="sch-pin-label" x="850" y="536" style={{ fontSize: '9px' }}>VCC</text>
            <text className="sch-pin-label" x="850" y="551" style={{ fontSize: '9px' }}>RXD</text>
            <text className="sch-pin-label" x="850" y="566" style={{ fontSize: '9px' }}>TXD</text>
            <text className="sch-pin-label" x="850" y="580" style={{ fontSize: '9px' }}>STATE</text>

            <text className="sch-title" x="898" y="542">9600 baud</text>
            <text className="sch-sub" x="898" y="558">D11 TX / D10 RX</text>
            <text className="sch-pin-label" x="932" y="578" textAnchor="middle" style={{ fontSize: '9px' }}>GND</text>
            <path d="M986 520h14v7h-10v7h10v7h-10v7h14" fill="none" stroke={hasTelemetry ? 'var(--net-signal)' : 'var(--net-off)'} strokeWidth="1.7" />
          </g>

          {/* Unused HC-05 pins (EN and STATE) */}
          {[517, 577].map((py) => (
            <g key={py}>
              <line x1="831" y1={py} x2="842" y2={py} stroke="var(--net-off)" strokeWidth="1.3" />
              <path d={`M822 ${py - 4}l6 8m0-8l-6 8`} stroke="var(--net-fault)" strokeWidth="1.4" />
            </g>
          ))}

          <path className={`rf-arc${hasTelemetry ? ' live' : ''}`} d="M1024 522q9 11 0 22" />
          <path className={`rf-arc${hasTelemetry ? ' live' : ''}`} d="M1035 515q14 18 0 36" />
          <path className={`rf-arc${hasTelemetry ? ' live' : ''}`} d="M1046 508q19 25 0 50" />
          <text className="sch-sub" x="1064" y="533" style={{ fill: connection.kind === 'connected' ? 'var(--net-5v)' : connection.kind === 'demo' ? 'var(--net-signal)' : undefined, fontWeight: 700 }}>
            {connection.kind === 'connected' ? 'LIVE BT' : connection.kind === 'demo' ? 'DEMO' : '9600'}
          </text>
          <text className="sch-pin-label" x="1064" y="547">↔ UI</text>

          {/* ================= 10. TERMINALS ================= */}
          <Terminal id="BT1.+" x={128} y={72} netName="Battery +" voltage="11.1 V" tone={vbTone} netGroup="vb"
            liveText={hasTelemetry ? '11.1 V positive battery terminal.' : 'Battery positive terminal.'}
            plain="Positive terminal of the 3-cell 18650 pack." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="BT1.−" x={92} y={136} netName="0 V Common Ground" voltage="0 V" tone="gnd" netGroup="gnd"
            liveText="0 V common return tying BT1 −, U1 GND, and LP1/LP2 −." plain="Negative return of the battery pack." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="SW1.IN" x={168} y={40} netName="Battery +" voltage="11.1 V" tone={vbTone} netGroup="vb"
            liveText="Switch input from BT1." plain="Battery power enters KCD1 switch SW1 here." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="SW1.OUT" x={228} y={40} netName="+VB" voltage="11.1 V" tone={vbTone} netGroup="vb"
            liveText={hasTelemetry ? 'Energized at 11.1 V.' : 'Switched +VB output.'}
            plain="Main switched 11.1 V bus feeding buck converter, Arduino VIN, and breakers." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="U1.IN+" x={334} y={72} netName="+VB" voltage="11.1 V" tone={vbTone} netGroup="vb"
            liveText="11.1 V buck input." plain="Battery voltage enters LM2596 here." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U1.GND" x={334} y={154} netName="0 V Common Ground" voltage="0 V" tone="gnd" netGroup="gnd"
            liveText="Shared IN−/OUT− return joined to LED − and BT1 −." plain="LM2596 negative terminal where COB LED − and battery − connect on the board." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U1.OUT+" x={406} y={114} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v"
            liveText={hasTelemetry ? 'Steady +5V supply active.' : '5 V regulated output.'}
            plain="Supplies 5 V to pots, LCD, relay coils, and HC-05." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="RV1.1" x={92} y={214} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v" liveText="5 V top reference." plain="Top leg of Pot 1." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="RV1.2" x={276} y={226} netName="Pot 1 wiper → A0" voltage="0–5 V" tone={sigTone} netGroup="rv1"
            liveText={hasTelemetry ? `Sending ${b1.toFixed(2)} A scaled signal.` : 'Waiting.'} plain="Wiper output proportional to Branch 1 current." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="RV1.3" x={92} y={248} netName="Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="0 V bottom leg." plain="Ground leg of Pot 1." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="RV2.1" x={92} y={316} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v" liveText="5 V top reference." plain="Top leg of Pot 2." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="RV2.2" x={276} y={328} netName="Pot 2 wiper → A1" voltage="0–5 V" tone={sigTone} netGroup="rv2"
            liveText={hasTelemetry ? `Sending ${b2.toFixed(2)} A scaled signal.` : 'Waiting.'} plain="Wiper output proportional to Branch 2 current." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="RV2.3" x={92} y={350} netName="Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="0 V bottom leg." plain="Ground leg of Pot 2." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="LCD1.VCC" x={92} y={422} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v" liveText="5 V LCD supply." plain="Powers LCD1." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="LCD1.GND" x={92} y={464} netName="Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="0 V return." plain="LCD ground." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="LCD1.SDA" x={276} y={424} netName="I²C SDA" voltage="5 V logic" tone={sigTone} netGroup="i2c" liveText="I²C text data." plain="Data wire from Arduino A4." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="LCD1.SCL" x={276} y={454} netName="I²C SCL" voltage="5 V logic" tone={sigTone} netGroup="i2c" liveText="I²C clock." plain="Clock wire from Arduino A5." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="U2.DC" x={522} y={148} netName="+VB VIN" voltage="11.1 V" tone={vbTone} netGroup="vb" liveText="Arduino VIN supply." plain="11.1 V input to Arduino VIN pin (barrel jack unused)." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.GND" x={522} y={514} netName="0 V Common Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="0 V reference." plain="Arduino ground pin tied to common GND return." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.A0" x={420} y={226} netName="Analog A0" voltage="0–5 V" tone={sigTone} netGroup="rv1" liveText={hasTelemetry ? `Reading I1 = ${b1.toFixed(2)} A.` : 'Awaiting Pot 1.'} plain="Reads Branch 1 dial." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.A1" x={420} y={328} netName="Analog A1" voltage="0–5 V" tone={sigTone} netGroup="rv2" liveText={hasTelemetry ? `Reading I2 = ${b2.toFixed(2)} A.` : 'Awaiting Pot 2.'} plain="Reads Branch 2 dial." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.A4" x={420} y={424} netName="I²C SDA" voltage="5 V logic" tone={sigTone} netGroup="i2c" liveText="I²C data." plain="Hardware SDA pin." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.A5" x={420} y={454} netName="I²C SCL" voltage="5 V logic" tone={sigTone} netGroup="i2c" liveText="I²C clock." plain="Hardware SCL pin." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.D2" x={420} y={494} netName="Unused Pin D2" voltage="5 V pull-up (N/C)" tone="off" netGroup="d2" liveText="Unwired on hardware board (use on-board RST button instead)." plain="Configured INPUT_PULLUP in sketch_dec3a.ino for optional external reset; left unconnected here." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.D4" x={624} y={186} netName="K1 Control" voltage={k1Closed ? '0 V (LOW)' : '5 V (HIGH)'} tone={!hasTelemetry ? 'off' : k1Closed ? '5v' : 'fault'} netGroup="d4"
            liveText={k1Closed === undefined ? 'Standby.' : k1Closed ? 'LOW — K1 closed.' : 'HIGH — K1 tripped open.'} plain="Active-LOW pin driving K1." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.D6" x={624} y={296} netName="K3 Control" voltage={k3Closed ? '0 V (LOW)' : '5 V (HIGH)'} tone={!hasTelemetry ? 'off' : k3Closed ? 'backup' : 'signal'} netGroup="d6"
            liveText={k3Closed === undefined ? 'Standby.' : k3Closed ? 'LOW — K3 backup tie closed!' : 'HIGH — K3 open.'} plain="Active-LOW pin driving K3 tie." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.D5" x={624} y={406} netName="K2 Control" voltage={k2Closed ? '0 V (LOW)' : '5 V (HIGH)'} tone={!hasTelemetry ? 'off' : k2Closed ? '5v' : 'fault'} netGroup="d5"
            liveText={k2Closed === undefined ? 'Standby.' : k2Closed ? 'LOW — K2 closed.' : 'HIGH — K2 tripped open.'} plain="Active-LOW pin driving K2." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.D10" x={624} y={450} {...UART_COMMAND_SIGNAL} tone={sigTone} netGroup="uart" onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="U2.D11" x={624} y={490} netName="Serial TX (D11)" voltage="5 V logic" tone={sigTone} netGroup="uart" liveText="9600 baud TX." plain="Direct serial TX wire from Arduino D11 to HC-05 RXD." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="K1.VCC" x={720} y={168} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v" liveText="5 V coil supply." plain="Powers K1 coil." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K1.IN" x={720} y={186} netName="D4 Signal" voltage={k1Closed ? '0 V (LOW)' : '5 V (HIGH)'} tone={!hasTelemetry ? 'off' : k1Closed ? '5v' : 'fault'} netGroup="d4" liveText={k1Closed ? 'LOW (coil on).' : 'HIGH (coil off).'} plain="K1 trigger pin." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K1.GND" x={720} y={210} netName="Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="0 V return." plain="K1 coil ground." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K1.NO" x={896} y={176} netName="+VB" voltage="11.1 V" tone={vbTone} netGroup="vb" liveText="11.1 V waiting at NO." plain="Normally-open contact fed by +VB." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K1.COM" x={944} y={192} netName="Load Node 1" voltage={k1Closed ? '11.1 V' : '0 V'} tone={load1Tone} netGroup="load1" liveText={k1Closed ? 'Connected to +VB.' : 'Isolated.'} plain="K1 switched output to node 1." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K1.NC" x={896} y={210} netName="Unused NC" voltage="Floating" tone="off" netGroup="load1" liveText="Unwired." plain="Unused normally-closed terminal." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="K3.VCC" x={720} y={278} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v" liveText="5 V coil supply." plain="Powers K3 coil." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K3.IN" x={720} y={296} netName="D6 Signal" voltage={k3Closed ? '0 V (LOW)' : '5 V (HIGH)'} tone={!hasTelemetry ? 'off' : k3Closed ? 'backup' : 'signal'} netGroup="d6" liveText={k3Closed ? 'LOW (tie closed).' : 'HIGH (tie open).'} plain="K3 trigger pin." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K3.GND" x={720} y={320} netName="Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="0 V return." plain="K3 coil ground." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K3.COM" x={944} y={282} netName="Tie -> node1" voltage={lp1Lit ? '11.1 V' : '0 V'} tone={tieTone} netGroup="tie" liveText={k3Closed ? 'Bridged to NO.' : 'Open.'} plain="Links K3 to Branch 1 node." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K3.NO" x={944} y={320} netName="Tie -> node2" voltage={lp2Lit ? '11.1 V' : '0 V'} tone={tieTone} netGroup="tie" liveText={k3Closed ? 'Bridged to COM.' : 'Open.'} plain="Links K3 to Branch 2 node." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K3.NC" x={886} y={315} netName="Unused NC" voltage="Floating" tone="off" netGroup="tie" liveText="Unwired." plain="Unused normally-closed screw terminal on K3." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="K2.VCC" x={720} y={388} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v" liveText="5 V coil supply." plain="Powers K2 coil." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K2.IN" x={720} y={406} netName="D5 Signal" voltage={k2Closed ? '0 V (LOW)' : '5 V (HIGH)'} tone={!hasTelemetry ? 'off' : k2Closed ? '5v' : 'fault'} netGroup="d5" liveText={k2Closed ? 'LOW (coil on).' : 'HIGH (coil off).'} plain="K2 trigger pin." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K2.GND" x={720} y={430} netName="Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="0 V return." plain="K2 coil ground." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K2.NO" x={896} y={396} netName="+VB" voltage="11.1 V" tone={vbTone} netGroup="vb" liveText="11.1 V waiting at NO." plain="Normally-open contact fed by +VB." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K2.COM" x={944} y={412} netName="Load Node 2" voltage={k2Closed ? '11.1 V' : '0 V'} tone={load2Tone} netGroup="load2" liveText={k2Closed ? 'Connected to +VB.' : 'Isolated.'} plain="K2 switched output to node 2." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="K2.NC" x={896} y={430} netName="Unused NC" voltage="Floating" tone="off" netGroup="load2" liveText="Unwired." plain="Unused normally-closed terminal." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="node1" x={984} y={192} netName="Load Node 1" voltage={lp1Lit ? '11.1 V' : '0 V'} tone={load1AfterNodeTone} netGroup={backup === 1 ? 'tie' : 'load1'}
            liveText={!hasTelemetry ? 'Standby.' : backup === 1 ? 'Energized via K3 backup!' : lp1Lit ? 'Energized via K1.' : '0 V.'}
            plain="Junction joining K1.COM, K3.COM, and LP1." onInspect={inspect} onLeave={scheduleLeave} />
          <text className="sch-pin-label" x="984" y="210" textAnchor="middle">node 1</text>

          <Terminal id="node2" x={1008} y={412} netName="Load Node 2" voltage={lp2Lit ? '11.1 V' : '0 V'} tone={load2AfterNodeTone} netGroup={backup === 2 ? 'tie' : 'load2'}
            liveText={!hasTelemetry ? 'Standby.' : backup === 2 ? 'Energized via K3 backup!' : lp2Lit ? 'Energized via K2.' : '0 V.'}
            plain="Junction joining K2.COM, K3.NO, and LP2." onInspect={inspect} onLeave={scheduleLeave} />
          <text className="sch-pin-label" x="1008" y="432" textAnchor="middle">node 2</text>

          <Terminal id="LP1.+" x={1032} y={192} netName="Load Node 1" voltage={lp1Lit ? '11.1 V' : '0 V'} tone={load1AfterNodeTone} netGroup="load1" liveText={lp1Lit ? 'Lit.' : 'Off.'} plain="Lamp 1 positive input." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="LP1.−" x={1118} y={192} netName="0 V Common Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="Returning to U1 GND / BT1 −." plain="Lamp 1 negative wire wired back to buck converter GND on board." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="LP2.+" x={1032} y={412} netName="Load Node 2" voltage={lp2Lit ? '11.1 V' : '0 V'} tone={load2AfterNodeTone} netGroup="load2" liveText={lp2Lit ? 'Lit.' : 'Off.'} plain="Lamp 2 positive input." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="LP2.−" x={1118} y={412} netName="0 V Common Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="Returning to U1 GND / BT1 −." plain="Lamp 2 negative wire wired back to buck converter GND on board." onInspect={inspect} onLeave={scheduleLeave} />

          <Terminal id="HC-05.EN" x={842} y={517} netName="Unused EN" voltage="Floating (N/C)" tone="off" netGroup="uart" liveText="Not connected." plain="HC-05 AT command enable pin is unused in normal run mode." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="HC-05.VCC" x={842} y={533} netName="+5V" voltage="5.0 V" tone={v5Tone} netGroup="5v" liveText="5 V power." plain="Powers HC-05 from U1 5 V rail." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="HC-05.RXD" x={842} y={548} netName="D11 Serial" voltage="5 V logic" tone={sigTone} netGroup="uart" liveText="Receiving Arduino D11 TX." plain="Wired directly to Arduino pin D11." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="HC-05.TXD" x={842} y={563} {...UART_COMMAND_SIGNAL} tone={sigTone} netGroup="uart" onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="HC-05.STATE" x={842} y={577} netName="Unused STATE" voltage="Floating (N/C)" tone="off" netGroup="uart" liveText="Not connected." plain="HC-05 link state pin is unused on this board." onInspect={inspect} onLeave={scheduleLeave} />
          <Terminal id="HC-05.GND" x={932} y={584} netName="0 V Common Ground" voltage="0 V" tone="gnd" netGroup="gnd" liveText="0 V return." plain="HC-05 ground tied to common GND return." onInspect={inspect} onLeave={scheduleLeave} />
        </svg>
          )}
        </div>

        {expanded && (
          <aside
            className="hardware-inspector-pane"
            role="region"
            aria-label="Hardware component inspector"
            onClick={(e) => e.stopPropagation()}
            onPointerEnter={() => { hudHovered.current = true; window.clearTimeout(hideTimer.current); }}
            onPointerLeave={() => { hudHovered.current = false; scheduleLeave(); }}
          >
            <div className="hw-insp-header">
              <div className="hw-insp-meta-row">
                <span className="inspector-id">{componentLabel(liveHudData?.id ?? 'BOARD')}</span>
                {pinned ? (
                  <button className="inspector-close" aria-label="Unpin inspector" onClick={() => { setPinned(null); setHovered(null); }}>
                    Unpin <X size={12} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                ) : (
                  <span className="hw-insp-mode">{liveHudData ? 'Hover preview' : 'Overview'}</span>
                )}
              </div>
              <h3 className="hw-insp-heading">{liveHudData?.title ?? 'Microgrid Hardware Board'}</h3>
            </div>

            {probeMode && (
              <div className="dmm-card" aria-label="Virtual Multimeter MNA Readout">
                <div className="dmm-head">
                  <span>Multimeter · MNA solver</span>
                  <div className="dmm-actions">
                    {liveHudData && (
                      <button type="button" className="dmm-mini-btn" onClick={() => setComRefId(liveHudData.id)}>
                        Set COM (−)
                      </button>
                    )}
                    {comRefId !== 'GND' && (
                      <button type="button" className="dmm-mini-btn" onClick={() => setComRefId('GND')}>
                        COM → GND
                      </button>
                    )}
                  </div>
                </div>
                <div className="dmm-screen">
                  <strong className="dmm-reading">
                    {probeDeltaV >= 0 ? `+${probeDeltaV.toFixed(2)}` : probeDeltaV.toFixed(2)} V DC
                  </strong>
                  <div className="dmm-probes">
                    <span>V+ {vPlusProbe.key} ({vPlusProbe.voltage.toFixed(2)}V)</span>
                    <span>COM {vComProbe.key} ({vComProbe.voltage.toFixed(2)}V)</span>
                  </div>
                </div>
                <div className="dmm-metrics">
                  <span>Coils: {physics.coilCurrentMa.toFixed(0)} mA</span>
                  <span>Sag: -{physics.batterySagMv.toFixed(0)} mV</span>
                  <span>Tie: {physics.tieCurrentA.toFixed(2)} A</span>
                </div>
              </div>
            )}

            <div className="hw-photo-card">
              <div className="hw-photo-frame">
                <img src={activeMeta.src} alt={activeMeta.caption} />
              </div>
              <div className="hw-photo-caption">{activeMeta.caption}</div>
            </div>

            <div className={`inspector-live hw-insp-status ${liveHudData?.liveTone ?? (backup ? 'tie' : hasTelemetry ? 'ok' : 'neutral')}`}>
              {liveHudData?.live ?? overviewStatus}
            </div>

            <div className="hw-info-block">
              <span className="hw-info-label">Why it is used</span>
              <p>{activeMeta.why}</p>
            </div>

            <div className="hw-info-block">
              <span className="hw-info-label">Role in this circuit</span>
              <p>{liveHudData?.plain ?? 'Hover or click any module or terminal pin on the schematic to inspect its live voltage, pin role, and real cutout photo.'}</p>
              <div className="hw-spec-pill">{liveHudData?.spec ?? '11.1 V Bus · 5 V Logic · Trip > 3.00 A (1.0 s)'}</div>
            </div>
          </aside>
        )}
      </div>

      {!expanded && (
        <div
          className="inspector-dock-strip"
          role="status"
          aria-live="polite"
          onPointerEnter={() => { hudHovered.current = true; window.clearTimeout(hideTimer.current); }}
          onPointerLeave={() => { hudHovered.current = false; scheduleLeave(); }}
        >
          {probeMode ? (
            <>
              <div className="inspector-hud-left">
                <span className="inspector-id dmm-badge">DMM {probeDeltaV >= 0 ? `+${probeDeltaV.toFixed(2)}` : probeDeltaV.toFixed(2)} V</span>
                <strong className="inspector-title">V+: {vPlusProbe.key} ({vPlusProbe.voltage.toFixed(2)} V) · COM: {vComProbe.key}</strong>
                <span className="inspector-live tie">
                  Pack {physics.batteryPackV.toFixed(2)} V (-{physics.batterySagMv.toFixed(0)} mV) · Coils {physics.coilCurrentMa.toFixed(0)} mA · D11 {physics.nodes['U2.D11'].toFixed(2)} V
                </span>
              </div>
              <div className="inspector-hud-right">
                {liveHudData && (
                  <button type="button" className="inspector-close" onClick={() => setComRefId(liveHudData.id)}>
                    Set COM
                  </button>
                )}
                {comRefId !== 'GND' && (
                  <button type="button" className="inspector-close" onClick={() => setComRefId('GND')}>
                    GND Ref
                  </button>
                )}
                <button type="button" className="inspector-close" onClick={() => setProbeMode(false)}>
                  Exit Probe
                </button>
              </div>
            </>
          ) : !liveHudData ? (
            <span className="inspector-strip-hint">
              Hover any component or pin to inspect its live state · Click to pin · Click <strong>Expand Circuit (Z)</strong> for real hardware photos &amp; details
            </span>
          ) : (
            <>
              <div className="inspector-hud-left">
                <img className="inspector-strip-thumb" src={activeMeta.src} alt="" />
                <span className="inspector-id">{componentLabel(liveHudData.id)}</span>
                <strong className="inspector-title">{liveHudData.title}</strong>
                <span className={`inspector-live ${liveHudData.liveTone}`}>{liveHudData.live}</span>
              </div>
              <div className="inspector-hud-right">
                <span className="inspector-spec">{liveHudData.spec}</span>
                {pinned && (
                  <button className="inspector-close" aria-label="Unpin inspector" onClick={() => { setPinned(null); setHovered(null); }}>
                    Unpin <X size={12} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
});
