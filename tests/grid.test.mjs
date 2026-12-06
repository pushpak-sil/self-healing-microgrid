import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LineAccumulator, sendSerialCommand, SerialService } from '../src/services/serialService.ts';
import { startSimulator } from '../src/services/simulator.ts';
import { eventsToCsv, parseGridLine } from '../src/services/telemetry.ts';

test('parses grid states and keeps the reported tie state', () => {
  const states = [
    ['0,0,0', 'NORMAL', true, true, false],
    ['1,0,1', 'B1_ISOLATED', false, true, true],
    ['0,1,1', 'B2_ISOLATED', true, false, true],
    ['1,1,0', 'TOTAL_BLACKOUT', false, false, false],
    ['1,0,0', 'B1_ISOLATED', false, true, false],
  ];
  for (const [flags, systemStatus, k1, k2, tie] of states) {
    const [f1, f2, k3] = flags.split(',');
    const input = 'DATA,B1:0.00,B2:5.00,F1:' + f1 + ',F2:' + f2 + ',TIE:' + k3;
    const { kind, data } = parseGridLine(input, 42);
    assert.equal(kind, 'telemetry');
    assert.deepEqual(data, { b1: 0, b2: 5, f1: !k1, f2: !k2, k1, k2, tie, systemStatus, lastUpdated: 42 });
  }
  const invalid = [
    'DATA,B1:NaN,B2:0.00,F1:0,F2:0,TIE:0',
    'DATA,B1:5.01,B2:0.00,F1:0,F2:0,TIE:0',
    'DATA,B1:0.00,B2:0.00,F1:2,F2:0,TIE:0',
    'DATA,B1:0.00,B2:0.00,F1:0,F2:0',
    'unrecognized',
  ];
  for (const line of invalid) assert.equal(parseGridLine(line), null);
});

test('maps all event prefixes and quotes hardware text for CSV', () => {
  for (const [prefix, type] of Object.entries({
    ALERT: 'alert', WARNING: 'warning', EVENT: 'reset', STATUS: 'info', SYSTEM: 'info', SIMULATOR: 'info',
  })) {
    const text = prefix + ': relay, "closed"';
    const { data } = parseGridLine(text, 0);
    assert.deepEqual(data, { text, type, source: prefix, timestamp: 0 });
    assert.equal(
      eventsToCsv([{ ...data, id: 1 }]),
      'id,timestamp,type,text\r\n1,1970-01-01T00:00:00.000Z,' + type + ',"' + prefix + ': relay, ""closed"""\r\n',
    );
  }
});

test('buffers unfinished lines and discards an oversized line through its newline', () => {
  const lines = [];
  const receiver = new LineAccumulator((line) => lines.push(line));
  receiver.push('DATA,B1:1.8');
  assert.deepEqual(lines, []);
  receiver.push('0,B2:2.00\r');
  receiver.push('\nSTATUS: Ready\n\n' + 'x'.repeat(3000));
  receiver.push('STATUS: This is part of the oversized line\nSYSTEM: Ready\npartial');
  assert.deepEqual(lines, ['DATA,B1:1.80,B2:2.00', 'STATUS: Ready', 'SYSTEM: Ready']);
});

function mockSerial(write = () => {}) {
  let controller;
  const bytes = [];
  const writable = new WritableStream({
    async write(chunk) {
      bytes.push(...chunk);
      await write();
    },
  });
  let closes = 0;
  const readable = new ReadableStream({ start: (stream) => { controller = stream; } });
  const port = {
    readable,
    writable,
    open: async (options) => assert.deepEqual(options, { baudRate: 9600 }),
    getInfo: () => ({ bluetoothServiceClassId: '00001101-0000-1000-8000-00805f9b34fb' }),
    close: async () => {
      assert.equal(readable.locked, false);
      assert.equal(writable.locked, false);
      closes++;
    },
  };
  const serial = Object.assign(new EventTarget(), { requestPort: async () => port });
  return {
    service: new SerialService(serial),
    bytes,
    writable,
    send: (bytes) => controller.enqueue(bytes),
    unplug: () => serial.dispatchEvent(Object.assign(new Event('disconnect'), { port })),
    closeCount: () => closes,
  };
}

test('decodes split UTF-8 and cleans up once on unplug', { timeout: 2000 }, async () => {
  const mock = mockSerial();
  const [received, lost] = [Promise.withResolvers(), Promise.withResolvers()];
  assert.equal(await mock.service.connect(received.resolve, lost.resolve), 'BLUETOOTH');
  const encoded = new TextEncoder().encode('STATUS: 2 µA\r\n');
  const split = encoded.indexOf(0xc2) + 1;
  mock.send(encoded.slice(0, split));
  mock.send(encoded.slice(split));
  assert.equal(await received.promise, 'STATUS: 2 µA');
  mock.unplug();
  await lost.promise;
  await mock.service.disconnect();
  assert.equal(mock.closeCount(), 1);
});

