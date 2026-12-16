// Labels and date formatting shared by the Astro pages and the browser script.
export const VERIFICATION_LABEL: Record<string, string> = {
  'official-statement': 'Official statement',
  'publisher-reported': 'Reported by publisher',
  unconfirmed: 'Unconfirmed',
};

export const STATUS_LABEL: Record<string, string> = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
};

const utc = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hourCycle: 'h23' });

export const formatUtc = (iso: string | null | undefined) => (iso ? `${utc.format(new Date(iso))} UTC` : 'Date unavailable');

/** Join base path and a relative path: url('archive/') -> '/repo/archive/'. */
export function joinBase(base: string, path = ''): string {
  return `${base.endsWith('/') ? base : `${base}/`}${path.replace(/^\//, '')}`;
}
