import test from 'node:test';
import assert from 'node:assert/strict';
import { currentSlot } from './backupSlot.js';
import { currentSlot as serverSlot } from '../../../server/src/lib/backup.js';

test('PC app and server agree on the 09:00 / 15:00 slots', () => {
  for (let t = Date.parse('2026-12-01T00:00:00Z'); t < Date.parse('2026-12-04T00:00:00Z'); t += 17 * 60e3) {
    assert.equal(currentSlot(t), serverSlot(new Date(t)).getTime());
  }
  assert.equal(new Date(currentSlot(Date.parse('2026-12-03T01:00:00Z'))).toISOString(), '2026-12-03T00:00:00.000Z'); // 10:00 KST → 09:00
});
