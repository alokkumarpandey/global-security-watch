// Client-side filters, search and "show more" for the home page. Source text is only ever set
// through textContent / attributes, never innerHTML.
import { STATUS_LABEL, VERIFICATION_LABEL, formatUtc, joinBase } from '../lib/format.ts';
import type { NewsItem } from '../lib/schema.ts';
import { localiseTimes } from './site.ts';

const form = document.getElementById('filters') as HTMLFormElement | null;
const list = document.getElementById('news-list') as HTMLOListElement | null;
const count = document.getElementById('result-count');
const more = document.getElementById('load-more') as HTMLButtonElement | null;
const noResults = document.getElementById('no-results');
const archiveLink = document.getElementById('archive-link');
const base = document.body.dataset.base ?? '/';
const FIELDS = ['q', 'category', 'source', 'range'] as const;
const RANGE_MS: Record<string, number> = { '24h': 864e5, '7d': 7 * 864e5, '30d': 30 * 864e5 };

if (form && list && count && more && noResults) {
  const pageSize = Number(form.dataset.pageSize) || 25;
  const categoryLabels = Object.fromEntries([...form.querySelectorAll<HTMLOptionElement>('#f-category option')].map((o) => [o.value, o.text]));
  let all: NewsItem[] | null = null;
  let loading: Promise<NewsItem[]> | null = null;
  let shown = pageSize;
  let matches: NewsItem[] = [];

  form.hidden = false;

  const load = () => (loading ??= fetch(joinBase(base, 'data/news.json'))
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((items: NewsItem[]) => (all = items)));

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  // Links to publishers open in a new tab; say so to screen readers, show a small arrow to everyone else.
  function newTab(link: HTMLAnchorElement, href: string) {
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const mark = el('span', 'ext', '↗');
    mark.setAttribute('aria-hidden', 'true');
    link.append(el('span', 'sr-only', ' (opens in a new tab)'), mark);
    return link;
  }

  function renderCard(item: NewsItem): HTMLLIElement {
    const li = el('li', 'card');
    const art = el('article');
    art.append(el('h2', 'card-title', item.title));
    if (item.summary) art.append(el('p', 'card-summary', item.summary));
    const meta = el('p', 'card-meta');
    meta.append(el('span', 'card-source', item.sourceName));
    const time = el('time', undefined, formatUtc(item.publishedAt));
    if (item.publishedAt) time.dateTime = item.publishedAt;
    time.dataset.local = '';
    meta.append(time);
    const chip = el('a', 'chip', categoryLabels[item.category] ?? item.category);
    chip.href = joinBase(base, `category/${item.category}/`);
    meta.append(chip, el('span', `badge badge-${item.verification}`, VERIFICATION_LABEL[item.verification]));
    const status = item.incidentStatus && STATUS_LABEL[item.incidentStatus];
    if (status) meta.append(el('span', `badge status-${item.incidentStatus}`, status));
    art.append(meta);
    const links = el('p', 'card-link');
    const a = el('a', undefined, 'Read original article');
    a.append(el('span', 'sr-only', ` “${item.title}”`), document.createTextNode(` at ${item.sourceName}`));
    links.append(newTab(a, item.originalUrl));
    for (const r of item.relatedSources ?? []) {
      links.append(newTab(el('a', undefined, `Also at ${r.sourceName}`), r.originalUrl));
    }
    art.append(links);
    li.append(art);
    return li;
  }

  const values = () => Object.fromEntries(FIELDS.map((f) => [f, String(new FormData(form).get(f) ?? '').trim()])) as Record<(typeof FIELDS)[number], string>;
  const active = () => Object.values(values()).some(Boolean);

  function filter(items: NewsItem[]): NewsItem[] {
    const v = values();
    const tokens = v.q.toLowerCase().split(/\s+/).filter(Boolean);
    const since = RANGE_MS[v.range] ? Date.now() - (RANGE_MS[v.range] as number) : null;
    return items.filter((i) => {
      if (v.category && i.category !== v.category) return false;
      if (v.source && i.sourceName !== v.source) return false;
      if (since !== null && Date.parse(i.publishedAt ?? i.firstSeenAt) < since) return false;
      if (tokens.length) {
        const hay = `${i.title} ${i.summary ?? ''} ${i.sourceName} ${categoryLabels[i.category] ?? ''} ${i.tags.join(' ')}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      }
      return true;
    });
  }

  function render() {
    list!.replaceChildren(...matches.slice(0, shown).map(renderCard));
    localiseTimes(list!);
    const n = Math.min(shown, matches.length);
    count!.textContent = matches.length ? `Showing ${n} of ${matches.length} ${active() ? 'matching ' : ''}stories` : 'No matching stories';
    noResults!.hidden = matches.length > 0;
    more!.hidden = shown >= matches.length;
    if (archiveLink) archiveLink.hidden = active();
  }

  function syncUrl() {
    const params = new URLSearchParams();
    for (const [k, val] of Object.entries(values())) if (val) params.set(k, val);
    const qs = params.toString();
    history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
  }

  async function apply() {
    syncUrl();
    try {
      matches = filter(await load());
    } catch {
      count!.textContent = 'Search is unavailable right now. Showing the latest stories.';
      return;
    }
    shown = pageSize;
    render();
  }

  // Restore state from the URL (also how the header search box arrives here).
  const params = new URLSearchParams(location.search);
  for (const f of FIELDS) {
    const field = form.elements.namedItem(f) as HTMLInputElement | HTMLSelectElement | null;
    const val = params.get(f);
    if (field && val) {
      field.value = val.slice(0, 100);
      if (field instanceof HTMLSelectElement && field.value !== val) field.value = '';
    }
  }
  const headerQ = document.getElementById('header-q') as HTMLInputElement | null;
  if (headerQ && params.get('q')) headerQ.value = params.get('q')!.slice(0, 100);
  if (active()) void apply();
  else more.hidden = Number(list.dataset.total) <= pageSize;

  let timer: number | undefined;
  form.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void apply(), 200);
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void apply();
  });
  form.addEventListener('reset', () => setTimeout(() => void apply(), 0));
  document.getElementById('no-results-clear')?.addEventListener('click', () => form.reset());
  more.addEventListener('click', async () => {
    if (!all) matches = filter(await load());
    const firstNew = shown;
    shown += pageSize;
    render();
    list.querySelectorAll<HTMLElement>('.card')[firstNew]?.querySelector<HTMLElement>('.card-link a')?.focus();
  });
}
