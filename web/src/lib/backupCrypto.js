// Opens encrypted backup files (.wcbak) made by the server (server/src/lib/backupCrypto.js):
// AES-256-GCM, key = PBKDF2-SHA256(password, salt from the file), content gzip(JSON).
export const ENC_FORMAT = 'workcal-backup-enc';

const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Read a backup file's text: { encrypted: true, file } or { encrypted: false, snapshot }. Throws on other files. */
export function readBackupFile(text) {
  let f;
  try { f = JSON.parse(text); } catch { throw new Error('백업 파일을 읽을 수 없습니다.'); }
  if (f?.format === ENC_FORMAT) return { encrypted: true, file: f };
  if (f?.format === 'workcal-backup') return { encrypted: false, snapshot: f }; // older, unencrypted file
  throw new Error('업무 캘린더 백업 파일이 아닙니다.');
}

/** Decrypt with the backup password; throws 「비밀번호가 맞지 않습니다」 on a wrong one. */
export async function decryptBackup(file, password) {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(file.salt), iterations: file.iter },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  let plain;
  try {
    plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: b64(file.iv) }, key, b64(file.data)));
  } catch {
    throw new Error('비밀번호가 맞지 않습니다.');
  }
  const bytes = file.z ? await gunzip(plain) : plain;
  return JSON.parse(new TextDecoder().decode(bytes));
}
