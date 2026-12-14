/** The agent app's screens (spec section 4, plus medicine deliveries), one native stack. */
export type PaymentMode = 'booking' | 'cash_due';
/** Home and History show lab collections or medicine deliveries (agents with both skills switch). */
export type WorkTab = 'collections' | 'deliveries';

export interface RouteParams {
  splash: undefined;
  login: undefined;
  /** resendIn: seconds until a new code can be asked for (the server's wait). */
  otp: { mobile: string; resendIn?: number; codeLength?: number };
  /** First sign-in with the password KDC+ gave (current: what was just typed; absent after a restart). */
  'set-password': { current?: string; change?: boolean } | undefined;
  home: { tab?: WorkTab } | undefined;
  'test-details': { bookingId: string; justCollectedKey?: string };
  sample: { bookingId: string; patientKey: string };
  'collect-payment': {
    bookingId: string;
    mode?: PaymentMode;
    /** True when reached from Proceed: completes the booking after payment. */
    completeAfter?: boolean;
    /** Screen to return to after an early collection. */
    returnTo?: RouteName;
  };
  profile: undefined;
  history: { tab?: WorkTab } | undefined;
  'booking-details': { bookingId: string };
  'delivery-details': { code: string };
  notifications: undefined;
  /** bookingRef: raised from a booking, so the request says which one. */
  help: { bookingRef?: string } | undefined;
  /** The agent's support requests, and one request's thread. */
  tickets: undefined;
  ticket: { code: string };
  policy: { path: 'privacy-policy' | 'terms' | 'refund-policy'; title: string };
}

export type RouteName = keyof RouteParams;
