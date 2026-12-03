import { UpdateAvailableInfo } from './shared';

export const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest';
export const GITHUB_RELEASES_PAGE =
  'https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest';

/** Parses a stable `v?MAJOR.MINOR.PATCH` semver string into numeric parts. */
export function parseSemver(raw: unknown): [number, number, number] | null {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/i);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Returns positive if `candidate` is strictly newer than `current`, 0 if equal, negative if older, or null if invalid. */
export function compareSemver(candidate: string, current: string): number | null {
  const a = parseSemver(candidate);
  const b = parseSemver(current);
  if (!a || !b) return null;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/** Validates that a release URL points exclusively to this repository's HTTPS GitHub Releases pages. */
export function isValidReleaseUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      parsed.origin === 'https://github.com' &&
      parsed.pathname.startsWith('/kamepalliakhilesh-cpu/Hydro-Buddy/releases')
    );
  } catch {
    return false;
  }
}

/** Extracts an update descriptor from a GitHub Releases API JSON object when newer than `currentVersion`. */
export function parseLatestReleasePayload(
  payload: unknown,
  currentVersion: string,
): UpdateAvailableInfo | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  if (record.draft === true || record.prerelease === true) return null;

  const rawTag = record.tag_name;
  const parsedTag = parseSemver(rawTag);
  if (!parsedTag) return null;

  const cmp = compareSemver(rawTag as string, currentVersion);
  if (cmp === null || cmp <= 0) return null;

  const normalizedVersion = `${parsedTag[0]}.${parsedTag[1]}.${parsedTag[2]}`;
  const releaseUrl = isValidReleaseUrl(record.html_url)
    ? record.html_url
    : GITHUB_RELEASES_PAGE;

  return {
    version: normalizedVersion,
    releaseUrl,
  };
}

/**
 * Queries the public GitHub Releases API once for a newer stable tag.
 * Fails silently with `null` when offline or unreachable.
 */
export async function checkLatestGithubRelease(
  currentVersion: string,
  timeoutMs = 4000,
): Promise<UpdateAvailableInfo | null> {
  if (!parseSemver(currentVersion)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  try {
    const res = await fetch(GITHUB_LATEST_RELEASE_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `Hydro-Buddy/${currentVersion}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return parseLatestReleasePayload(data, currentVersion);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
