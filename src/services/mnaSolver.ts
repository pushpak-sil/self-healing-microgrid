import { describeCircuit } from './monitor.ts';
import type { GridTelemetry } from '../types/grid.ts';

export type ProbeNodeKey =
  | 'BT1.+'
  | 'SW1.OUT'
  | 'U1.OUT+'
  | 'U2.A0'
  | 'U2.A1'
  | 'U2.D4'
  | 'U2.D6'
  | 'U2.D5'
  | 'U2.D10'
  | 'U2.D11'
  | 'LCD1.SDA'
  | 'LCD1.SCL'
  | 'node1'
  | 'node2'
  | 'LP1.−'
  | 'GND';

export interface SolvedCircuitPhysics {
  nodes: Record<ProbeNodeKey, number>;
  batteryPackV: number;
  batterySagMv: number;
  busVbV: number;
  rail5vV: number;
  node1V: number;
  node2V: number;
  lamp1CurrentA: number;
  lamp2CurrentA: number;
  tieCurrentA: number;
  tieDirection: '1to2' | '2to1' | 'none';
  coilCurrentMa: number;
  totalBatteryA: number;
  branch1Thermal: number;
  branch2Thermal: number;
}

/**
 * Solves linear DC Modified Nodal Analysis system G * v = rhs using partial pivoting.
 */
function solveLinearSystem(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = matrix.map((row, idx) => [...row, rhs[idx]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let best = Math.abs(a[col][col]);
    for (let r = col + 1; r < n; r++) {
      const mag = Math.abs(a[r][col]);
      if (mag > best) {
        best = mag;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      [a[col], a[pivotRow]] = [a[pivotRow], a[col]];
    }
    const pivot = a[col][col];
    if (Math.abs(pivot) < 1e-12) continue;

    for (let r = col + 1; r < n; r++) {
      const factor = a[r][col] / pivot;
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        a[r][c] -= factor * a[col][c];
      }
    }
  }

  const sol = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = a[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= a[r][c] * sol[c];
    }
    sol[r] = Math.abs(a[r][r]) < 1e-12 ? 0 : sum / a[r][r];
  }
  return sol;
}

class MnaNetwork {
  private g: number[][];
  private z: number[];

  constructor(size: number) {
    this.g = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    this.z = new Array<number>(size).fill(0);
  }

  /** Stamp resistor R between node a and node b (-1 means ground reference 0 V). */
  resistor(a: number, b: number, ohms: number) {
    const cond = 1 / Math.max(1e-6, ohms);
    if (a >= 0) this.g[a][a] += cond;
    if (b >= 0) this.g[b][b] += cond;
    if (a >= 0 && b >= 0) {
      this.g[a][b] -= cond;
      this.g[b][a] -= cond;
    }
  }

  /** Norton equivalent voltage source V with series resistance R from GND -> node a. */
  source(a: number, voltage: number, seriesOhms: number) {
    const cond = 1 / Math.max(1e-6, seriesOhms);
    this.g[a][a] += cond;
    this.z[a] += voltage * cond;
  }

  solve(): number[] {
    return solveLinearSystem(this.g, this.z);
  }
}

const THERMAL_WARN_A = 2.2;
const THERMAL_MAX_A = 3.6;

function thermalFactor(amps: number, energized: boolean): number {
  if (!energized || amps <= THERMAL_WARN_A) return 0;
  return Math.min(1, (amps - THERMAL_WARN_A) / (THERMAL_MAX_A - THERMAL_WARN_A));
}

/**
 * Solves steady-state node voltages and branch currents across the 11.1 V battery,
 * SW1, U1 LM2596 buck converter, relay coils/contacts, 12 V COB lamps, pots, and UART TX.
 */
