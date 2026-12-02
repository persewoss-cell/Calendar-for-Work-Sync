import test from 'node:test';
import assert from 'node:assert/strict';
import { apply, collect, currentSlot, pack, toPrune, unpack, validate } from '../src/lib/backup.js';

test('slots are 00:00 and 12:00 Korea time', () => {
  // 2026-12-02 11:59 KST = 02:59 UTC → slot 00:00 KST (= 12-01 15:00 UTC)
  assert.equal(currentSlot(new Date('2026-12-02T02:59:00Z')).toISOString(), '2026-12-01T15:00:00.000Z');
  // 12:00 KST exactly → its own slot (03:00 UTC)
  assert.equal(currentSlot(new Date('2026-12-02T03:00:00Z')).toISOString(), '2026-12-02T03:00:00.000Z');
  // 23:30 KST → 12:00 KST slot
  assert.equal(currentSlot(new Date('2026-12-02T14:30:00Z')).toISOString(), '2026-12-02T03:00:00.000Z');
});

test('thinning: 30 days all, then one a day for a year, then one a month', () => {
  const now = new Date('2026-12-02T03:00:00Z');
  const list = [];
  for (let h = 0; h < 2 * 365 * 24; h += 12) list.push({ _id: `a${h}`, kind: 'auto', createdAt: new Date(now - h * 3600e3) });
  for (let i = 0; i < 210; i++) list.push({ _id: `m${i}`, kind: 'manual', createdAt: new Date(now - i * 60e3) });
  const drop = new Set(toPrune(list, now));
  const kept = list.filter((b) => !drop.has(b._id));
  const auto = kept.filter((b) => b.kind === 'auto');
  const age = (b) => (now - b.createdAt) / 86400e3;
  assert.equal(auto.filter((b) => age(b) <= 30).length, 61); // every backup of the last 30 days
  const midYear = auto.filter((b) => age(b) > 30 && age(b) <= 365).length;
  assert.ok(midYear >= 334 && midYear <= 336, `one a day: ${midYear}`);
  const old = auto.filter((b) => age(b) > 365).length;
  assert.ok(old >= 12 && old <= 13, `one a month: ${old}`);
  assert.equal(kept.filter((b) => b.kind === 'manual').length, 200);
});

// --- in-memory stand-ins for the mongoose models ---
function fakeModel(rows) {
  const match = (r, q) => Object.entries(q).every(([k, v]) => String(r[k]) === String(v));
  return {
    rows,
    find: (q) => ({ lean: async () => rows.filter((r) => match(r, q)).map((r) => ({ ...r })) }),
    findById: (id) => ({ lean: async () => rows.find((r) => String(r._id) === String(id)) }),
    deleteMany: async (q) => { for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i], q)) rows.splice(i, 1); },
    insertMany: async (docs) => { rows.push(...docs.map((d) => ({ ...d }))); },
    updateOne: async (q, u) => { const r = rows.find((x) => match(x, q)); Object.assign(r, u.$set); },
  };
}

test('backup → change → restore brings everything back', async () => {
  const U = 'u1';
  const m = {
    Event: fakeModel([{ _id: 'e1', userId: U, title: '회의', date: '2026-12-03', deleted: false }, { _id: 'e2', userId: 'other', title: '남의 것', date: '2026-12-03', deleted: false }]),
    DayStyle: fakeModel([{ _id: 'd1', userId: U, date: '2026-12-03', bg: '#ef5350' }]),
    Countdown: fakeModel([{ _id: 'c1', userId: U, title: '방학', date: '2026-12-31' }]),
    User: fakeModel([{ _id: U, username: 'kim', settings: { opacity: 30 } }]),
  };
  const snap = await unpack(await pack(await collect(m, U)));
  assert.equal(validate(snap).events.length, 1);
  // the user deletes everything and changes settings
  await m.Event.deleteMany({ userId: U });
  await m.Countdown.deleteMany({ userId: U });
  m.User.rows[0].settings = { opacity: 90 };
  await apply(m, U, snap);
  assert.deepEqual(m.Event.rows.filter((r) => r.userId === U).map((r) => r.title), ['회의']);
  assert.equal(m.Event.rows.filter((r) => r.userId === 'other').length, 1, "other users' data untouched");
  assert.equal(m.Countdown.rows.length, 1);
  assert.equal(m.User.rows[0].settings.opacity, 30);
  assert.throws(() => validate({ hello: 1 }), /백업 파일이 아닙니다/);
});
