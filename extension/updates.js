// Updates while Thermostat is installed from GitHub rather than the Chrome Web Store.
// Two checks: (1) the files on disk are newer than the running copy (after `git pull` or after
// unzipping a new release over the old folder), in which case the extension reloads itself; and
// (2) GitHub has a newer release, in which case the dashboard and popup say so.
export const REPO = 'yypark120/thermostat';
export const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
export const UPDATE_HELP_URL = `https://github.com/${REPO}#update`;

// 1 if a > b, -1 if a < b, 0 if equal. Accepts "v1.2.3" and missing parts ("1.2" = "1.2.0").
export function compareVersions(a = '', b = '') {
  const parts = (v) => String(v).replace(/^v/i, '').split(/[.+-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// The release GitHub calls latest, reduced to what the UI needs. Null when GitHub can't be read
// (offline, rate limited, or the repository is private).
export async function latestRelease(fetchFn = fetch) {
  const res = await fetchFn(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
  if (!res.ok) return null;
  const r = await res.json();
  const zip = (r.assets || []).find((a) => a.name?.endsWith('.zip'));
  return { version: String(r.tag_name || '').replace(/^v/i, ''), url: r.html_url || RELEASES_URL, zip: zip?.browser_download_url || '', publishedAt: r.published_at || '' };
}