test('manual disconnect closes the port once without reporting a lost connection', { timeout: 2000 }, async () => {
  const mock = mockSerial();
  let lost = false;
  await mock.service.connect(() => {}, () => { lost = true; });
  await Promise.all([mock.service.disconnect(), mock.service.disconnect()]);
  mock.unplug();
  assert.equal(mock.closeCount(), 1);
  assert.equal(lost, false);
});

test('scripted Demo trips, enters blackout, and restores both tie-feed directions', (t) => {
  t.mock.method(Math, 'random', () => 0.25);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const readings = [];
  const events = [];
  const simulator = startSimulator((line) => {
    const message = parseGridLine(line);
    assert.ok(message);
    (message.kind === 'telemetry' ? readings : events).push(message.data);
  });
  t.mock.timers.tick(0);
  for (let index = 0; index < 7; index++) t.mock.timers.tick(700);
  assert.equal(readings.at(-1).b1, 4.5);
  assert.equal(readings.at(-1).f1, false);
  t.mock.timers.tick(999);
  assert.equal(readings.at(-1).f1, false);
  t.mock.timers.tick(1);
  assert.equal(readings.at(-1).systemStatus, 'B1_ISOLATED');
  assert.equal(readings.at(-1).tie, true);

  for (let index = 0; index < 260; index++) t.mock.timers.tick(100);
  assert.ok(readings.some(({ f2, tie }) => f2 && tie));
  assert.ok(readings.some(({ systemStatus, tie }) => systemStatus === 'TOTAL_BLACKOUT' && !tie));
  const blackout = readings.findIndex(({ systemStatus }) => systemStatus === 'TOTAL_BLACKOUT');
  assert.ok(readings.slice(blackout + 1).some(({ f1, f2, tie }) => !f1 && f2 && tie));
  assert.ok(events.some(({ text }) => text.includes('Tie K3 closed to supply Branch 2.')));
  simulator.stop();
  const count = readings.length + events.length;
  t.mock.timers.tick(60_000);
  assert.equal(readings.length + events.length, count);
});

test('writes exactly one R byte per reset and releases the writer between sends', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const mock = mockSerial();
  await mock.service.connect(() => {}, () => {});
  try {
    assert.equal(await sendSerialCommand('R'), true);
    assert.equal(mock.writable.locked, false);
    assert.equal(await sendSerialCommand('RR'), false);
    assert.equal(await sendSerialCommand('R'), true);
    assert.deepEqual(mock.bytes, [0x52, 0x52]);
    assert.equal(mock.writable.locked, false);
  } finally {
    await mock.service.disconnect();
  }
  assert.equal(await sendSerialCommand('R'), false);
});

test('concurrent reset and disconnect release the writer before closing the port', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const gate = Promise.withResolvers();
  const mock = mockSerial(() => gate.promise);
  await mock.service.connect(() => {}, () => {});
  const sending = sendSerialCommand('R');
  assert.equal(await sendSerialCommand('R'), false);
  const closing = mock.service.disconnect();
  assert.equal(await sendSerialCommand('R'), false);
  assert.equal(mock.closeCount(), 0);
  gate.resolve();
  assert.equal(await sending, true);
  await closing;
  assert.deepEqual(mock.bytes, [0x52]);
  assert.equal(mock.closeCount(), 1);
  assert.equal(mock.writable.locked, false);
});

test('rejects a failed write without leaving the port locked', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const mock = mockSerial(() => { throw new Error('Serial stream lost'); });
  await mock.service.connect(() => {}, () => {});
  try {
    assert.equal(await sendSerialCommand('R'), false);
    assert.equal(mock.writable.locked, false);
  } finally {
    await mock.service.disconnect();
  }
});

test('auto Demo honors the interlock and accepts a safe reset', (t) => {
  t.mock.method(Math, 'random', () => 0);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lines = [];
  const simulator = startSimulator((line) => lines.push(line), true);
  t.mock.timers.tick(0);
  for (let step = 0; step < 6; step++) t.mock.timers.tick(700);
  t.mock.timers.tick(1000);
  simulator.reset();
  assert.match(lines.at(-1), /Reset Rejected/);
  t.mock.timers.tick(1800);
  t.mock.timers.tick(900);
  simulator.reset();
  assert.match(lines.at(-3), /Reset Executed/);
  assert.match(lines.at(-2), /F1:0,F2:0,TIE:0/);
  simulator.stop();
});
