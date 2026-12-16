// Theme toggle, local times and the stale-data banner. The page works without any of this.

const root = document.documentElement;
const toggle = document.getElementById('theme-toggle');
const prefersDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;
const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : prefersDark());

if (toggle) {
  const sync = () => toggle.setAttribute('aria-pressed', String(isDark()));
  toggle.hidden = false;
  sync();
  toggle.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch { /* ignore */ }
    sync();
  });
}

// The HTML carries UTC (the server cannot know the reader's zone). In the browser we show the
// reader's local time first and keep UTC beside it in smaller text. Both use the reader's locale.
const local = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
const utc = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const utcOffset = new Date().getTimezoneOffset() === 0;

export function localiseTimes(scope: ParentNode = document) {
  if (utcOffset) return; // reader is on UTC: the server text is already their local time
  for (const el of scope.querySelectorAll<HTMLTimeElement>('time[data-local]')) {
    if (!el.dateTime || el.dataset.done) continue;
    el.dataset.done = '1';
    const d = new Date(el.dateTime);
    el.textContent = local.format(d);
    const hint = document.createElement('span');
    hint.className = 'utc-time';
    hint.textContent = ` (${utc.format(d)} UTC)`;
    el.after(hint);
  }
}
localiseTimes();

const fresh = document.getElementById('freshness');
const banner = document.getElementById('stale-banner');
const staleAfter = Number(document.body.dataset.staleAfter) * 60_000;
const last = Date.parse(fresh?.dataset.last ?? '');
if (banner && (Number.isNaN(last) || Date.now() - last > staleAfter)) banner.hidden = false;
