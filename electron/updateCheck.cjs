// Pure helpers for "Check for updates" (Settings → About & updates).
// No network access here: electron/main.cjs fetches the GitHub release and passes the
// JSON in, so these functions stay testable from Vitest (src/core/__tests__/updateCheck.test.ts).

const RELEASES_API = 'https://api.github.com/repos/uynNee/neuron-writer/releases/latest';
const RELEASES_PAGE = 'https://github.com/uynNee/neuron-writer/releases';
const SETUP_ASSET = /^Neuron-Writer-Setup-.+-windows-x64\.exe$/i;
const ZIP_ASSET = /^Neuron-Writer-(?!Setup-).+-windows-x64\.zip$/i;
const MAX_NOTES_LENGTH = 4000;

/**
 * Reads "1.2.3", "v1.2.3" or "1.2.3-beta.1" into numbers and pre-release parts.
 * Returns null for anything else.
 */
function parseVersion(raw) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    String(raw ?? '').trim()
  );
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split('.') : []
  };
}

/** Semver order: -1 if a < b, 0 if equal, 1 if a > b. Unparsable versions sort lowest. */
function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return va ? 1 : vb ? -1 : 0;
  for (const key of ['major', 'minor', 'patch']) {
    if (va[key] !== vb[key]) return va[key] > vb[key] ? 1 : -1;
  }
  // A release ranks above its own pre-releases (1.0.0 > 1.0.0-beta).
  if (!va.pre.length || !vb.pre.length) {
    return va.pre.length === vb.pre.length ? 0 : va.pre.length ? -1 : 1;
  }
  for (let i = 0; i < Math.max(va.pre.length, vb.pre.length); i++) {
    const pa = va.pre[i];
    const pb = vb.pre[i];
    if (pa === undefined) return -1;
    if (pb === undefined) return 1;
    const na = /^\d+$/.test(pa);
    const nb = /^\d+$/.test(pb);
    if (na && nb && Number(pa) !== Number(pb)) return Number(pa) > Number(pb) ? 1 : -1;
    if (na !== nb) return na ? -1 : 1;
    if (pa !== pb) return pa > pb ? 1 : -1;
  }
  return 0;
}

/** Only files served by GitHub over HTTPS may be downloaded or opened. */
function isGitHubUrl(raw) {
  try {
    const url = new URL(String(raw));
    return (
      url.protocol === 'https:' &&
      (url.hostname === 'github.com' || url.hostname.endsWith('.githubusercontent.com'))
    );
  } catch {
    return false;
  }
}

function toAsset(asset) {
  if (!asset || !isGitHubUrl(asset.browser_download_url)) return null;
  const digest = typeof asset.digest === 'string' ? /^sha256:([0-9a-f]{64})$/i.exec(asset.digest) : null;
  return {
    name: String(asset.name),
    url: String(asset.browser_download_url),
    size: Number(asset.size) || 0,
    sha256: digest ? digest[1].toLowerCase() : null
  };
}

/** Release notes are Markdown; Settings shows them as plain text without the markup. */
function plainNotes(markdown) {
  const text = String(markdown ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^(\s*)[-*+]\s+(?!\[)/, '$1• ')
        .replace(/^(\s*)[-*+]\s+\[[ xX]\]\s+/, '$1• ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__)(.+?)\1/g, '$2')
        .replace(/`([^`]+)`/g, '$1')
        .trimEnd()
    )
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > MAX_NOTES_LENGTH ? `${text.slice(0, MAX_NOTES_LENGTH).trimEnd()}…` : text;
}

/**
 * Turns the GitHub "latest release" JSON into what Settings shows.
 * - { status: 'available', version, notes, pageUrl, setup, zip } when it is newer
 * - { status: 'latest', version } when the running version is the same or newer
 * - { status: 'error', error: 'invalid' } when the payload is not a usable release
 */
function readLatestRelease(payload, currentVersion) {
  if (!payload || typeof payload !== 'object' || payload.draft || payload.prerelease) {
    return { status: 'error', error: 'invalid' };
  }
  const version = String(payload.tag_name ?? '').replace(/^v/i, '');
  if (!parseVersion(version)) return { status: 'error', error: 'invalid' };
  if (compareVersions(version, currentVersion) <= 0) {
    return { status: 'latest', version: String(currentVersion) };
  }
  const assets = Array.isArray(payload.assets) ? payload.assets : [];
  return {
    status: 'available',
    version,
    notes: plainNotes(payload.body),
    pageUrl: isGitHubUrl(payload.html_url) ? String(payload.html_url) : RELEASES_PAGE,
    setup: toAsset(assets.find((a) => a && SETUP_ASSET.test(String(a.name)))),
    zip: toAsset(assets.find((a) => a && ZIP_ASSET.test(String(a.name))))
  };
}

module.exports = {
  RELEASES_API,
  RELEASES_PAGE,
  parseVersion,
  compareVersions,
  isGitHubUrl,
  plainNotes,
  readLatestRelease
};
