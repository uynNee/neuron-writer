import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  isGitHubUrl,
  parseVersion,
  plainNotes,
  readLatestRelease
} from '../../../electron/updateCheck.cjs';

const SHA = 'a'.repeat(64);

function release(overrides: Record<string, unknown> = {}) {
  return {
    tag_name: 'v1.1.0',
    html_url: 'https://github.com/uynNee/neuron-writer/releases/tag/v1.1.0',
    body: 'Sửa lỗi lưu.\r\nThêm tính năng mới.',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'Neuron-Writer-1.1.0-windows-x64.zip',
        size: 120,
        browser_download_url:
          'https://github.com/uynNee/neuron-writer/releases/download/v1.1.0/Neuron-Writer-1.1.0-windows-x64.zip'
      },
      {
        name: 'Neuron-Writer-Setup-1.1.0-windows-x64.exe',
        size: 140,
        digest: `sha256:${SHA.toUpperCase()}`,
        browser_download_url:
          'https://github.com/uynNee/neuron-writer/releases/download/v1.1.0/Neuron-Writer-Setup-1.1.0-windows-x64.exe'
      }
    ],
    ...overrides
  };
}

describe('version order', () => {
  it('reads plain, v-prefixed and pre-release versions', () => {
    expect(parseVersion('v1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, pre: [] });
    expect(parseVersion('1.0.0-beta.2')?.pre).toEqual(['beta', '2']);
    expect(parseVersion('1.0')).toBeNull();
    expect(parseVersion('latest')).toBeNull();
  });

  it.each([
    ['1.0.1', '1.0.0', 1],
    ['1.10.0', '1.9.9', 1],
    ['2.0.0', '10.0.0', -1],
    ['v1.0.0', '1.0.0', 0],
    ['1.0.0', '1.0.0-rc.1', 1],
    ['1.0.0-beta.2', '1.0.0-beta.10', -1],
    ['1.0.0-alpha', '1.0.0-alpha.1', -1],
    ['1.0.0-1', '1.0.0-alpha', -1]
  ])('%s vs %s → %i', (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected);
    expect(compareVersions(b, a)).toBe(-expected || 0);
  });
});

describe('latest release from GitHub', () => {
  it('offers a newer version with its installer, ZIP and checksum', () => {
    const result = readLatestRelease(release(), '1.0.0');
    expect(result).toMatchObject({
      status: 'available',
      version: '1.1.0',
      notes: 'Sửa lỗi lưu.\nThêm tính năng mới.',
      pageUrl: 'https://github.com/uynNee/neuron-writer/releases/tag/v1.1.0',
      setup: { name: 'Neuron-Writer-Setup-1.1.0-windows-x64.exe', size: 140, sha256: SHA },
      zip: { name: 'Neuron-Writer-1.1.0-windows-x64.zip', sha256: null }
    });
  });

  it('shows release notes as plain text', () => {
    expect(
      plainNotes(
        '## Có gì mới\r\n\r\n\r\n- **Sửa** lỗi lưu ([#12](https://github.com/x))\n* `Ctrl+K` mở tìm nhanh\n- [x] Xong\n<!-- note -->\nĐoạn ![ảnh](a.png)thường'
      )
    ).toBe('Có gì mới\n\n• Sửa lỗi lưu (#12)\n• Ctrl+K mở tìm nhanh\n• Xong\n\nĐoạn thường');
    expect(plainNotes('x'.repeat(5000)).length).toBe(4001);
  });

  it('reports the running version when it is current or newer', () => {
    expect(readLatestRelease(release({ tag_name: 'v1.0.0' }), '1.0.0')).toEqual({
      status: 'latest',
      version: '1.0.0'
    });
    expect(readLatestRelease(release(), '1.2.0').status).toBe('latest');
  });

  it('ignores drafts, pre-releases and unreadable tags', () => {
    expect(readLatestRelease(release({ draft: true }), '1.0.0').status).toBe('error');
    expect(readLatestRelease(release({ prerelease: true }), '1.0.0').status).toBe('error');
    expect(readLatestRelease(release({ tag_name: 'nightly' }), '1.0.0').status).toBe('error');
    expect(readLatestRelease(null, '1.0.0').status).toBe('error');
  });

  it('only accepts files and pages hosted on GitHub', () => {
    const result = readLatestRelease(
      release({
        html_url: 'https://example.com/fake',
        assets: [
          {
            name: 'Neuron-Writer-Setup-1.1.0-windows-x64.exe',
            browser_download_url: 'http://github.com/x.exe'
          }
        ]
      }),
      '1.0.0'
    );
    expect(result).toMatchObject({
      status: 'available',
      pageUrl: 'https://github.com/uynNee/neuron-writer/releases',
      setup: null,
      zip: null
    });
    expect(isGitHubUrl('https://objects.githubusercontent.com/a')).toBe(true);
    expect(isGitHubUrl('https://github.com.evil.example/a')).toBe(false);
    expect(isGitHubUrl('javascript:alert(1)')).toBe(false);
  });
});
