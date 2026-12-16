# Security policy

## Reporting a problem

Please report security problems with this site or its collector privately through GitHub:
**Security → Report a vulnerability** on this repository. Do not open a public issue, and do
not include credentials or personal data.

This project only lists links to other publishers. To report a problem with a linked story,
contact that publisher.

## Scope

- The static site and its Content-Security-Policy.
- The collector in `scripts/` (outbound requests, parsing, state handling).
- The GitHub Actions workflows.

## Known advisories

- `npm audit` reports moderate advisories in `css-what`, pulled in by Astro's SVG optimiser
  (`svgo`). It runs only at build time on this project's own files and never on feed content
  or in the browser. The only "fix" npm offers is downgrading Astro to an older major, which
  is worse. Re-check when Astro updates `svgo`.

## Hardening already in place

See the Security section of [README.md](README.md#security).
