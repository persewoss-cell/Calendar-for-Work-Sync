// Encrypted backup files (.wcbak): gzip(JSON) → AES-256-GCM with a key from PBKDF2-SHA256(password).
// The web app decrypts the same format with WebCrypto (web/src/lib/backupCrypto.js).
import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const ENC_FORMAT = 'workcal-backup-enc';
export const ITERATIONS = 210000;

/** A new key for a backup password: { salt, key, iter } (base64). */
export function deriveNewKey(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.pbkdf2Sync(String(password), salt, ITERATIONS, 32, 'sha256');
  return { salt: salt.toString('base64'), key: key.toString('base64'), iter: ITERATIONS };
}

/** The file text for a snapshot, locked with the stored key. */
export function encryptSnapshot(snapshot, enc) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(enc.key, 'base64'), iv);
  const plain = zlib.gzipSync(Buffer.from(JSON.stringify(snapshot)));
  const data = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]); // WebCrypto layout: ciphertext ‖ tag
  return JSON.stringify({
    format: ENC_FORMAT, v: 1, kdf: 'PBKDF2-SHA256', iter: enc.iter, salt: enc.salt, iv: iv.toString('base64'), z: 1,
    createdAt: snapshot.createdAt, data: data.toString('base64'),
  });
}

/** Open a file with its password (for tests and tools; the app opens files in the browser). */
export function decryptFile(text, password) {
  const f = JSON.parse(text);
  if (f.format !== ENC_FORMAT) throw new Error('not an encrypted backup');
  const key = crypto.pbkdf2Sync(String(password), Buffer.from(f.salt, 'base64'), f.iter, 32, 'sha256');
  const raw = Buffer.from(f.data, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(f.iv, 'base64'));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  const plain = Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]);
  return JSON.parse((f.z ? zlib.gunzipSync(plain) : plain).toString('utf8'));
}
