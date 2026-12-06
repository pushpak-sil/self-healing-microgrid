import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveProbeVoltage, solveMicrogridPhysics } from '../src/services/mnaSolver.ts';
import type { GridTelemetry } from '../src/types/grid.ts';

function sampleTelemetry(overrides: Partial<GridTelemetry> = {}): GridTelemetry {
  return {
    b1: 1.02,
    b2: 0.98,
    f1: false,
    f2: false,
    tie: false,
    k1: true,
    k2: true,
    systemStatus: 'NORMAL',
    lastUpdated: 1000,
    ...overrides,
  };
}

test('mna solver: standby leaves switched rails and UART de-energized while BT1 holds 11.1 V', () => {
  const res = solveMicrogridPhysics(null);
  assert.ok(Math.abs(res.batteryPackV - 11.1) < 0.01);
  assert.ok(res.busVbV < 0.01, `busVbV=${res.busVbV}`);
  assert.equal(res.rail5vV, 0);
  assert.equal(res.nodes['U2.D10'], 0);
  assert.equal(res.nodes['U2.D11'], 0);
  assert.equal(res.coilCurrentMa, 0);
  assert.equal(res.tieDirection, 'none');
});

test('mna solver: normal energized grid computes battery sag, 5V rail, D11 UART, and coil current', () => {
  const res = solveMicrogridPhysics(sampleTelemetry());
  assert.ok(res.batteryPackV < 11.1 && res.batteryPackV > 10.8, `battery=${res.batteryPackV}`);
  assert.ok(res.batterySagMv > 20);
  assert.ok(Math.abs(res.rail5vV - 5.0) < 0.08, `5V=${res.rail5vV}`);
  assert.ok(res.nodes['U2.D11'] > 4.8 && res.nodes['U2.D11'] <= 5.0, `D11=${res.nodes['U2.D11']}`);
  assert.ok(res.node1V > 10.7 && res.node2V > 10.7);
  assert.ok(res.coilCurrentMa > 130 && res.coilCurrentMa < 155, `coil=${res.coilCurrentMa}`);
  assert.ok(Math.abs(res.nodes['U2.A0'] - 1.02) < 0.05);
  assert.equal(res.branch1Thermal, 0);
});

test('mna solver: single fault transfers real current across K3 tie bridge and warms overloaded branch', () => {
  const res = solveMicrogridPhysics(
    sampleTelemetry({ b1: 3.42, f1: true, k1: false, k2: true, tie: true, systemStatus: 'B1_ISOLATED' }),
  );
  assert.equal(res.tieDirection, '2to1');
  assert.ok(res.tieCurrentA > 0.15 && res.node1V > 10.5 && res.node2V > 10.5);
  assert.ok(res.nodes['U2.D4'] > 4.5);
  assert.ok(res.nodes['U2.D6'] < 0.2);

  const preTrip = solveMicrogridPhysics(sampleTelemetry({ b1: 2.95, k1: true }));
  assert.ok(preTrip.branch1Thermal > 0.4, `thermal=${preTrip.branch1Thermal}`);
});

test('mna solver: resolveProbeVoltage resolves ground and branch nodes accurately', () => {
  const res = solveMicrogridPhysics(sampleTelemetry());
  assert.equal(resolveProbeVoltage(res, 'BT1.−').voltage, 0);
  assert.equal(resolveProbeVoltage(res, 'HC-05.GND').voltage, 0);
  assert.ok(resolveProbeVoltage(res, 'LP1').voltage > 10.5);
  assert.ok(Math.abs(resolveProbeVoltage(res, 'HC-05').voltage - res.nodes['U2.D11']) < 0.01);
  const rx = resolveProbeVoltage(res, 'U2.D10');
  assert.ok(Math.abs(rx.voltage - 3.3) < 0.01);
  assert.deepEqual(resolveProbeVoltage(res, 'HC-05.TXD'), rx);
});
