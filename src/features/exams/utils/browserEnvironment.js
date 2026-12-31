// What a web page can learn about its own browser before an exam, using supported APIs only.
// A page cannot see installed extensions, built-in AI assistants, screen recorders or other
// programs; those are controlled by the school's device and browser policies (see
// docs/QUAN_TRI_TRINH_DUYET_THI.md). Nothing here identifies the student or the device.

const KNOWN = ['Microsoft Edge', 'Google Chrome', 'Opera', 'Brave', 'Vivaldi', 'Chromium'];

/** Brand and major version from User-Agent Client Hints, falling back to the UA string. */
export function browserBrand(nav = globalThis.navigator) {
  const brands = nav?.userAgentData?.brands;
  if (Array.isArray(brands) && brands.length) {
    const pick = KNOWN.map(name => brands.find(b => b.brand === name)).find(Boolean)
      || brands.find(b => !/not.?a.?brand/i.test(b.brand));
    if (pick) return { brand: pick.brand, major: Number.parseInt(pick.version, 10) || null, chromium: brands.some(b => b.brand === 'Chromium') };
  }
  const ua = String(nav?.userAgent || '');
  const match = [[/Edg\/(\d+)/, 'Microsoft Edge'], [/Firefox\/(\d+)/, 'Firefox'], [/Chrome\/(\d+)/, 'Google Chrome'], [/Version\/(\d+).*Safari/, 'Safari']]
    .map(([re, brand]) => [ua.match(re), brand]).find(([m]) => m);
  return match ? { brand: match[1], major: Number(match[0][1]), chromium: /Chrome\//.test(ua) } : { brand: 'unknown', major: null, chromium: false };
}

/** Facts sent once when the attempt starts (functions/integrity.js sanitizeEnv keeps only these). */
export async function browserEnvironment(win = globalThis.window) {
  const nav = win?.navigator || {};
  const { brand, major } = browserBrand(nav);
  let managed = null;
  // Device Attributes API: only answers inside policy-installed kiosk or web apps.
  if (typeof nav.managed?.getAnnotatedAssetId === 'function') {
    managed = await Promise.race([nav.managed.getAnnotatedAssetId().then(() => true, () => false), new Promise(done => setTimeout(done, 1500, null))]);
  }
  return {
    brand, major,
    mobile: typeof nav.userAgentData?.mobile === 'boolean' ? nav.userAgentData.mobile : /Mobi|Android|iPhone|iPad/i.test(nav.userAgent || ''),
    touch: !!win?.matchMedia?.('(pointer: coarse)').matches,
    automation: nav.webdriver === true,
    managed,
    fullscreen: !!win?.document?.fullscreenEnabled,
    screenApi: !!win?.isSecureContext && typeof win?.getScreenDetails === 'function',
    broadcastChannel: typeof win?.BroadcastChannel === 'function',
    keyboardLock: typeof nav.keyboard?.lock === 'function',
    forcedColors: !!win?.matchMedia?.('(forced-colors: active)').matches,
    documentPip: 'documentPictureInPicture' in (win || {}),
    mutationObserver: typeof win?.MutationObserver === 'function',
  };
}

/**
 * Pre-exam checks for the lobby. `required` items mirror what the exam already enforces;
 * the rest are information. Automation is reported to the teacher, never used to refuse entry.
 */
export function readinessChecks(env, { profile, framed = false, secure = true }) {
  if (!env || !profile?.monitored) return [];
  const chromium = ['Microsoft Edge', 'Google Chrome', 'Chromium', 'Opera', 'Brave', 'Vivaldi'].includes(env.brand);
  return [
    { id: 'secure', ok: secure, required: true, label: 'Kết nối bảo mật (HTTPS)' },
    { id: 'frame', ok: !framed, required: true, label: 'Mở trực tiếp trang thi, không nằm trong trang khác' },
    ...(profile.screens ? [{ id: 'screens', ok: env.screenApi, required: true, label: 'Hỗ trợ kiểm tra màn hình phụ (Chrome hoặc Edge trên máy tính)' }] : []),
    ...(profile.fullscreen ? [{ id: 'fullscreen', ok: env.fullscreen, required: true, label: 'Cho phép toàn màn hình' }] : []),
    { id: 'browser', ok: chromium && (env.major == null || env.major >= 120), required: false,
      label: chromium ? 'Trình duyệt ' + env.brand + (env.major ? ' ' + env.major : '') : 'Nên dùng Chrome hoặc Edge bản mới' },
    { id: 'keyboard', ok: env.keyboardLock, required: false, label: 'Giữ phím Esc khi toàn màn hình (Keyboard Lock)' },
    { id: 'tabs', ok: env.broadcastChannel === true, required: false, label: 'Phối hợp giữa các tab khi tải lại (BroadcastChannel)' },
    { id: 'observer', ok: env.mutationObserver === true, required: false, label: 'Theo dõi lớp che đề (MutationObserver)' },
    { id: 'pip', ok: env.documentPip === true, required: false, label: 'Nhận biết cửa sổ nổi do trang mở (Document PiP)' },
    { id: 'automation', ok: !env.automation, required: false, label: env.automation ? 'Trình duyệt báo đang bị điều khiển tự động; giáo viên sẽ thấy thông tin này' : 'Không phát hiện điều khiển tự động' },
    ...(env.managed === true ? [{ id: 'managed', ok: true, required: false, label: 'Thiết bị được nhà trường quản lý' }] : []),
  ];
}
