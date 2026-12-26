// Shared by importScripts in the classic worker and the ES-module adapter.
globalThis.PeakfadeShellCache = (() => {
  // Bump with every shell release. This list contains public, non-personalized
  // files only; API URLs and arbitrary navigation paths are never cache keys.
  const SHELL_VERSION = 'plan-edit-zone-1';
  const CACHE_PREFIX = 'peakfade-shell-';
  const CACHE_NAME = CACHE_PREFIX + SHELL_VERSION;
  const SHELL_PATHS = Object.freeze([
    '/', '/styles.css', '/theme.js', '/app.js', '/manifest.webmanifest',
    '/lib/brand.js', '/lib/catalog.js', '/lib/composition.js', '/lib/chart.js', '/lib/engine.js',
    '/lib/jab-controller.js', '/lib/jab-flow.js', '/lib/logs-controller.js',
    '/lib/view-mode.js', '/lib/settings-ui.js', '/lib/list-disclosure.js', '/lib/logs-ui.js', '/lib/logs.js', '/lib/phases.js', '/lib/planner-ui.js',
    '/lib/planner.js', '/lib/render.js', '/lib/sources.js', '/lib/site-guide.js', '/lib/time.js',
    '/lib/session.js', '/lib/consent.js', '/lib/shell-cache.js', '/lib/shell-cache-classic.js',
    '/lib/entry-time.js', '/lib/setup.js', '/lib/medication-ui.js', '/lib/decimal.js',
    '/lib/reference.js', '/lib/reference-ui.js',
    '/lib/support.js', '/lib/support-ui.js', '/lib/check-ins.js', '/lib/check-ins-ui.js',
    '/lib/due.js', '/lib/due-ui.js', '/lib/recap.js', '/lib/recap-ui.js', '/lib/day-view.js',
    '/lib/coach-notes.js', '/lib/coach-ui.js', '/lib/coach-context.js', '/lib/coach-view.js', '/lib/coach-history.js',
    '/lib/reminders.js', '/lib/reminders-ui.js',
    '/lib/account-email-ui.js', '/account-undo.js',
    '/lib/api-keys-ui.js',
    '/lib/oauth-consent.js', '/lib/login-return.js',
    '/lib/daily-metrics.js', '/lib/metric-ui.js', '/lib/wellness.js', '/lib/wellness-signals.js',
    '/lib/garmin-ui.js', '/lib/intervals-ui.js',
    '/report.css', '/lib/report.js', '/lib/report-ui.js',
    '/amount.css', '/lib/amount-field.js',
    '/lib/i18n/translator.js', '/lib/i18n/labels.js', '/lib/i18n/en/index.js', '/lib/i18n/en/common.js', '/lib/i18n/en/counts.js',
    '/lib/i18n/en/errors.js', '/lib/i18n/en/medicines.js', '/lib/i18n/en/settings.js', '/lib/i18n/en/shell.js', '/lib/i18n/en/values.js',
    '/lib/weight-chart.js', '/lib/i18n/translate.js', '/lib/i18n/en/chart.js', '/lib/i18n/en/logbook.js', '/lib/i18n/en/overview.js',
    '/lib/i18n/en/wellness.js', '/lib/i18n/en/coach.js', '/lib/i18n/en/plan.js', '/lib/i18n/en/report.js', '/lib/i18n/en/sources.js',
    '/lib/language.js',
    '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png',
    '/icons/apple-touch-icon.png',
  ]);
  function shellPath(url, origin) {
    const parsed = new URL(url, origin);
    return parsed.origin === origin && !parsed.search && SHELL_PATHS.includes(parsed.pathname) ? parsed.pathname : null;
  }
  function shellType(path, type = '') {
    type = type.split(';')[0].trim().toLowerCase();
    return path === '/' ? type === 'text/html' : path.endsWith('.js') ? ['text/javascript', 'application/javascript'].includes(type)
      : path.endsWith('.css') ? type === 'text/css' : path.endsWith('.png') ? type === 'image/png'
        : path === '/manifest.webmanifest' && ['application/manifest+json', 'application/json'].includes(type);
  }
  function cacheable(request, response, origin) {
    const path = shellPath(request.url, origin);
    return request.method === 'GET' && !!path && response.status === 200 && response.type === 'basic' &&
      !response.redirected && response.url === new URL(path, origin).href &&
      response.headers.get('X-Peakfade-Shell') === SHELL_VERSION &&
      !response.headers.has('Set-Cookie') && shellType(path, response.headers.get('Content-Type') ?? '');
  }
  return Object.freeze({ SHELL_VERSION, CACHE_PREFIX, CACHE_NAME, SHELL_PATHS, shellPath, shellType, cacheable });
})();
