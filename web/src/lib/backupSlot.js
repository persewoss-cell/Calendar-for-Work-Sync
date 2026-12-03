// Same schedule as the server (server/src/lib/backup.js): backups at 09:00 and 15:00 Korea time (UTC+9).
const KST = 9 * 3600e3;
const DAY = 24 * 3600e3;
const SLOT_HOURS = [9, 15];

/** The most recent slot at or before `now`, as a UTC timestamp. */
export function currentSlot(now = Date.now()) {
  const t = now + KST;
  const day = Math.floor(t / DAY) * DAY;
  const candidates = [...SLOT_HOURS].reverse().map((h) => day + h * 3600e3).concat(day - DAY + SLOT_HOURS.at(-1) * 3600e3);
  return candidates.find((c) => c <= t) - KST;
}
