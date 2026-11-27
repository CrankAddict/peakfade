// Runs synchronously in the head before CSS and the app module. Only the theme
// preference is cached; the authenticated server setting replaces it on load.
(() => {
  const choices = ['system', 'light', 'dark'];
  const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
  const colors = Object.fromEntries(metas.map(meta => [
    meta.media.includes('dark') ? 'dark' : 'light', meta.content,
  ]));
  function apply(choice, persist = true) {
    const theme = choices.includes(choice) ? choice : 'system';
    document.documentElement.dataset.theme = theme;
    for (const meta of metas) {
      const device = meta.media.includes('dark') ? 'dark' : 'light';
      meta.content = colors[theme === 'system' ? device : theme];
    }
    if (persist) {
      try { localStorage.setItem('peakfade.theme', theme); } catch { /* Storage may be unavailable. */ }
    }
  }
  let cached = 'system';
  try { cached = localStorage.getItem('peakfade.theme'); } catch { /* Follow the device. */ }
  apply(cached, false);
  window.PeakfadeTheme = Object.freeze({ apply });
})();
