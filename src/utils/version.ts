/** This build's version: package.json's, which android versionName is also read from. */
export const APP_VERSION: string = require('../../package.json').version;

/** -1, 0 or 1, comparing dotted numeric versions ("1.10.0" > "1.9"); missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Must this build be updated before it can be used? */
export const isOutdated = (appVersion: string, minVersion: string | null | undefined) =>
  Boolean(minVersion) && compareVersions(appVersion, minVersion!) < 0;
