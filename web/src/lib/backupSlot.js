// Same schedule as the server: backups at 00:00 and 12:00 Korea time (UTC+9).
const KST = 9 * 3600e3;
const HALF_DAY = 12 * 3600e3;
export const currentSlot = (now = Date.now()) => Math.floor((now + KST) / HALF_DAY) * HALF_DAY - KST;
