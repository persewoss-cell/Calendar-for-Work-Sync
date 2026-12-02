import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Icon } from './Icon.jsx';
import { api } from '../lib/api.js';
import { desktop, isDesktop } from '../lib/desktop.js';

const KIND = { auto: '자동', manual: '수동', 'pre-restore': '복원 전' };
const fmt = (d) => {
  const t = new Date(d);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`;
};
const kb = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

/**
 * Save the current calendar as a file in 내 문서\업무캘린더 백업 (PC app only). Automatic files are
 * kept 30 days; manual ones get 「수동」 in the name and are kept.
 */
export async function savePcBackupFile(manual = false) {
  if (!desktop?.saveBackupFile) return null;
  const { fileName, snapshot } = await api.currentBackup();
  return desktop.saveBackupFile(fileName, JSON.stringify(snapshot, null, 1), manual);
}

/**
 * 백업: automatic backups (12:00 and 00:00) kept on the server and, in the PC app, also as files on
 * this PC; manual backup; restore from a backup or a backup file. Restoring first backs up the
 * current state ("복원 전"), so a restore can be undone too.
 */
export function BackupDialog({ onClose, onRestored }) {
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState('all');
  const fileRef = useRef(null);
  const pcFiles = Boolean(desktop?.saveBackupFile);

  const load = () => api.backups().then((r) => setList(r.backups)).catch((e) => { setList([]); setMsg(`!${e.message}`); });
  useEffect(() => { load(); }, []);

  const run = async (label, fn) => {
    setBusy(label);
    setMsg('');
    try { await fn(); } catch (e) { setMsg(`!${e.message}`); } finally { setBusy(''); }
  };

  const backupNow = () => run('backup', async () => {
    await api.createBackup();
    const path = await savePcBackupFile(true).catch(() => null);
    await load();
    setMsg(path ? '서버와 이 PC(내 문서\\업무캘린더 백업)에 백업했습니다.' : '서버에 백업했습니다.');
  });

  const restore = (b) => {
    if (!confirm(`${fmt(b.createdAt)} (${KIND[b.kind]}) 백업으로 되돌릴까요?\n\n일정·칸 색·D-day·설정이 모두 그 시점으로 바뀝니다.\n지금 상태는 「복원 전」 백업으로 먼저 저장되므로 다시 되돌릴 수 있습니다.`)) return;
    run(`restore-${b.id}`, async () => {
      await api.restoreBackup(b.id);
      await load();
      setMsg(`${fmt(b.createdAt)} 백업으로 복원했습니다.`);
      onRestored?.();
    });
  };

  const restoreFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    let snap;
    try { snap = JSON.parse(await file.text()); } catch { setMsg('!백업 파일을 읽을 수 없습니다.'); return; }
    if (snap?.format !== 'workcal-backup') { setMsg('!업무 캘린더 백업 파일이 아닙니다.'); return; }
    if (!confirm(`「${file.name}」 파일로 되돌릴까요?\n(${snap.createdAt ? fmt(snap.createdAt) : ''} 백업 · 일정 ${snap.events.length}개)\n\n지금 상태는 「복원 전」 백업으로 먼저 저장됩니다.`)) return;
    run('file', async () => {
      await api.restoreBackupFile(snap);
      await load();
      setMsg('파일에서 복원했습니다.');
      onRestored?.();
    });
  };

  const remove = (b) => {
    if (!confirm(`${fmt(b.createdAt)} ${KIND[b.kind]} 백업을 지울까요?`)) return;
    run(`del-${b.id}`, async () => { await api.deleteBackup(b.id); await load(); });
  };

  const shown = (list || []).filter((b) => filter === 'all' || b.kind === filter);
  const lastAuto = list?.find((b) => b.kind === 'auto');

  return (
    <Modal title="백업" onClose={onClose} width={600} className="backup-dialog">
      <div className="backup-info">
        <Icon name="clock" size={16} />
        <div>
          <b>자동 백업 · 매일 낮 12시, 밤 12시</b>
          <small>
            서버에 보관{pcFiles ? ' + 이 PC의 내 문서\\업무캘린더 백업 폴더에 파일로도 저장 (2중, PC 파일은 최근 30일·수동 백업은 계속)' : ''}.
            {' '}최근 30일은 모두, 1년까지는 하루 1개, 그 이전은 한 달에 1개씩 보관합니다.
            {lastAuto && <> 마지막 자동 백업: {fmt(lastAuto.createdAt)}</>}
          </small>
        </div>
      </div>
      <div className="backup-actions">
        <button type="button" className="btn primary" onClick={backupNow} disabled={!!busy}>
          <Icon name="download" size={15} /> {busy === 'backup' ? '백업하는 중…' : '지금 백업하기'}
        </button>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={!!busy}>
          <Icon name="upload" size={15} /> 백업 파일로 복원
        </button>
        {isDesktop && desktop?.openBackupFolder && (
          <button type="button" className="btn" onClick={() => desktop.openBackupFolder()}>
            <Icon name="note" size={15} /> PC 백업 폴더 열기
          </button>
        )}
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={restoreFile} />
      </div>
      {msg && <p className={`backup-msg ${msg.startsWith('!') ? 'bad' : ''}`}>{msg.replace(/^!/, '')}</p>}

      <div className="backup-filter">
        {[['all', '전체'], ['auto', '자동'], ['manual', '수동'], ['pre-restore', '복원 전']].map(([k, l]) => (
          <button type="button" key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>
        ))}
        <span className="muted">{list ? `${shown.length}개` : ''}</span>
      </div>
      <div className="backup-list">
        {!list && <p className="muted">불러오는 중…</p>}
        {list && shown.length === 0 && <p className="muted">아직 백업이 없습니다. 「지금 백업하기」를 누르거나 다음 자동 백업을 기다리세요.</p>}
        {shown.map((b) => (
          <div key={b.id} className="backup-row">
            <span className={`backup-kind ${b.kind}`}>{KIND[b.kind]}</span>
            <div className="backup-main">
              <strong>{fmt(b.createdAt)}</strong>
              <small>일정 {b.counts?.events ?? 0} · 칸 {b.counts?.days ?? 0} · D-day {b.counts?.countdowns ?? 0} · {kb(b.size || 0)}</small>
            </div>
            <a className="icon-btn tiny dark" href={api.backupFileUrl(b.id)} download title="파일로 받기" aria-label="파일로 받기"><Icon name="download" size={15} /></a>
            <button type="button" className="btn small" onClick={() => restore(b)} disabled={!!busy}>
              {busy === `restore-${b.id}` ? '복원 중…' : '복원'}
            </button>
            {b.kind !== 'auto' && (
              <button type="button" className="icon-btn tiny dark" onClick={() => remove(b)} title="이 백업 지우기" aria-label="백업 지우기" disabled={!!busy}>
                <Icon name="trash" size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}
