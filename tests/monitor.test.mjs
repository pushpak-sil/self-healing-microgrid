import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptMessage, captureSample, emptyDashboard } from '../src/services/dashboardState.ts';
import { createDemoController } from '../src/services/demoController.ts';
import { describeCircuit, feederRecoverySeconds, lcdLines } from '../src/services/monitor.ts';
import { readRecording, recordingCsv } from '../src/services/recording.ts';
import { parseGridLine } from '../src/services/telemetry.ts';

const reading = (b1, b2, f1, f2, tie, at) =>
  parseGridLine('DATA,B1:' + b1 + ',B2:' + b2 + ',F1:' + f1 + ',F2:' + f2 + ',TIE:' + tie, at);

test('operating states match commanded contacts, powered loads and LCD', () => {
  const scenarios = [
    [0, 0, 0, [true, true, false], [true, true], null, ['B1:1.0 B2:1.0', 'SYSTEM NORMAL']],
    [1, 0, 1, [false, true, true], [true, true], 1, ['B1: ISOLATED', 'B2: BACKUP CMD']],
    [0, 1, 1, [true, false, true], [true, true], 2, ['B2: ISOLATED', 'B1: BACKUP CMD']],
    [1, 1, 0, [false, false, false], [false, false], null, ['BOTH FAULTED', 'BACKUP DISABLED']],
  ];
  for (const [f1, f2, tie, relays, lamps, backup, lcd] of scenarios) {
    const { data } = reading(1.02, 0.98, f1, f2, tie, 0);
    assert.deepEqual(describeCircuit(data), { backup, relays, lamps });
    assert.deepEqual(lcdLines(data), lcd);
  }
});

test('counts confirmation from the DATA packet and latches only when the flag arrives', () => {
  let state = acceptMessage(emptyDashboard(), reading(1.02, 0.98, 0, 0, 0, 0));
  state = acceptMessage(state, reading(3.41, 0.98, 0, 0, 0, 100));
  assert.deepEqual(state.monitor.pending, [100, null]);
  state = captureSample(state, 1500);
  assert.equal(state.telemetry.f1, false);
  assert.equal(state.telemetry.lastUpdated, 100);
  state = acceptMessage(state, reading(3.41, 0.98, 1, 0, 1, 1170));
  assert.deepEqual(state.monitor.sequence, { branch: 0, detect: 100, isolate: 1170, restore: 1170 });
  assert.equal(state.monitor.trips, 1);
  assert.match(state.events.at(-1).text, /Backup active/);
  state = acceptMessage(state, reading(1, 0.98, 1, 0, 1, 2000));
  assert.equal(state.telemetry.f1, true);
  state = acceptMessage(state, reading(1, 0.98, 0, 0, 0, 3000));
  assert.equal(state.monitor.sequence, null);
  assert.equal(state.monitor.faultTotal, 1830);
});

test('short spikes are logged and quiet sampling preserves the last values for 60 s', () => {
  let state = acceptMessage(emptyDashboard(), reading(0.9, 3.4, 0, 0, 0, 100));
  state = acceptMessage(state, reading(0.9, 1.05, 0, 0, 0, 500));
  assert.match(state.events.at(-1).text, /transient ignored/);
  assert.equal(state.monitor.trips, 0);
  for (let at = 500; at <= 90_000; at += 250) state = captureSample(state, at);
  assert.equal(state.samples.length, 241);
  assert.equal(state.samples.at(-1).timestamp - state.samples[0].timestamp, 60_000);
  assert.equal(state.samples.at(-1).b2, 1.05);
  assert.equal(state.telemetry.lastUpdated, 500);
});

test('manual Demo reproduces delay, latch, reset rejection and both faults', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const lines = [];
  const demo = createDemoController((line) => lines.push(line));
  const latest = () => parseGridLine(lines.findLast((line) => line.startsWith('DATA,'))).data;
  demo.spike();
  context.mock.timers.tick(450);
  assert.equal(latest().f1, false);
  demo.fault(0);
  context.mock.timers.tick(999);
  assert.equal(latest().f1, false);
  context.mock.timers.tick(1);
  assert.equal(latest().tie, true);
  demo.reset();
  assert.match(lines.at(-1), /Reset Rejected/);
  demo.fault(1);
  context.mock.timers.tick(1000);
  assert.deepEqual(describeCircuit(latest()).lamps, [false, false]);
  demo.safe();
  assert.equal(latest().f1, true);
  demo.reset();
  assert.equal(latest().systemStatus, 'NORMAL');
  demo.stop();
});

