/**
 * What the server tells the agent app before sign-in (GET /config/public?app=agent):
 * the KDC+ support number and the sign-in code's length. Loaded once on launch in live
 * builds. Live builds have no built-in support number: until the server's is loaded there
 * is none to dial (dialSupport() retries the load). The demo keeps its sample number.
 */
import { Linking } from 'react-native';
import { create } from 'zustand';
import { API_CONFIG } from '../api/config';
import { liveRequest } from '../api/client';
import { SUPPORT_PHONE } from '../mock-data/seed';
import { dialable } from '../utils/dialable';
import { showToast } from './toast';

export const DEFAULT_OTP_LENGTH = 4;

interface PublicConfig {
  app?: { supportPhone?: string | null };
  auth?: { otpLength?: number | null };
}

interface AppConfigState {
  supportPhone: string;
  otpLength: number;
  loaded: boolean;
  load: () => Promise<void>;
}

let loading: Promise<void> | null = null;

export const useAppConfig = create<AppConfigState>((set) => ({
  supportPhone: API_CONFIG.useMock ? SUPPORT_PHONE : '',
  otpLength: DEFAULT_OTP_LENGTH,
  loaded: false,
  load: () => {
    if (API_CONFIG.useMock) return Promise.resolve();
    loading ??= (async () => {
      const r = await liveRequest<PublicConfig>('GET', 'config/public?app=agent', undefined, { auth: false });
      if (r.code !== 0 || !r.data) {
        loading = null; // try again on the next launch step that asks
        return;
      }
      const phone = r.data.app?.supportPhone?.trim();
      const length = r.data.auth?.otpLength;
      set({
        ...(phone ? { supportPhone: phone } : {}),
        ...(Number.isInteger(length) && length! >= 4 && length! <= 8 ? { otpLength: length! } : {}),
        loaded: true,
      });
    })();
    return loading;
  },
}));

/** The KDC+ support number to dial: the server's, once loaded ('' until then in live builds). */
export const supportPhone = () => useAppConfig.getState().supportPhone;

/** Calls KDC+ support. Live: loads the server's number first if it isn't in yet; no number, no call. */
export async function dialSupport(): Promise<void> {
  if (!supportPhone()) await useAppConfig.getState().load().catch(() => undefined);
  const phone = dialable(supportPhone());
  if (!phone) {
    showToast('Couldn’t get the KDC+ support number. Check your connection and try again.', 'critical');
    return;
  }
  await Linking.openURL(`tel:${phone}`).catch(() => showToast('Couldn’t open the dialer', 'critical'));
}
