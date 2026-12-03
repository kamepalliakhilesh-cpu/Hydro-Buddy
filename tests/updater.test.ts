import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareSemver,
  isValidReleaseUrl,
  parseLatestReleasePayload,
  parseSemver,
} from '../electron/updater';

describe('GitHub release update check helpers', () => {
  it('parses stable semver tags and rejects prereleases or malformed strings', () => {
    assert.deepEqual(parseSemver('v1.0.2'), [1, 0, 2]);
    assert.deepEqual(parseSemver('1.10.0'), [1, 10, 0]);
    assert.equal(parseSemver('v1.1.0-beta.1'), null);
    assert.equal(parseSemver('latest'), null);
    assert.equal(parseSemver(null), null);
  });

  it('compares versions numerically across major, minor, and patch fields', () => {
    assert.ok((compareSemver('v1.0.2', '1.0.1') ?? 0) > 0);
    assert.ok((compareSemver('1.10.0', '1.2.9') ?? 0) > 0);
    assert.equal(compareSemver('v1.0.1', '1.0.1'), 0);
    assert.ok((compareSemver('1.0.0', '1.0.1') ?? 0) < 0);
  });

  it('validates release payload and restricts URLs to this repository', () => {
    const valid = parseLatestReleasePayload(
      {
        tag_name: 'v1.2.0',
        html_url: 'https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/tag/v1.2.0',
        draft: false,
        prerelease: false,
      },
      '1.0.1',
    );
    assert.deepEqual(valid, {
      version: '1.2.0',
      releaseUrl: 'https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/tag/v1.2.0',
    });

    const fallbackUrl = parseLatestReleasePayload(
      {
        tag_name: 'v1.2.0',
        html_url: 'https://evil.example.com/payload.exe',
      },
      '1.0.1',
    );
    assert.equal(
      fallbackUrl?.releaseUrl,
      'https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest',
    );

    assert.equal(
      parseLatestReleasePayload({ tag_name: 'v1.0.1' }, '1.0.1'),
      null,
    );
    assert.equal(
      parseLatestReleasePayload({ tag_name: 'v2.0.0', prerelease: true }, '1.0.1'),
      null,
    );
    assert.equal(
      parseLatestReleasePayload({ tag_name: 'v2.0.0', draft: true }, '1.0.1'),
      null,
    );
    assert.equal(isValidReleaseUrl('http://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases'), false);
    assert.equal(isValidReleaseUrl('https://github.com/other/repo/releases'), false);
  });
});