export function solveMicrogridPhysics(telemetry: GridTelemetry | null): SolvedCircuitPhysics {
  const powered = telemetry !== null;
  const circuit = telemetry ? describeCircuit(telemetry) : null;
  const k1Closed = circuit?.relays[0] ?? false;
  const k2Closed = circuit?.relays[1] ?? false;
  const k3Closed = circuit?.relays[2] ?? false;

  // Node indices (GND = -1)
  const N_BAT = 0;
  const N_VB = 1;
  const N_5V = 2;
  const N_NODE1 = 3;
  const N_NODE2 = 4;
  const N_TX = 5;
  const N_A0 = 6;
  const N_A1 = 7;
  const N_RX = 8;

  const net = new MnaNetwork(9);

  // 1. 3x18650 nominal 11.10 V battery with 0.22 ohm pack ESR
  net.source(N_BAT, 11.1, 0.22);

  // 2. KCD1 rocker switch SW1
  net.resistor(N_BAT, N_VB, powered ? 0.04 : 1e10);
  net.resistor(N_VB, -1, powered ? 1e6 : 1000);

  // 3. U1 LM2596 regulated +5 V rail + quiescent MCU/LCD/HC-05 loads (~65 mA)
  if (powered) {
    net.source(N_5V, 5.0, 0.08);
    net.resistor(N_5V, -1, 78); // Arduino + LCD1 + HC-05 logic draw
  } else {
    net.resistor(N_5V, -1, 1000);
  }

  // Relay coil draw (~70 ohm Songle 5V coil each when active LOW)
  const activeCoils = (k1Closed ? 1 : 0) + (k2Closed ? 1 : 0) + (k3Closed ? 1 : 0);
  for (let i = 0; i < activeCoils; i++) {
    net.resistor(N_5V, -1, 70);
  }

  // Arduino VIN regulator draw (~22 mA equivalent on +VB bus)
  if (powered) {
    net.resistor(N_VB, -1, 490);
  }

  // 4. Relay contacts (0.06 ohm closed, 10 M ohm open) & 12 V COB LED loads (~54 ohm)
  net.resistor(N_VB, N_NODE1, k1Closed ? 0.06 : 1e7);
  net.resistor(N_VB, N_NODE2, k2Closed ? 0.06 : 1e7);
  net.resistor(N_NODE1, N_NODE2, k3Closed ? 0.08 : 1e7);

  // Equivalent buck input load reflecting 5V output current into +VB (~85% efficiency)
  if (powered) {
    const equiv5vCurrent = 5.0 / 78 + activeCoils * (5.0 / 70);
    const equivVbLoadOhms = 11.0 / Math.max(0.01, (equiv5vCurrent * 5.0) / (11.0 * 0.85));
    net.resistor(N_VB, -1, equivVbLoadOhms);
  }

  // Load 1 and Load 2 COB LED equivalent impedances
  net.resistor(N_NODE1, -1, 54);
  net.resistor(N_NODE2, -1, 54);

  // 5. UART idle levels: Arduino D11 drives RXD, and HC-05 TXD drives Arduino D10.
  if (powered) {
    net.source(N_TX, 4.98, 25);
    net.resistor(N_TX, -1, 100000); // HC-05 RXD input impedance
    net.source(N_RX, 3.3, 25);
    net.resistor(N_RX, -1, 100000); // Arduino D10 input impedance
  } else {
    net.resistor(N_TX, -1, 1000);
    net.resistor(N_RX, -1, 1000);
  }

  // 6. RV1 / RV2 potentiometers (10 k ohm wiper divider modeled as Thevenin leg)
  const b1 = telemetry?.b1 ?? 0;
  const b2 = telemetry?.b2 ?? 0;
  const ratio1 = Math.max(0.001, Math.min(0.999, b1 / 5));
  const ratio2 = Math.max(0.001, Math.min(0.999, b2 / 5));
  if (powered) {
    net.resistor(N_5V, N_A0, (1 - ratio1) * 10000);
    net.resistor(N_A0, -1, ratio1 * 10000);
    net.resistor(N_5V, N_A1, (1 - ratio2) * 10000);
    net.resistor(N_A1, -1, ratio2 * 10000);
  } else {
    net.resistor(N_A0, -1, 5000);
    net.resistor(N_A1, -1, 5000);
  }

  const v = net.solve();
  const batteryPackV = v[N_BAT];
  const busVbV = v[N_VB];
  const rail5vV = v[N_5V];
  const node1V = v[N_NODE1];
  const node2V = v[N_NODE2];

  const lamp1CurrentA = node1V > 1 ? node1V / 54 : 0;
  const lamp2CurrentA = node2V > 1 ? node2V / 54 : 0;
  const tieDelta = node1V - node2V;
  const tieCurrentA = k3Closed ? Math.abs(tieDelta) / 0.08 : 0;
  const tieDirection: '1to2' | '2to1' | 'none' = !k3Closed || tieCurrentA < 0.001
    ? 'none'
    : tieDelta > 0 ? '1to2' : '2to1';

  const coilCurrentMa = powered ? activeCoils * ((rail5vV / 70) * 1000) : 0;
  const totalBatteryA = (11.1 - batteryPackV) / 0.22;
  const batterySagMv = (11.1 - batteryPackV) * 1000;

  const nodes: Record<ProbeNodeKey, number> = {
    'BT1.+': batteryPackV,
    'SW1.OUT': busVbV,
    'U1.OUT+': rail5vV,
    'U2.A0': v[N_A0],
    'U2.A1': v[N_A1],
    'U2.D4': !powered ? 0 : k1Closed ? 0.05 : rail5vV,
    'U2.D6': !powered ? 0 : k3Closed ? 0.05 : rail5vV,
    'U2.D5': !powered ? 0 : k2Closed ? 0.05 : rail5vV,
    'U2.D10': v[N_RX],
    'U2.D11': v[N_TX],
    'LCD1.SDA': powered ? rail5vV : 0,
    'LCD1.SCL': powered ? rail5vV : 0,
    node1: node1V,
    node2: node2V,
    'LP1.−': 0,
    GND: 0,
  };

  return {
    nodes,
    batteryPackV,
    batterySagMv,
    busVbV,
    rail5vV,
    node1V,
    node2V,
    lamp1CurrentA,
    lamp2CurrentA,
    tieCurrentA,
    tieDirection,
    coilCurrentMa,
    totalBatteryA,
    branch1Thermal: thermalFactor(b1, Boolean(k1Closed)),
    branch2Thermal: thermalFactor(b2, Boolean(k2Closed)),
  };
}

