/**
 * Where the app gets its data, fixed per build.
 *
 * - Live (`useMock: false`): the KDC+ backend at `baseUrl` (its /api/v1 root).
 * - Demo (`useMock: true`): the in-app mock backend with fictional bookings
 *   (demo login 9876543210 / OTP 1234). Never use it with real patients.
 *
 * Every build, debug and release, talks to the live KDC+ API (api.kdcplus.com). To work against the
 * backend on your own computer instead, start Metro with `npm run start:local` (sets KDC_API_URL to
 * http://localhost:4000/api/v1; on an Android device also run `npm run api:reverse`). `npm run start:live`
 * switches back. The URL is inlined when Metro bundles, which is why both reset Metro's cache.
 */
const PRODUCTION_API = 'https://api.kdcplus.com/api/v1';
/** Set at build time (KDC_API_URL=… ./gradlew assembleRelease) to point any build at another server. */
const BUILD_API = process.env.KDC_API_URL;

export const API_CONFIG = {
  useMock: false,
  baseUrl: BUILD_API || PRODUCTION_API,
  timeoutMs: 20_000,
};
