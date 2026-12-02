/**
 * What the server tells the agent app before sign-in (GET /config/public?app=agent):
 * the KDC+ support number and the sign-in code's length. Loaded once on launch in live
 * builds; until then, and if it can't be loaded, the built-in values apply. The demo
 * keeps the built-in values.
 */
import { create } from 'zustand';
import { API_CONFIG } from '../api/config';
import { liveRequest } from '../api/client';
import { SUPPORT_PHONE } from '../mock-data/seed';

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
  supportPhone: SUPPORT_PHONE,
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

/** The KDC+ support number to dial: the server's, once loaded. */
export const supportPhone = () => useAppConfig.getState().supportPhone;
