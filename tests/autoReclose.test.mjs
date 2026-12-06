import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoRecloseSeconds, observeAutoReclose } from '../src/services/autoReclose.ts';

const cleared = { b1: 2.99, b2: 2.50, f1: true, f2: false };

test('a latched trip needs 2.5 seconds below the threshold', () => {
  const dwell = observeAutoReclose(null, cleared, 100);
  assert.equal(autoRecloseSeconds(dwell, 100), 2.5);
  assert.equal(autoRecloseSeconds(dwell, 600), 2);
  assert.equal(observeAutoReclose(dwell, { ...cleared, b1: 2.8 }, 800), dwell);
  assert.equal(autoRecloseSeconds(dwell, 2599), 0.1);
  assert.equal(autoRecloseSeconds(dwell, 2600), 0);
});

test('either over-limit current, cleared flags, or an inactive source cancels the dwell', () => {
  const dwell = observeAutoReclose(null, cleared, 100);
  for (const packet of [{ ...cleared, b1: 3 }, { ...cleared, b2: 3 }, { ...cleared, f1: false }, null]) {
    assert.equal(observeAutoReclose(dwell, packet, 1100), null);
  }
  const again = observeAutoReclose(null, { ...cleared, f1: false, f2: true }, 1800);
  assert.equal(autoRecloseSeconds(again, 2600), 1.7);
});

test('an attempted reset stays disarmed until the eligibility changes', () => {
  assert.equal(observeAutoReclose('attempted', cleared, 5000), 'attempted');
  assert.equal(autoRecloseSeconds('attempted', 5000), null);
  assert.equal(observeAutoReclose('attempted', { ...cleared, b1: 3.01 }, 5000), null);
  assert.equal(observeAutoReclose(null, cleared, 5200), 7700);
});
