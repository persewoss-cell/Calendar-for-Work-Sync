// Backups: a full copy of a user's calendar, made at 09:00 and 15:00 Korea time (UTC+9, no DST)
// and on request, kept for a long time with thinning:
//   last 30 days: every backup · up to a year: the newest of each day · older: the newest of each month.
// Manual backups are kept (newest 200); "before restore" backups the newest 50.
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

export const FORMAT = 'workcal-backup';
const KST = 9 * 3600e3;
const DAY = 24 * 3600e3;
export const SLOT_HOURS = [9, 15]; // Korea time

/** The most recent backup slot (09:00 or 15:00 Korea time) at or before `now`. */
export function currentSlot(now = new Date()) {
  const t = now.getTime() + KST;
  const day = Math.floor(t / DAY) * DAY;
  // today's slots, newest first, then yesterday's last one
  const candidates = [...SLOT_HOURS].reverse().map((h) => day + h * 3600e3).concat(day - DAY + SLOT_HOURS.at(-1) * 3600e3);
  return new Date(candidates.find((c) => c <= t) - KST);
}

const kstDay = (d) => new Date(d.getTime() + KST).toISOString().slice(0, 10);
const kstMonth = (d) => kstDay(d).slice(0, 7);

/** Ids of backups to delete. `list` = [{ _id, kind, createdAt }]. */
export function toPrune(list, now = new Date()) {
  const drop = [];
  const byNewest = [...list].sort((a, b) => b.createdAt - a.createdAt);
  const seenDay = new Set();
  const seenMonth = new Set();
  let manual = 0;
  let pre = 0;
  for (const b of byNewest) {
    if (b.kind === 'manual') { if (++manual > 200) drop.push(b._id); continue; }
    if (b.kind === 'pre-restore') { if (++pre > 50) drop.push(b._id); continue; }
    const age = now - b.createdAt;
    if (age <= 30 * DAY) continue;
    if (age <= 365 * DAY) {
      const k = kstDay(b.createdAt);
      if (seenDay.has(k)) drop.push(b._id); else seenDay.add(k);
      continue;
    }
    const k = kstMonth(b.createdAt);
    if (seenMonth.has(k)) drop.push(b._id); else seenMonth.add(k);
  }
  return drop;
}

const strip = ({ __v, userId, ...rest }) => rest;

/** Everything of one user as a plain object (the content of a backup file). */
export async function collect({ Event, DayStyle, Countdown, User }, userId) {
  const [events, days, countdowns, user] = await Promise.all([
    Event.find({ userId, deleted: false }).lean(),
    DayStyle.find({ userId }).lean(),
    Countdown.find({ userId }).lean(),
    User.findById(userId).lean(),
  ]);
  return {
    format: FORMAT,
    version: 1,
    createdAt: new Date().toISOString(),
    user: { username: user?.username, name: user?.name },
    settings: user?.settings || {},
    events: events.map(strip),
    days: days.map(strip),
    countdowns: countdowns.map(strip),
  };
}

export const pack = (snapshot) => gzip(Buffer.from(JSON.stringify(snapshot)));
export const unpack = async (buf) => JSON.parse((await gunzip(buf)).toString('utf8'));

/** Check a snapshot read from a file or the database. Throws a Korean message when it isn't one. */
export function validate(snap) {
  if (!snap || snap.format !== FORMAT || !Array.isArray(snap.events) || !Array.isArray(snap.days) || !Array.isArray(snap.countdowns)) {
    throw Object.assign(new Error('업무 캘린더 백업 파일이 아닙니다.'), { status: 400 });
  }
  return snap;
}

/** Replace the user's calendar with the snapshot's content. */
export async function apply({ Event, DayStyle, Countdown, User }, userId, snap) {
  validate(snap);
  const own = (x) => ({ ...x, userId });
  await Event.deleteMany({ userId });
  await DayStyle.deleteMany({ userId });
  await Countdown.deleteMany({ userId });
  if (snap.events.length) await Event.insertMany(snap.events.map(own), { ordered: false });
  if (snap.days.length) await DayStyle.insertMany(snap.days.map(own), { ordered: false });
  if (snap.countdowns.length) await Countdown.insertMany(snap.countdowns.map(own), { ordered: false });
  if (snap.settings && typeof snap.settings === 'object') await User.updateOne({ _id: userId }, { $set: { settings: snap.settings } });
}
