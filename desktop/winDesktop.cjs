// Windows only: keep a window on the desktop, under every program and above the desktop icons.
//
// The calendar must NOT be owned by the desktop window: that window belongs to Explorer, and a
// cross-process owner joins the two programs' input state, after which Explorer's own popups
// (submenus such as 새로 만들기 >, warning dialogs) can open behind other windows. Instead the
// window is placed in the window order directly above the desktop icons, gets the tool-window style
// (no taskbar button), and is brought back when the user shows the desktop (Win+D).

let api;

function load() {
  if (api !== undefined) return api;
  api = null;
  if (process.platform !== 'win32') return api;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    api = {
      FindWindowW: user32.func('intptr_t __stdcall FindWindowW(str16 cls, str16 name)'),
      FindWindowExW: user32.func('intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 cls, str16 name)'),
      SetWindowLongPtrW: user32.func('intptr_t __stdcall SetWindowLongPtrW(intptr_t hwnd, int index, intptr_t value)'),
      GetWindowLongPtrW: user32.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t hwnd, int index)'),
      SetWindowPos: user32.func('bool __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)'),
      IsWindow: user32.func('bool __stdcall IsWindow(intptr_t hwnd)'),
      GetWindow: user32.func('intptr_t __stdcall GetWindow(intptr_t hwnd, uint32_t cmd)'),
      GetClassNameW: user32.func('int __stdcall GetClassNameW(intptr_t hwnd, _Out_ uint8_t *buf, int max)'),
      GetAncestor: user32.func('intptr_t __stdcall GetAncestor(intptr_t hwnd, uint32_t flags)'),
      IsIconic: user32.func('bool __stdcall IsIconic(intptr_t hwnd)'),
      koffi,
    };
    // SetWinEventHook: tells us whenever another window comes to the foreground.
    const POINT = koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' });
    api.WindowFromPoint = user32.func('__stdcall', 'WindowFromPoint', 'intptr_t', [POINT]);
    api.WinEventProc = koffi.proto('void __stdcall WinEventProc(intptr_t hook, uint32_t event, intptr_t hwnd, int32_t idObject, int32_t idChild, uint32_t thread, uint32_t time)');
    api.SetWinEventHook = user32.func('intptr_t __stdcall SetWinEventHook(uint32_t eventMin, uint32_t eventMax, intptr_t hmod, WinEventProc *proc, uint32_t pid, uint32_t tid, uint32_t flags)');
    api.UnhookWinEvent = user32.func('bool __stdcall UnhookWinEvent(intptr_t hook)');
  } catch (err) {
    console.warn('[desktop] native desktop pinning unavailable:', err.message);
    api = null;
  }
  return api;
}

const GWLP_HWNDPARENT = -8;
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_APPWINDOW = 0x00040000;
const SWP_NOZORDER = 0x0004;
const SWP_FRAMECHANGED = 0x0020;
const GW_HWNDPREV = 3;
const GA_ROOT = 2;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const SWP_NOACTIVATE = 0x0010;

const isNull = (h) => !h || Number(h) === 0;

function hwndOf(win) {
  const buf = win.getNativeWindowHandle();
  return buf.length >= 8 ? buf.readBigInt64LE(0) : BigInt(buf.readInt32LE(0));
}

/** The window that hosts the desktop icons (Progman, or a WorkerW behind it). */
function desktopOwner(a) {
  const progman = a.FindWindowW('Progman', null);
  if (isNull(progman)) return null;
  if (!isNull(a.FindWindowExW(progman, 0, 'SHELLDLL_DefView', null))) return progman;
  let worker = 0;
  for (let i = 0; i < 64; i++) {
    worker = a.FindWindowExW(0, worker, 'WorkerW', null);
    if (isNull(worker)) break;
    if (!isNull(a.FindWindowExW(worker, 0, 'SHELLDLL_DefView', null))) return worker;
  }
  return progman;
}

const same = (x, y) => !isNull(x) && !isNull(y) && BigInt(x) === BigInt(y);

function className(a, hwnd) {
  if (isNull(hwnd)) return '';
  const buf = Buffer.alloc(512);
  const n = a.GetClassNameW(hwnd, buf, 256);
  return n > 0 ? buf.toString('utf16le', 0, n * 2) : '';
}

/** Undo an owner set by older versions (the cause of Explorer popups opening behind windows). */
function detachFromDesktop(win) {
  const a = load();
  if (!a || !win || win.isDestroyed()) return;
  try {
    const h = hwndOf(win);
    if (!isNull(a.GetWindowLongPtrW(h, GWLP_HWNDPARENT))) a.SetWindowLongPtrW(h, GWLP_HWNDPARENT, 0);
  } catch (err) {
    console.warn('[desktop] detach failed:', err.message);
  }
}