/** Maps a component or terminal ID onto its closest physical MNA probe node voltage. */
export function resolveProbeVoltage(physics: SolvedCircuitPhysics, id: string): { key: ProbeNodeKey; voltage: number } {
  if (id in physics.nodes) {
    const key = id as ProbeNodeKey;
    return { key, voltage: physics.nodes[key] };
  }
  if (id === 'HC-05.TXD') return { key: 'U2.D10', voltage: physics.nodes['U2.D10'] };
  const base = id.split('.')[0];
  if (id === 'BT1.−' || id === 'U1.GND' || id === 'U2.GND' || id === 'HC-05.GND' || id === 'LP1.−' || id === 'LP2.−') {
    return { key: 'GND', voltage: 0 };
  }
  switch (base) {
    case 'BT1':
    case 'SW1':
      return id === 'SW1.IN' ? { key: 'BT1.+', voltage: physics.batteryPackV } : { key: 'SW1.OUT', voltage: physics.busVbV };
    case 'U1':
      return { key: 'U1.OUT+', voltage: physics.rail5vV };
    case 'RV1':
      return { key: 'U2.A0', voltage: physics.nodes['U2.A0'] };
    case 'RV2':
      return { key: 'U2.A1', voltage: physics.nodes['U2.A1'] };
    case 'K1':
    case 'LP1':
      return { key: 'node1', voltage: physics.node1V };
    case 'K2':
    case 'LP2':
      return { key: 'node2', voltage: physics.node2V };
    case 'K3':
      return { key: 'node1', voltage: Math.max(physics.node1V, physics.node2V) };
    case 'HC-05':
      return { key: 'U2.D11', voltage: physics.nodes['U2.D11'] };
    case 'LCD1':
      return { key: 'U1.OUT+', voltage: physics.rail5vV };
    default:
      return { key: 'SW1.OUT', voltage: physics.busVbV };
  }
}

/** Computes thermal stroke accent hex color cleanly from brown/orange/red stress 0..1. */
export function thermalWireColor(baseColor: string, thermal: number): string {
  if (thermal <= 0.02) return baseColor;
  if (thermal < 0.45) return '#f59e0b';
  if (thermal < 0.78) return '#f97316';
  return '#ef4444';
}
