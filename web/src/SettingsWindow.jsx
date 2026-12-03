import { useEffect, useRef, useState } from 'react';
import { api } from './lib/api.js';
import { mergeSettings, migrateSettings } from './lib/settings.js';
import { desktop } from './lib/desktop.js';
import { SettingsDialog } from './components/SettingsDialog.jsx';

/**
 * Desktop app only: the settings screen in its own window, so it can be moved anywhere on the
 * screen. Every change is sent straight to the calendar window for a live preview, and saved.
 */
const tabFromHash = () => window.location.hash.match(/^#\/settings(?:\/([\w.]+))?$/)?.[1] || 'calendar';

export default function SettingsWindow({ tab: firstTab }) {
  const [s, setS] = useState(null);
  const [me, setMe] = useState(null);
  const [tab, setTab] = useState(firstTab || 'calendar');
  // The PC app reuses this window for 「백업」「계정」…: only the address's #… part changes.
  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const pending = useRef({});
  const timer = useRef(null);

  useEffect(() => {
    document.body.classList.add('settings-window-body');
    api.me().then((m) => { setMe(m); setS(mergeSettings({ ...m.settings, ...(migrateSettings(m.settings) || {}) })); }).catch(() => {});
  }, []);

  const flush = () => {
    clearTimeout(timer.current);
    const body = pending.current;
    pending.current = {};
    if (Object.keys(body).length) return api.saveSettings(body).catch(() => {});
    return Promise.resolve();
  };

  const update = (patch) => {
    setS((cur) => mergeSettings({ ...cur, ...patch }));
    desktop?.previewSettings(patch); // instant preview in the calendar window
    pending.current = { ...pending.current, ...patch };
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 400);
  };

  useEffect(() => {
    const onUnload = () => flush();
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, []);

  const logout = async () => {
    await flush();
    await api.logout().catch(() => {});
    try { localStorage.setItem('wc_logout', String(Date.now())); } catch { /* ignore */ } // the calendar window shows the login screen
    window.close();
  };

  if (!s) return <div className="boot dark">설정을 불러오는 중…</div>;
  return (
    <SettingsDialog s={s} update={update} standalone initialTab={tab}
      onClose={() => flush().then(() => window.close())}
      me={me} onAccountSaved={() => api.me().then(setMe).catch(() => {})} onLogout={logout} />
  );
}
