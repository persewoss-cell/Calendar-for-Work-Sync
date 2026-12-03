import { useEffect, useRef, useState } from 'react';
import { Modal } from './Modal.jsx';
import { Icon } from './Icon.jsx';
import { api } from '../lib/api.js';
import { desktop } from '../lib/desktop.js';
import { decryptBackup, readBackupFile } from '../lib/backupCrypto.js';

const KIND = { auto: '자동', manual: '수동', 'pre-restore': '복원 전' };
const fmt = (d) => {
  const t = new Date(d);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`;
};
const kb = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

/**
 * Save the current calendar as an encrypted file in this PC's backup folder (PC app only).
 * Automatic files are kept 30 days; manual ones get 「수동」 in the name and are kept.
 * Throws (status 409) while no backup password is set.
 */
export async function savePcBackupFile(manual = false) {
  if (!desktop?.saveBackupFile) return null;
  const { fileName, file } = await api.currentBackup();
  return desktop.saveBackupFile(fileName, file, manual);
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Set or change the backup password (typed twice). */
function PasswordForm({ changing, onDone, onCancel }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (a.length < 4) return setErr('4자 이상으로 정해 주세요.');
    if (a !== b) return setErr('두 번 입력한 비밀번호가 다릅니다.');
    setBusy(true);
    try { await api.setBackupPassword(a); onDone(); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="backup-pw-form" onSubmit={submit}>
      <input className="input" type="password" placeholder={changing ? '새 백업 비밀번호' : '백업 비밀번호 (4자 이상)'} value={a} onChange={(e) => setA(e.target.value)} autoFocus autoComplete="new-password" />
      <input className="input" type="password" placeholder="한 번 더 입력" value={b} onChange={(e) => setB(e.target.value)} autoComplete="new-password" />
      <button type="submit" className="btn primary small" disabled={busy}>{busy ? '저장 중…' : '저장'}</button>
      {onCancel && <button type="button" className="btn small" onClick={onCancel}>취소</button>}
      <small className="backup-pw-note">
        PC 백업 파일과 내려받는 백업 파일이 이 비밀번호로 잠깁니다. 잊으면 그 파일은 열 수 없으니 꼭 기억해 두세요 (서버 백업으로 복원하는 데는 필요 없습니다).
        {changing && ' 바꾸기 전에 만든 파일은 예전 비밀번호로 엽니다.'}
      </small>
      {err && <small className="bad">{err}</small>}
    </form>
  );
}

/**
 * 백업: automatic backups (09:00 and 15:00) kept on the server and, in the PC app, also as encrypted
 * files in a folder of the user's choice; manual backup; restore from a backup or a backup file.
 * Restoring first backs up the current state ("복원 전"), so a restore can be undone too.
 */
export function BackupPanel({ onRestored }) {
  const [list, setList] = useState(null);
  const [enc, setEnc] = useState(null); // { set, setAt }
  const [pwForm, setPwForm] = useState(false);
  const [folder, setFolder] = useState(null); // { dir, isDefault }
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState('all');
  const [pending, setPending] = useState(null); // encrypted file waiting for its password { name, file }
  const [filePw, setFilePw] = useState('');
  const fileRef = useRef(null);
  const pcFiles = Boolean(desktop?.saveBackupFile);

  const load = () => api.backups()
    .then((r) => { setList(r.backups); setEnc(r.encryption || { set: false }); })
    .catch((e) => { setList([]); setMsg(`!${e.message}`); });
  useEffect(() => {
    load();
    desktop?.getBackupFolder?.().then(setFolder).catch(() => {});
  }, []);

  const run = async (label, fn) => {
    setBusy(label);
    setMsg('');
    try { await fn(); } catch (e) { setMsg(`!${e.message}`); } finally { setBusy(''); }
  };

  const backupNow = () => run('backup', async () => {
    await api.createBackup();
    let path = null;
    if (pcFiles && enc?.set) path = await savePcBackupFile(true).catch(() => null);
    await load();
    setMsg(path ? '서버와 이 PC 백업 폴더에 백업했습니다.' : pcFiles && !enc?.set ? '서버에 백업했습니다. (PC 파일은 백업 비밀번호를 정한 뒤부터 저장됩니다.)' : '서버에 백업했습니다.');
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

  const getFile = (b) => run(`file-${b.id}`, async () => {
    if (!enc?.set) { setPwForm(true); throw new Error('파일로 받으려면 먼저 백업 비밀번호를 정해 주세요.'); }
    const { name, text } = await api.backupFile(b.id);
    download(name, text);
    setMsg('암호화된 백업 파일을 저장했습니다.');
  });

  const restoreSnapshot = (name, snap) => {
    if (!confirm(`「${name}」 파일로 되돌릴까요?\n(${snap.createdAt ? fmt(snap.createdAt) : ''} 백업 · 일정 ${snap.events.length}개)\n\n지금 상태는 「복원 전」 백업으로 먼저 저장됩니다.`)) return;
    run('file', async () => {
      await api.restoreBackupFile(snap);
      await load();
      setMsg('파일에서 복원했습니다.');
      onRestored?.();
    });
  };

  const pickFile = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setMsg('');
    try {
      const r = readBackupFile(await f.text());
      if (r.encrypted) { setPending({ name: f.name, file: r.file }); setFilePw(''); } else restoreSnapshot(f.name, r.snapshot);
    } catch (x) { setMsg(`!${x.message}`); }
  };

  const unlock = (e) => {
    e.preventDefault();
    run('unlock', async () => {
      const snap = await decryptBackup(pending.file, filePw);
      const name = pending.name;
      setPending(null);
      restoreSnapshot(name, snap);
    });
  };

  const remove = (b) => {
    if (!confirm(`${fmt(b.createdAt)} ${KIND[b.kind]} 백업을 지울까요?`)) return;
    run(`del-${b.id}`, async () => { await api.deleteBackup(b.id); await load(); });
  };

  const changeFolder = () => desktop.chooseBackupFolder().then((r) => { if (r) { setFolder(r); setMsg('PC 백업 폴더를 바꿨습니다.'); } });
  const resetFolder = () => desktop.resetBackupFolder().then((r) => { setFolder(r); setMsg('PC 백업 폴더를 기본 위치로 되돌렸습니다.'); });

  const shown = (list || []).filter((b) => filter === 'all' || b.kind === filter);
  const lastAuto = list?.find((b) => b.kind === 'auto');

  return (
    <div className="backup-panel">
      <div className="backup-info">
        <Icon name="clock" size={16} />
        <div>
          <b>자동 백업 · 매일 오전 9시, 오후 3시</b>
          <small>
            서버에 보관{pcFiles ? ' + 이 PC의 백업 폴더에 암호화된 파일로도 저장 (2중)' : ''}.
            {' '}서버는 최근 30일은 모두, 1년까지는 하루 1개, 그 이전은 한 달에 1개씩{pcFiles ? ', PC 파일은 최근 30일(수동 백업은 계속)' : ''} 보관합니다.
            {lastAuto && <> 마지막 자동 백업: {fmt(lastAuto.createdAt)}</>}
          </small>
        </div>
      </div>

      <div className="backup-settings">
        <div className="backup-set-row">
          <span className="backup-set-label"><Icon name="lock" size={14} /> 백업 비밀번호</span>
          {enc && !pwForm && (enc.set
            ? <><span className="backup-set-value">설정됨{enc.setAt ? ` (${fmt(enc.setAt).slice(0, 10)})` : ''}</span><button type="button" className="btn small" onClick={() => setPwForm(true)}>변경</button></>
            : <><span className="backup-set-value warn">아직 없음{pcFiles ? ' — PC 파일 백업이 멈춰 있습니다' : ''}</span><button type="button" className="btn primary small" onClick={() => setPwForm(true)}>정하기</button></>)}
        </div>
        {pwForm && <PasswordForm changing={enc?.set} onCancel={() => setPwForm(false)} onDone={() => { setPwForm(false); load(); setMsg('백업 비밀번호를 저장했습니다.'); }} />}
        {pcFiles && folder && (
          <div className="backup-set-row">
            <span className="backup-set-label"><Icon name="note" size={14} /> PC 백업 폴더</span>
            <span className="backup-set-value path" title={folder.dir}>{folder.dir}{folder.isDefault ? ' (기본)' : ''}</span>
            <button type="button" className="btn small" onClick={changeFolder}>바꾸기</button>
            {!folder.isDefault && <button type="button" className="btn small" onClick={resetFolder}>기본으로</button>}
            <button type="button" className="btn small" onClick={() => desktop.openBackupFolder()}>열기</button>
          </div>
        )}
      </div>

      <div className="backup-actions">
        <button type="button" className="btn primary" onClick={backupNow} disabled={!!busy}>
          <Icon name="download" size={15} /> {busy === 'backup' ? '백업하는 중…' : '지금 백업하기'}
        </button>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={!!busy}>
          <Icon name="upload" size={15} /> 백업 파일로 복원
        </button>
        <input ref={fileRef} type="file" accept=".wcbak,.json" hidden onChange={pickFile} />
      </div>
      {pending && (
        <form className="backup-pw-form" onSubmit={unlock}>
          <span>「{pending.name}」 은(는) 잠긴 파일입니다. 이 파일을 만들 때의 백업 비밀번호를 입력하세요.</span>
          <input className="input" type="password" placeholder="백업 비밀번호" value={filePw} onChange={(e) => setFilePw(e.target.value)} autoFocus />
          <button type="submit" className="btn primary small" disabled={!filePw || busy === 'unlock'}>{busy === 'unlock' ? '여는 중…' : '열기'}</button>
          <button type="button" className="btn small" onClick={() => setPending(null)}>취소</button>
        </form>
      )}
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
            <button type="button" className="icon-btn tiny dark" onClick={() => getFile(b)} title="암호화된 파일로 받기" aria-label="파일로 받기" disabled={!!busy}><Icon name="download" size={15} /></button>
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
    </div>
  );
}

export function BackupDialog({ onClose, onRestored }) {
  return <Modal title="백업" onClose={onClose} width={620} className="backup-dialog"><BackupPanel onRestored={onRestored} /></Modal>;
}
