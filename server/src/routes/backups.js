import { Router } from 'express';
import express from 'express';
import mongoose from 'mongoose';
import { Backup } from '../models/Backup.js';
import { Event } from '../models/Event.js';
import { DayStyle } from '../models/DayStyle.js';
import { Countdown } from '../models/Countdown.js';
import { User } from '../models/User.js';
import { notify } from '../lib/realtime.js';
import { apply, collect, currentSlot, pack, toPrune, unpack, validate } from '../lib/backup.js';
import { deriveNewKey, encryptSnapshot } from '../lib/backupCrypto.js';

const models = { Event, DayStyle, Countdown, User };

/** Make one backup for a user. */
export async function makeBackup(userId, kind, slot = null) {
  const snap = await collect(models, userId);
  const data = await pack(snap);
  const b = await Backup.create({
    userId, kind, slot, data, size: data.length,
    counts: { events: snap.events.length, days: snap.days.length, countdowns: snap.countdowns.length },
  });
  await prune(userId);
  return b;
}

async function prune(userId) {
  const list = await Backup.find({ userId }, 'kind createdAt').lean();
  const ids = toPrune(list);
  if (ids.length) await Backup.deleteMany({ _id: { $in: ids } });
}

/**
 * Twice a day (12:00 and 00:00 Korea time): back up every user whose backup for the current slot is
 * missing. Checked every few minutes, so a slot missed while the server was asleep is made on waking.
 */
export async function runAutoBackups() {
  if (mongoose.connection.readyState !== 1) return;
  const slot = currentSlot();
  const users = await User.find({}, '_id').lean();
  for (const u of users) {
    const done = await Backup.exists({ userId: u._id, kind: 'auto', slot: { $gte: slot } });
    if (done) continue;
    try { await makeBackup(u._id, 'auto', slot); } catch (err) { console.error('[backup] failed for', String(u._id), err.message); }
  }
}

export function startAutoBackups() {
  const tick = () => runAutoBackups().catch((err) => console.error('[backup]', err.message));
  setTimeout(tick, 20e3);
  return setInterval(tick, 5 * 60e3);
}

// Backup files are always encrypted with the user's backup password; without one there is no file.
async function encOf(userId) {
  const u = await User.findById(userId, 'backupEnc').lean();
  return u?.backupEnc?.key ? u.backupEnc : null;
}
const NEED_PASSWORD = { error: '백업 비밀번호를 먼저 정해 주세요.', code: 'need-password' };

const listItem = (b) => ({ id: b._id, kind: b.kind, createdAt: b.createdAt, slot: b.slot, counts: b.counts, size: b.size });
const fileName = (snap, when) => {
  const k = new Date(new Date(when).getTime() + 9 * 3600e3).toISOString(); // Korea time
  return `workcal-backup-${snap.user?.username || 'user'}-${k.slice(0, 10)}-${k.slice(11, 13)}${k.slice(14, 16)}.wcbak`;
};

export const backupsRouter = Router();
// Express 4 does not catch errors thrown by async handlers: pass them on to the error handler.
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

backupsRouter.get('/', wrap(async (req, res) => {
  const list = await Backup.find({ userId: req.user._id }, '-data').sort({ createdAt: -1 }).lean();
  const enc = await encOf(req.user._id);
  res.json({ backups: list.map(listItem), nextSlot: new Date(currentSlot().getTime() + 12 * 3600e3), encryption: { set: Boolean(enc), setAt: enc?.setAt || null } });
}));

backupsRouter.post('/', wrap(async (req, res) => {
  const b = await makeBackup(req.user._id, 'manual');
  res.status(201).json(listItem(b));
}));

// 백업 비밀번호 (set or change). Files made before a change still open with the old password.
backupsRouter.put('/password', wrap(async (req, res) => {
  const password = String(req.body?.password || '');
  if (password.length < 4) return res.status(400).json({ error: '백업 비밀번호는 4자 이상으로 정해 주세요.' });
  const enc = { ...deriveNewKey(password), setAt: new Date() };
  await User.updateOne({ _id: req.user._id }, { $set: { backupEnc: enc } });
  res.json({ set: true, setAt: enc.setAt });
}));

// The current calendar as an encrypted backup file (the PC app saves it in its backup folder).
backupsRouter.get('/current', wrap(async (req, res) => {
  const enc = await encOf(req.user._id);
  if (!enc) return res.status(409).json(NEED_PASSWORD);
  const snap = await collect(models, req.user._id);
  res.json({ fileName: fileName(snap, snap.createdAt), file: encryptSnapshot(snap, enc) });
}));

backupsRouter.get('/:id/file', wrap(async (req, res) => {
  const b = await Backup.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!b) return res.status(404).json({ error: '백업을 찾을 수 없습니다.' });
  const enc = await encOf(req.user._id);
  if (!enc) return res.status(409).json(NEED_PASSWORD);
  const snap = await unpack(b.data.buffer ? Buffer.from(b.data.buffer) : b.data);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName(snap, b.createdAt)}"`);
  res.type('application/octet-stream').send(encryptSnapshot(snap, enc));
}));

async function restore(req, res, snap) {
  validate(snap);
  await makeBackup(req.user._id, 'pre-restore'); // so the restore itself can be undone
  await apply(models, req.user._id, snap);
  for (const kind of ['events', 'days', 'countdowns', 'settings']) notify(req.user._id, kind);
  res.json({ ok: true, counts: { events: snap.events.length, days: snap.days.length, countdowns: snap.countdowns.length } });
}

backupsRouter.post('/:id/restore', wrap(async (req, res) => {
  const b = await Backup.findOne({ _id: req.params.id, userId: req.user._id }).lean();
  if (!b) return res.status(404).json({ error: '백업을 찾을 수 없습니다.' });
  await restore(req, res, await unpack(b.data.buffer ? Buffer.from(b.data.buffer) : b.data));
}));

// Restore from a backup file (e.g. one saved on the PC). Large files allowed.
backupsRouter.post('/restore-file', express.json({ limit: '100mb' }), wrap(async (req, res) => {
  await restore(req, res, req.body);
}));

backupsRouter.delete('/:id', wrap(async (req, res) => {
  await Backup.deleteOne({ _id: req.params.id, userId: req.user._id, kind: { $ne: 'auto' } });
  res.json({ ok: true });
}));
