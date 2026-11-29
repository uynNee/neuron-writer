export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
  sha256: string | null;
}

export type LatestRelease =
  | {
      status: 'available';
      version: string;
      notes: string;
      pageUrl: string;
      setup: ReleaseAsset | null;
      zip: ReleaseAsset | null;
    }
  | { status: 'latest'; version: string }
  | { status: 'error'; error: 'invalid' };

export const RELEASES_API: string;
export const RELEASES_PAGE: string;
export function parseVersion(
  raw: unknown
): { major: number; minor: number; patch: number; pre: string[] } | null;
export function compareVersions(a: string, b: string): -1 | 0 | 1;
export function isGitHubUrl(raw: unknown): boolean;
export function plainNotes(markdown: unknown): string;
export function readLatestRelease(payload: unknown, currentVersion: string): LatestRelease;
