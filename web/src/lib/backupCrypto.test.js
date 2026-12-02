import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptBackup, readBackupFile } from './backupCrypto.js';
import { deriveNewKey, encryptSnapshot } from '../../../server/src/lib/backupCrypto.js';

const snap = { format: 'workcal-backup', version: 1, createdAt: '2026-12-02T03:00:00Z', events: [{ title: '비밀 회의' }], days: [], countdowns: [], settings: {} };

test('a file made by the server opens in the browser with the password', async () => {
  const text = encryptSnapshot(snap, deriveNewKey('1234abcd'));
  assert.ok(!text.includes('비밀 회의') && !text.includes('title'), 'not readable in a text editor');
  const r = readBackupFile(text);
  assert.equal(r.encrypted, true);
  assert.deepEqual(await decryptBackup(r.file, '1234abcd'), snap);
  await assert.rejects(decryptBackup(r.file, 'wrong'), /비밀번호가 맞지 않습니다/);
});

test('older plain files are still accepted; others refused', () => {
  assert.equal(readBackupFile(JSON.stringify(snap)).encrypted, false);
  assert.throws(() => readBackupFile('{"a":1}'), /백업 파일이 아닙니다/);
});