test('a single recovered feeder restores both lamps in either direction after 1.5 seconds', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  for (const branch of [0, 1]) {
    const lines = [];
    const demo = createDemoController((line) => lines.push(line));
    const latest = () => parseGridLine(lines.findLast((line) => line.startsWith('DATA,'))).data;
    demo.setValues([4.5, 4.5]);
    t.mock.timers.tick(1000);
    assert.deepEqual(describeCircuit(latest()).lamps, [false, false]);
    demo.input(branch, 1.5);
    t.mock.timers.tick(1499);
    assert.equal(latest().systemStatus, 'TOTAL_BLACKOUT');
    t.mock.timers.tick(1);
    assert.deepEqual(describeCircuit(latest()), {
      backup: 2 - branch,
      lamps: [true, true],
      relays: branch === 0 ? [true, false, true] : [false, true, true],
    });
    assert.equal(branch === 0 ? latest().b2 : latest().b1, 4.5);
    assert.ok(lines.includes('SIMULATOR: Branch ' + (branch + 1) + ' healthy for 1.5s -> Feeder restored. Tie K3 closed to supply Branch ' + (2 - branch) + '.'));
    demo.stop();
  }
});

test('returning to the threshold cancels only the affected branch dwell', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lines = [];
  const demo = createDemoController((line) => lines.push(line));
  const latest = () => parseGridLine(lines.findLast((line) => line.startsWith('DATA,'))).data;
  demo.setValues([4.5, 4.5]);
  t.mock.timers.tick(1000);
  demo.input(0, 2.99);
  t.mock.timers.tick(400);
  demo.input(1, 1.5);
  t.mock.timers.tick(600);
  demo.input(0, 3);
  assert.equal(latest().b1, 3);
  t.mock.timers.tick(900);
  assert.equal(latest().systemStatus, 'B1_ISOLATED');
  demo.input(0, 2.99);
  t.mock.timers.tick(1499);
  assert.equal(latest().f1, true);
  t.mock.timers.tick(1);
  assert.equal(latest().systemStatus, 'NORMAL');
  demo.stop();
});

test('only the reported flag and tie transition can end a live blackout', () => {
  let state = acceptMessage(emptyDashboard(), reading(4.5, 4.5, 1, 1, 0, 1000));
  state = acceptMessage(state, reading(1.5, 4.5, 1, 1, 0, 1100));
  assert.deepEqual(state.monitor.recoverySince, [1100, null]);
  state = acceptMessage(state, reading(1.4, 4.5, 1, 1, 0, 2600));
  assert.equal(feederRecoverySeconds(state.monitor.recoverySince[0], 2600), 0);
  assert.equal(state.telemetry.systemStatus, 'TOTAL_BLACKOUT');
  state = acceptMessage(state, reading(1.4, 4.5, 0, 1, 1, 2700));
  assert.equal(state.monitor.restoredFeeder, 1);
  assert.deepEqual(state.monitor.recoverySince, [null, null]);
  assert.deepEqual(describeCircuit(state.telemetry).lamps, [true, true]);
  state = acceptMessage(state, reading(1.5, 4.5, 0, 1, 1, 2900));
  assert.equal(state.monitor.restoredFeeder, 1);
  state = acceptMessage(state, reading(1.5, 1.5, 0, 0, 0, 4500));
  assert.equal(state.monitor.restoredFeeder, null);
});

test('session JSON validates timestamps and packets and exports sample columns', () => {
  const session = { version: 1, started: 1000, duration: 200, frames: [
    { at: 0, line: 'DATA,B1:1.02,B2:0.98,F1:0,F2:0,TIE:0' },
    { at: 120, line: 'STATUS: Ready, "normal"' },
  ] };
  assert.deepEqual(readRecording(JSON.stringify(session)), session);
  assert.match(recordingCsv(session), /0,1\.02,0\.98,0,0,0,/);
  assert.match(recordingCsv(session), /"STATUS: Ready, ""normal"""/);
  assert.throws(() => readRecording(JSON.stringify({ ...session, frames: [...session.frames].reverse() })), /invalid packet/);
  assert.throws(() => readRecording(JSON.stringify({ ...session, frames: [{ at: 0, line: 'RESET' }] })), /invalid packet/);
});