/** Put the window just above the desktop icons: under all normal windows, but still visible. */
function sendToBottom(win) {
  const a = load();
  if (!a || !win || win.isDestroyed()) return;
  try {
    const h = hwndOf(win);
    const host = desktopOwner(a);
    if (isNull(host)) return;
    const above = a.GetWindow(host, GW_HWNDPREV); // the window right above the desktop icons
    if (same(above, h)) return; // already there
    // SetWindowPos places our window *below* `above`, i.e. directly over the desktop.
    a.SetWindowPos(h, isNull(above) ? 0 : above, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  } catch (err) {
    console.warn('[desktop] sendToBottom failed:', err.message);
  }
}

/** Keep `win` on the desktop layer (no owner, no taskbar button, above the icons). */
function attachToDesktop(win) {
  detachFromDesktop(win);
  setNoTaskbar(win, true);
  sendToBottom(win);
  return Boolean(load());
}

/** Is this the desktop itself (what becomes active after Win+D or a click on the desktop)? */
function isDesktopWindow(hwnd) {
  const a = load();
  if (!a) return false;
  try {
    const c = className(a, a.GetAncestor(hwnd, GA_ROOT) || hwnd);
    return c === 'Progman' || c === 'WorkerW';
  } catch {
    return false;
  }
}

/**
 * After Win+D: true when the desktop (not our window, not another program) is what shows at the
 * given screen points (physical pixels) of the calendar, or when the calendar was minimized.
 */
function hiddenUnderDesktop(win, points) {
  const a = load();
  if (!a || !win || win.isDestroyed()) return false;
  try {
    const h = hwndOf(win);
    if (a.IsIconic(h)) return true;
    return points.some((p) => {
      const root = a.GetAncestor(a.WindowFromPoint({ x: Math.round(p.x), y: Math.round(p.y) }), GA_ROOT);
      if (same(root, h)) return false;
      const c = className(a, root);
      return c === 'Progman' || c === 'WorkerW';
    });
  } catch {
    return false;
  }
}

/**
 * Never show a taskbar button for `win` (on = true): a "tool window" style that Windows keeps, unlike
 * Electron's skipTaskbar, which Windows may undo after hide/show, activation or an owner change.
 * Returns true when the style had to be (re)applied.
 */
function setNoTaskbar(win, on = true) {
  const a = load();
  if (!a || !win || win.isDestroyed()) return false;
  try {
    const h = hwndOf(win);
    const cur = BigInt(a.GetWindowLongPtrW(h, GWL_EXSTYLE));
    const want = on
      ? (cur | BigInt(WS_EX_TOOLWINDOW)) & ~BigInt(WS_EX_APPWINDOW)
      : cur & ~BigInt(WS_EX_TOOLWINDOW);
    if (want === cur) return false;
    a.SetWindowLongPtrW(h, GWL_EXSTYLE, Number(want));
    a.SetWindowPos(h, 0, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    return true;
  } catch (err) {
    console.warn('[desktop] taskbar style failed:', err.message);
    return false;
  }
}

const EVENT_SYSTEM_FOREGROUND = 0x0003;
const EVENT_SYSTEM_MINIMIZEEND = 0x0017;
const WINEVENT_OUTOFCONTEXT = 0x0000;
const WINEVENT_SKIPOWNPROCESS = 0x0002;

let hook = null;
let hookCallback = null;
let hookActive = false; // must stay referenced, or it is garbage-collected while Windows still calls it

/**
 * Call `onOtherWindow(hwnd)` whenever a window of another program becomes the foreground
 * window (e.g. an Explorer dialog popping up). Returns a function that stops watching.
 */
function watchForeground(onOtherWindow) {
  const a = load();
  if (!a || hook) return () => {};
  try {
    hookActive = true;
    hookCallback = a.koffi.register((_hook, _event, hwnd) => {
      if (!hookActive) return; // already stopped: Windows may still deliver queued events
      try { onOtherWindow(hwnd); } catch { /* never throw into Windows */ }
    }, a.koffi.pointer(a.WinEventProc));
    hook = a.SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND, 0, hookCallback, 0, 0,
      WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
    if (isNull(hook)) throw new Error('SetWinEventHook returned 0');
  } catch (err) {
    console.warn('[desktop] foreground watch unavailable:', err.message);
    hook = null;
  }
  return () => {
    hookActive = false;
    if (!hook) return;
    try { a.UnhookWinEvent(hook); } catch { /* ignore */ }
    // The callback is deliberately NOT unregistered: Windows can still call it for events already
    // queued, and calling a freed callback crashes the app (seen at Windows shutdown). It is freed
    // with the process.
    hook = null;
  };
}

module.exports = { attachToDesktop, detachFromDesktop, sendToBottom, setNoTaskbar, isDesktopWindow, hiddenUnderDesktop, watchForeground, isSupported: () => Boolean(load()) };
