/**
 * Where the app gets its data, fixed per build.
 *
 * - Live (`useMock: false`): the KDC+ backend at `baseUrl` (its /api/v1 root).
 * - Demo (`useMock: true`): the in-app mock backend with fictional bookings
 *   (demo login 9876543210 / OTP 1234). Never use it with real patients.
 *
 * Every build, debug and release, talks to the live KDC+ API (api.kdcplus.com). A build-time
 * KDC_API_URL may point a build at another secure KDC+ server (https, e.g. staging); plain http
 * and local addresses (localhost, 127.0.0.1, 10.0.2.2) are ignored, so no build can use a local API.
 */
const PRODUCTION_API = 'https://api.kdcplus.com/api/v1';
/** Set at build time (KDC_API_URL=… ./gradlew assembleRelease) to point any build at another server. */
const BUILD_API = process.env.KDC_API_URL;

/** Only a secure (https) server that isn't this computer or an emulator host. */
export const secureRemote = (url?: string): url is string =>
  Boolean(url) && /^https:\/\//i.test(url!) && !/^https:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?(\/|$)/i.test(url!);

export const API_CONFIG = {
  useMock: false,
  baseUrl: secureRemote(BUILD_API) ? BUILD_API! : PRODUCTION_API,
  timeoutMs: 20_000,
};
