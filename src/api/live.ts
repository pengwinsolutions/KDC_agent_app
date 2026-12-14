/**
 * The agent app on the KDC+ backend: the same functions as the spec's endpoints
 * (endpoints.ts), answered in the app's envelope and shapes, so screens don't change.
 *
 * Differences from the spec's backend, by design:
 * - The agent never receives the patient's collection code (`agent_otp` is empty):
 *   the patient reads it out and the agent types it in.
 * - UPI is a single-use QR per booking; the payment counts once the bank confirms it.
 * - There's no server-bridged calling: the app dials the collection contact, and
 *   the attempt is logged.
 */
import { Platform } from 'react-native';
import type { AgentNotification, AgentProfile, AgentService, Booking, BookingStatus, Delivery, DeliveryStatus, Envelope, FailureReason, LabSample, OtherPatient, Sample, SupportTicket, TicketDetail, AgentCash, AgentCashEntry } from '../domain/types';
import { useSession } from '../store/session';
import { adoptSession, liveRequest } from './client';

// Read at build time by Metro.
const APP_VERSION: string = require('../../package.json').version;

/* ---------------------------------------------------------------- Shapes */

interface ApiPerson {
  id: number;
  name: string;
  gender: string | null;
  age: number | null;
  addedByAgent: boolean;
  tests: string[];
  requiredTubes: string[];
  samples: { tube: string; barcode: string }[];
}

export interface ApiBooking {
  code: string;
  status: string;
  appStatus: BookingStatus | null;
  slot: { date: string; window: string; startsAt: string };
  lab: { code: string; name: string } | null;
  address: { line: string; area: string; city: string | null; pincode: string; lat: number | null; lng: number | null } | null;
  contactPhone: string | null;
  people: ApiPerson[];
  paymentType: 'cash' | 'online';
  paymentStatus: string;
  amount: number;
  perPatientPrice: number;
  cashDue: number;
  cashDueCollected: boolean;
  /** What is still owed of the cash due (cashDue is the running total of everything added at the door). */
  cashDueOutstanding?: number;
  codeLocked: boolean;
}

const PREFIX = 'KDC-DX-';

/** The app addresses bookings by a number too; it's the code's suffix read as base 36 (reversible, no table). */
export const idOf = (code: string) => parseInt(code.slice(PREFIX.length), 36);
export const codeOf = (id: number | string) => (typeof id === 'string' && id.startsWith(PREFIX) ? id : `${PREFIX}${Number(id).toString(36).toUpperCase().padStart(8, '0')}`);

/** Tube types (backend) ↔ the colours the app shows. */
const TUBES: Record<string, { color: string; name: string }> = {
  EDTA: { color: 'lavender', name: 'EDTA (CBC, HbA1c)' },
  SST: { color: 'yellow', name: 'Serum separator' },
  FLU: { color: 'grey', name: 'Fluoride (glucose)' },
  CIT: { color: 'blue', name: 'Sodium citrate' },
  URN: { color: 'urine', name: 'Urine' },
};
export function tubeOf(color: string): string | null {
  const c = color.trim().toLowerCase();
  const hit = Object.entries(TUBES).find(([code, t]) => t.color === c || code.toLowerCase() === c);
  return hit ? hit[0] : null;
}

const title = (g: string | null) => (g ? g.charAt(0).toUpperCase() + g.slice(1) : '');
/** The backend keeps an age; the app shows one from a date of birth: today, that many years ago. */
function dobFromAge(age: number | null): string {
  if (age === null) return '';
  const d = new Date();
  return `${d.getFullYear() - age}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function ageFromDob(dob: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dob);
  if (!m) return 0;
  const now = new Date();
  let age = now.getFullYear() - Number(m[1]);
  if (now.getMonth() + 1 < Number(m[2]) || (now.getMonth() + 1 === Number(m[2]) && now.getDate() < Number(m[3]))) age--;
  return Math.max(0, Math.min(120, age));
}
const samplesOf = (p: ApiPerson): Sample[] => p.samples.map((s) => ({ sample_id: s.barcode, color: TUBES[s.tube]?.color ?? s.tube.toLowerCase() }));

/** Paid in full, or paid and then partly refunded (a person was dropped): nothing is left to collect. */
/** Nothing left to collect: paid, partly refunded, or waived (a ₹0 booking). */
export const isPaid = (b: Pick<ApiBooking, 'paymentStatus'>) => b.paymentStatus === 'paid' || b.paymentStatus === 'partially_refunded' || b.paymentStatus === 'waived';

/** The cash due still to collect (older servers send no `cashDueOutstanding`: then all of it, unless collected). */
export const dueOf = (b: Pick<ApiBooking, 'cashDue' | 'cashDueCollected' | 'cashDueOutstanding'>) =>
  typeof b.cashDueOutstanding === 'number' ? b.cashDueOutstanding : b.cashDueCollected ? 0 : b.cashDue;

export function toBooking(b: ApiBooking): Booking {
  const [first, ...rest] = b.people;
  const tests = [...new Set(b.people.flatMap((p) => p.tests))];
  const tubes = [...new Set(b.people.flatMap((p) => p.requiredTubes))];
  const urine = tubes.includes('URN');
  // Slot ids follow the booking-wide order, so a tube keeps its id in every person's list.
  const labSample = (t: string): LabSample => ({ id: tubes.indexOf(t) + 1, sample_color: TUBES[t]?.color ?? t.toLowerCase(), sample_code: t, sample_name: TUBES[t]?.name ?? t, lab_name: b.lab?.name ?? '', lab_code: b.lab?.code ?? '' });
  const labSamples: LabSample[] = tubes.filter((t) => t !== 'URN').map(labSample);
  /** What this person's own tests need (people can have different tests): their tubes, and urine. */
  const needs = (p: ApiPerson) => ({ lab_samples: p.requiredTubes.filter((t) => t !== 'URN').map(labSample), urine_sample_flag: (p.requiredTubes.includes('URN') ? 1 : 0) as 0 | 1 });
  const others: OtherPatient[] = rest.map((p) => ({ id: p.id, full_name: p.name, dob: dobFromAge(p.age), gender: title(p.gender), samples: samplesOf(p), added_by_agent: p.addedByAgent ? 1 : 0, ...needs(p) }));
  return {
    id: idOf(b.code),
    booking_id: b.code,
    booking_status: b.appStatus ?? (b.status === 'cancelled' ? 'REJECTED' : 'COMPLETED'),
    booking_date: b.slot.date,
    booking_time: b.slot.window.slice(0, 5),
    slot: b.slot.window,
    plan_name: tests.length > 1 ? `${tests[0]} + ${tests.length - 1} more` : (tests[0] ?? 'Lab tests'),
    plan: {
      id: 0,
      plan_name: tests.join(', '),
      plan_tests: tests.map((name, i) => ({ id: i + 1, name, tests_names: [name], ...(urine && i === 0 ? { urine_sample_flag: 1 as const } : {}) })),
    },
    self_flag: first ? 1 : 0,
    user: {
      name: first?.name ?? '',
      mobile: b.contactPhone ?? '',
      dob: dobFromAge(first?.age ?? null),
      gender: title(first?.gender ?? null),
      latitude: b.address?.lat ?? undefined,
      longitude: b.address?.lng ?? undefined,
      samples: first ? samplesOf(first) : [],
      ...(first ? needs(first) : {}),
    },
    others,
    dno: b.address?.line ?? '',
    street: b.address?.area ?? '',
    city: b.address?.city ?? '',
    pincode: b.address?.pincode ?? '',
    latitude: b.address?.lat ?? undefined,
    longitude: b.address?.lng ?? undefined,
    payment_type: b.paymentType === 'cash' ? 'CASH' : 'ONLINE',
    payment_status: isPaid(b) ? 1 : 0,
    amount: b.amount,
    // What is left to collect, not the running total: after a second add only the new person's share is owed.
    cash_due: dueOf(b),
    cash_due_collected: b.cashDueCollected ? 1 : 0,
    // Never sent to the agent: the patient reads it out at the door.
    agent_otp: '',
    code_locked: Boolean(b.codeLocked),
    lab_samples: labSamples,
    per_patient_price: b.perPatientPrice,
  };
}

const mapped = <A, B>(r: Envelope<A>, fn: (a: A) => B): Envelope<B> => (r.code === 0 && r.data !== undefined ? { ...r, data: fn(r.data) } : (r as unknown as Envelope<B>));
const getBooking = (code: string) => liveRequest<ApiBooking>('GET', `agent/bookings/${encodeURIComponent(code)}`);

/* ------------------------------------------------------------------- Auth */

export const NOT_REGISTERED = 'This number isn’t registered as a KDC+ field agent. Contact KDC+ operations to be registered.';

export const Auth = {
  /** Only numbers operations registered get a code; the reply says when a new one can be asked for. */
  async sendOtp(mobile: string): Promise<Envelope<{ codeLength?: number; expiresInSeconds?: number; resendAfterSeconds?: number }>> {
    const r = await liveRequest<{ codeLength: number; expiresInSeconds: number; resendAfterSeconds: number }>('POST', 'auth/otp/request', { accountType: 'agent', mobile }, { auth: false });
    // 404: no agent account for this number (the server's words are written for admins).
    if (r.status === 404) return { ...r, message: NOT_REGISTERED };
    return r;
  },
  async verifyOtp(mobile: string, otp: string): Promise<Envelope<{ token: string }>> {
    const r = await liveRequest<{ accessToken: string; refreshToken: string }>('POST', 'auth/otp/verify', { accountType: 'agent', mobile, code: otp }, { auth: false });
    if (r.code !== 0 || !r.data) return r as unknown as Envelope<{ token: string }>;
    await adoptSession(r.data);
    return { code: 0, message: r.message, data: { token: r.data.accessToken } };
  },
  /** Agent ID (or mobile) and the password KDC+ operations gave; mustChangePassword: still the temporary one. */
  async login(username: string, password: string): Promise<Envelope<{ token: string; mustChangePassword: boolean }>> {
    const r = await liveRequest<{ accessToken: string; refreshToken: string; passwordChangeRequired?: boolean }>('POST', 'auth/agent/login', { username: username.trim(), password }, { auth: false });
    if (r.code !== 0 || !r.data) return r as unknown as Envelope<{ token: string; mustChangePassword: boolean }>;
    await adoptSession(r.data);
    return { code: 0, message: r.message, data: { token: r.data.accessToken, mustChangePassword: Boolean(r.data.passwordChangeRequired) } };
  },
  /** Other devices are signed out; this one stays signed in. */
  changePassword: (currentPassword: string, newPassword: string): Promise<Envelope> => liveRequest('POST', 'auth/password/change', { currentPassword, newPassword }),
};

/* ---------------------------------------------------------------- Profile */

const SERVICES: AgentService[] = ['sample_collection', 'medicine_delivery'];
/** The agent's skills; an older server (no `services`) means home sample collection only, the backend's default. */
export function servicesOf(raw: string[] | null | undefined): AgentService[] {
  const known = (raw ?? []).filter((x): x is AgentService => SERVICES.includes(x as AgentService));
  return raw ? known : ['sample_collection'];
}

export const Profile = {
  get: async (): Promise<Envelope<AgentProfile>> =>
    mapped(await liveRequest<{ code: string; name: string; city: string | null; mobile: string | null; email: string | null; services?: string[] | null }>('GET', 'agent/me'), (a) => ({
      name: a.name,
      email: a.email ?? '',
      mobile: a.mobile ?? '',
      agent_code: a.code,
      city: a.city ?? '',
      services: servicesOf(a.services),
    })),
  /**
   * This phone, with its push token (null: notifications off or no Firebase), under its install id.
   * Also links the current sign-in to the phone: the server pushes only to phones with a live one.
   * The server caps osVersion and appVersion at 32 characters.
   */
  registerDevice: (fcmToken: string | null) =>
    liveRequest('PUT', `me/devices/${useSession.getState().ensureInstallId()}`, {
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      osVersion: String(Platform.Version).slice(0, 32),
      appVersion: APP_VERSION.slice(0, 32),
      fcmToken: fcmToken || null,
    }),
  /** The cash the agent holds for KDC+, the same figure operations see. */
  cash: (): Promise<Envelope<AgentCash>> => liveRequest<AgentCash>('GET', 'agent/cash'),
  /** The agent's own cash ledger, newest first, 20 a page. */
  cashEntries: async (n = 1): Promise<Envelope<{ data: AgentCashEntry[]; current_page: number; last_page: number }>> =>
    mapped(await liveRequest<{ rows: AgentCashEntry[]; total: number; page: number; pageSize: number }>('GET', `agent/cash/entries?page=${n}&limit=20`), (p) => ({
      data: p.rows,
      current_page: p.page,
      last_page: Math.max(1, Math.ceil(p.total / p.pageSize)),
    })),
  /** Sign-out: this phone leaves the account (needs the session, so before it ends). */
  unregisterDevice: () => liveRequest('DELETE', `me/devices/${useSession.getState().ensureInstallId()}`),
  /** Agents' accounts belong to operations: the request goes to support, who close it. */
  deleteAccount: () =>
    liveRequest('POST', 'me/support-tickets', {
      subject: 'Please delete my field-agent account',
      category: 'Account & Privacy',
      description: 'I’m asking for my KDC+ field-agent account and its personal data to be deleted. Requested from the KDC+ Agent app.',
    }),
};

/* --------------------------------------------------------------- Bookings */

const STATUS_TO_SERVER: Partial<Record<BookingStatus, string>> = { ONMYWAY: 'agent_on_the_way', ONGOING: 'collecting', COMPLETED: 'sample_collected' };

/**
 * Still the agent's work, as the server's `scope=active` list counts it: the visit is under way, or a collected
 * cash booking is still unpaid. A cancelled booking stays readable by its agent (GET agent/bookings/:code), so a
 * single booking is checked too.
 */
export const isActiveJob = (b: Pick<ApiBooking, 'status' | 'appStatus' | 'paymentType' | 'paymentStatus'>) =>
  b.appStatus === 'ACCEPTED' || b.appStatus === 'ONMYWAY' || b.appStatus === 'ONGOING' || (b.status === 'sample_collected' && b.paymentType === 'cash' && !isPaid(b));

export const Bookings = {
  async active(bookingId?: string): Promise<Envelope<Booking[]>> {
    if (bookingId) {
      const r = await getBooking(codeOf(bookingId));
      // Cancelled, or closed and paid: no longer active (the collection screen shows it's gone).
      if (r.code === 0 && r.data) return { code: 0, data: isActiveJob(r.data) ? [toBooking(r.data)] : [] };
      // Gone or no longer yours (404/403): an empty list. A network or server error stays an error, so a
      // flaky link never makes a job in progress look closed.
      return r.status === 404 || r.status === 403 ? { code: 0, data: [] } : (r as unknown as Envelope<Booking[]>);
    }
    return mapped(await liveRequest<ApiBooking[]>('GET', 'agent/bookings?scope=active'), (rows) => rows.map(toBooking));
  },
  /** Newest first, a page (from 1) of up to HISTORY_PAGE; a full page means there may be more. */
  past: async (page = 1): Promise<Envelope<Booking[]>> => mapped(await liveRequest<ApiBooking[]>('GET', `agent/bookings?scope=past${page > 1 ? `&page=${page}` : ''}`), (rows) => rows.map(toBooking)),
  details: async (bookingId: string): Promise<Envelope<Booking>> => mapped(await getBooking(codeOf(bookingId)), toBooking),

  /**
   * The spec's single status call. Starting collection needs the code the patient
   * reads out; re-sending a status the booking already has is a no-op, as the app expects.
   */
  async setStatus(id: number, status: BookingStatus, otp?: string, reason?: string): Promise<Envelope<Booking>> {
    const code = codeOf(id);
    if (status === 'REJECTED') {
      // The reason goes to operations with the booking (they reassign it).
      const r = await liveRequest('POST', `agent/bookings/${code}/reject`, reason?.trim() ? { reason: reason.trim().slice(0, 255) } : {});
      return r.code === 0 ? { code: 0, message: r.message } : (r as Envelope<Booking>);
    }
    if (status === 'ONGOING' || status === 'COMPLETED' || status === 'PAID') {
      const current = await getBooking(code);
      if (current.code !== 0 || !current.data) return mapped(current, toBooking);
      // Already at or past this step (a retry after a later step failed): nothing to redo, no code to ask for.
      const at = current.data.appStatus;
      if (status === 'ONGOING' && (at === 'ONGOING' || at === 'COMPLETED')) return { code: 0, data: toBooking(current.data) };
      if (status === 'COMPLETED') {
        if (at === 'COMPLETED') return { code: 0, data: toBooking(current.data) };
        return mapped(await liveRequest<ApiBooking>('POST', `agent/bookings/${code}/status`, { status: 'sample_collected' }), toBooking);
      }
      if (status === 'PAID') {
        if (isPaid(current.data)) return { code: 0, data: toBooking(current.data) };
        return mapped(await liveRequest<ApiBooking>('POST', `agent/bookings/${code}/payment`, { method: 'cash' }), toBooking);
      }
      if (current.data.codeLocked) return { code: 1, message: 'Too many wrong codes. Ask operations to reset the booking code.' };
      if (!otp) return { code: 1, message: 'Enter the booking code the patient gives you.' };
    }
    const target = STATUS_TO_SERVER[status];
    if (!target) return { code: 1, message: `Booking can’t move to ${status}.` };
    return mapped(await liveRequest<ApiBooking>('POST', `agent/bookings/${code}/status`, { status: target, ...(otp ? { otp } : {}) }), toBooking);
  },
  /** After setting off (ONMYWAY/ONGOING): the visit can't be completed; operations reassign the booking. */
  unable: async (id: number, reason: string): Promise<Envelope> => {
    const r = await liveRequest('POST', `agent/bookings/${codeOf(id)}/unable`, { reason: reason.trim().slice(0, 300) });
    return r.code === 0 ? { code: 0, message: r.message } : r;
  },
  addPatients: async (id: number, patients: { full_name: string; gender: string; dob: string; patient_mobile: string }[]): Promise<Envelope<Booking>> =>
    mapped(
      await liveRequest<ApiBooking>('POST', `agent/bookings/${codeOf(id)}/patients`, {
        patients: patients.map((p) => ({ fullName: p.full_name, gender: p.gender.toLowerCase(), age: ageFromDob(p.dob), ...(p.patient_mobile ? { mobile: p.patient_mobile.replace(/\D/g, '').slice(-10) } : {}) })),
      }),
      toBooking,
    ),
  /** Samples for one person: the booked primary patient, or an added one (`otherId`). */
  async uploadSamples(bookingId: string, samples: { color: string; sample_id: string }[], otherId?: number): Promise<Envelope<Booking>> {
    const code = codeOf(bookingId);
    let patientId = otherId;
    if (!patientId) {
      const current = await getBooking(code);
      if (current.code !== 0 || !current.data) return mapped(current, toBooking);
      patientId = current.data.people[0]?.id;
    }
    const tubes = samples.filter((s) => String(s.sample_id ?? '').trim()).map((s) => ({ tube: tubeOf(s.color), barcode: s.sample_id.trim() }));
    if (tubes.some((t) => !t.tube)) return { code: 1, message: 'Unknown tube colour. Scan the tubes this test needs.' };
    return mapped(await liveRequest<ApiBooking>('POST', `agent/bookings/${code}/samples`, { patientId, samples: tubes }), toBooking);
  },
  /** Cash for people added at the door. Already settled (e.g. by the UPI QR) is fine. */
  async collectCashDue(bookingId: string): Promise<Envelope<Booking>> {
    const code = codeOf(bookingId);
    const current = await getBooking(code);
    if (current.code !== 0 || !current.data) return mapped(current, toBooking);
    if (dueOf(current.data) <= 0) return { code: 0, data: toBooking(current.data) };
    return mapped(await liveRequest<ApiBooking>('POST', `agent/bookings/${code}/cash-due`, { method: 'cash' }), toBooking);
  },
  /** A single-use UPI QR for this booking's amount (or its cash due), from the payment provider. */
  paymentQr: async (bookingId?: string, forCashDue = false): Promise<Envelope<{ qr_image: string | null; amount: number; payee_name: string; status: string }>> => {
    if (!bookingId) return { code: 1, message: 'Open the booking to collect a payment.' };
    const code = codeOf(bookingId);
    const r = await liveRequest<{ imageUrl: string | null; amount: number; status: string }>('POST', `agent/bookings/${code}/payment-qr`, { cashDue: forCashDue });
    if (r.code !== 0 && r.code !== 401) {
      // The server refuses a QR once the money is in (409): e.g. the bank confirmed it after the sheet was closed. That's "paid", not an error.
      const current = await getBooking(code);
      const b = current.code === 0 ? current.data : undefined;
      const settled = b && (forCashDue ? dueOf(b) <= 0 : isPaid(b));
      if (settled) return { code: 0, data: { qr_image: null, amount: forCashDue ? b.cashDue : b.amount, payee_name: 'KDC+ Healthcare', status: 'paid' } };
    }
    return mapped(r, (q) => ({ qr_image: q.imageUrl, amount: q.amount, payee_name: 'KDC+ Healthcare', status: q.status }));
  },
  /** Whether the bank has confirmed the latest QR of this kind (the booking amount, or the cash due): created (waiting), paid, or cancelled (expired). */
  qrStatus: async (bookingId: string, forCashDue = false): Promise<Envelope<{ status: string }>> =>
    mapped(await liveRequest<{ status: string }>('GET', `agent/bookings/${codeOf(bookingId)}/payment-qr?cashDue=${forCashDue}`), (q) => ({ status: q.status })),
  /** No bridged calling: hands back the collection contact's number for the phone's dialer. */
  async callPatient(id: number): Promise<Envelope<{ phone: string }>> {
    const current = await getBooking(codeOf(id));
    if (current.code !== 0 || !current.data) return current as unknown as Envelope<{ phone: string }>;
    if (!current.data.contactPhone) return { code: 1, message: 'No contact number on this booking.' };
    return { code: 0, data: { phone: current.data.contactPhone } };
  },
  callLog: (id: number, event_type: 'INITIATED' | 'SUCCESS' | 'FAILED', message?: string) =>
    liveRequest('POST', `agent/bookings/${codeOf(id)}/call-logs`, { event: event_type.toLowerCase(), ...(message ? { message: message.slice(0, 255) } : {}) }),
};

/* ------------------------------------------------------------- Deliveries */

/** GET /agent/deliveries(/:code): the backend's delivery view (docs/delivery-fleet-api.md). */
export interface ApiDelivery {
  code: string;
  status: string;
  appStatus: string;
  canAct: boolean;
  nextStep: 'pick_up' | 'deliver' | 'return_to_pharmacy' | null;
  pickup: {
    pharmacy: { code: string; name: string };
    address: { line: string | null; locality: string | null; city: string | null; pincode: string | null };
    phone: string | null;
    geo: { lat: number; lng: number } | null;
    pickedUpAt: string | null;
  } | null;
  drop: {
    name: string | null;
    address: { label: string | null; line: string | null; area: string | null; city: string | null; pincode: string | null } | null;
    geo: { lat: number; lng: number } | null;
    phone: string | null;
  };
  items: { lines: number; units: number };
  payment: { method: string; collectAmount: number | string; collectPaise: number; collectedPaise: number | null };
  window: { slot: string | null; startsAt: string | null };
  attempts: { count: number; max: number; current: number | null };
  codeLocked: boolean;
  codeTriesLeft: number | null;
  dispatchedAt: string | null;
  deliveredAt: string | null;
  deliveredTo: string | null;
  lastFailure: { reason: string | null; label: string | null; note: string | null; at: string | null } | null;
}

const DELIVERY_STATUSES: DeliveryStatus[] = ['ASSIGNED', 'PICKED_UP', 'FAILED', 'DELIVERED', 'RETURNED', 'CANCELLED', 'REASSIGNED'];
const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export function toDelivery(d: ApiDelivery): Delivery {
  const status = (DELIVERY_STATUSES.includes(d.appStatus as DeliveryStatus) ? d.appStatus : d.canAct ? 'ASSIGNED' : 'DELIVERED') as DeliveryStatus;
  const a = d.drop?.address;
  return {
    code: d.code,
    status,
    orderStatus: d.status,
    canAct: Boolean(d.canAct),
    nextStep: d.nextStep ?? null,
    pickup: d.pickup
      ? {
          pharmacyCode: d.pickup.pharmacy.code,
          name: d.pickup.pharmacy.name,
          line: d.pickup.address.line ?? '',
          locality: d.pickup.address.locality ?? '',
          city: d.pickup.address.city ?? '',
          pincode: d.pickup.address.pincode ?? '',
          phone: d.pickup.phone || null,
          lat: num(d.pickup.geo?.lat),
          lng: num(d.pickup.geo?.lng),
          pickedUpAt: d.pickup.pickedUpAt ?? null,
        }
      : null,
    drop: {
      name: d.drop?.name ?? '',
      label: a?.label ?? '',
      line: a?.line ?? '',
      area: a?.area ?? '',
      city: a?.city ?? '',
      pincode: a?.pincode ?? '',
      lat: num(d.drop?.geo?.lat),
      lng: num(d.drop?.geo?.lng),
      phone: d.drop?.phone || null,
    },
    items: { lines: Number(d.items?.lines ?? 0), units: Number(d.items?.units ?? 0) },
    payment: {
      method: d.payment?.method === 'cod' ? 'cod' : 'online',
      // Paise are exact integers; rupees only as a fallback.
      collect: d.payment ? (num(d.payment.collectPaise) !== null ? Number(d.payment.collectPaise) / 100 : (num(d.payment.collectAmount) ?? 0)) : 0,
      collected: num(d.payment?.collectedPaise) === null ? null : Number(d.payment.collectedPaise) / 100,
    },
    slot: d.window?.slot ?? '',
    startsAt: d.window?.startsAt ?? null,
    attempts: { count: Number(d.attempts?.count ?? 0), max: Number(d.attempts?.max ?? 3), current: num(d.attempts?.current) },
    codeLocked: Boolean(d.codeLocked),
    codeTriesLeft: num(d.codeTriesLeft),
    dispatchedAt: d.dispatchedAt ?? null,
    deliveredAt: d.deliveredAt ?? null,
    deliveredTo: d.deliveredTo ?? null,
    lastFailure: d.lastFailure ? { reason: (d.lastFailure.reason as FailureReason) ?? null, label: d.lastFailure.label, note: d.lastFailure.note, at: d.lastFailure.at } : null,
  };
}

const deliveryPath = (code: string, action = '') => `agent/deliveries/${encodeURIComponent(code)}${action ? `/${action}` : ''}`;

export const Deliveries = {
  /** Out with you, or failed (bring the parcel back). */
  active: async (): Promise<Envelope<Delivery[]>> => mapped(await liveRequest<ApiDelivery[]>('GET', 'agent/deliveries?scope=active'), (rows) => rows.map(toDelivery)),
  /** Delivered, returned, or given to someone else (read-only). */
  past: async (page = 1): Promise<Envelope<Delivery[]>> => mapped(await liveRequest<ApiDelivery[]>('GET', `agent/deliveries?scope=past${page > 1 ? `&page=${page}` : ''}`), (rows) => rows.map(toDelivery)),
  details: async (code: string): Promise<Envelope<Delivery>> => mapped(await liveRequest<ApiDelivery>('GET', deliveryPath(code)), toDelivery),
  /** Optional and idempotent: the parcel is collected from the pharmacy. */
  pickedUp: async (code: string): Promise<Envelope<Delivery>> => mapped(await liveRequest<ApiDelivery>('POST', deliveryPath(code, 'picked-up'), {}), toDelivery),
  /** The patient's 4-digit code (never sent to the app); wrong codes count down, the fifth locks it. */
  deliver: async (code: string, otp: string, opts: { deliveredTo?: string; podFileId?: number } = {}): Promise<Envelope<Delivery>> =>
    mapped(
      await liveRequest<ApiDelivery>('POST', deliveryPath(code, 'deliver'), {
        otp,
        ...(opts.deliveredTo?.trim() ? { deliveredTo: opts.deliveredTo.trim().slice(0, 80) } : {}),
        ...(opts.podFileId ? { podFileId: opts.podFileId } : {}),
      }),
      toDelivery,
    ),
  failed: async (code: string, reason: FailureReason, note?: string): Promise<Envelope<Delivery>> =>
    mapped(await liveRequest<ApiDelivery>('POST', deliveryPath(code, 'delivery-failed'), { reason, ...(note?.trim() ? { note: note.trim().slice(0, 255) } : {}) }), toDelivery),
  /** A proof-of-delivery photo (POST /files, purpose delivery_proof); its id goes with deliver. */
  async uploadProof(uri: string): Promise<Envelope<{ id: number }>> {
    const form = new FormData();
    form.append('purpose', 'delivery_proof');
    form.append('file', { uri, name: `delivery-proof-${Date.now()}.jpg`, type: 'image/jpeg' } as unknown as Blob);
    return mapped(await liveRequest<{ id: number }>('POST', 'files', form), (f) => ({ id: f.id }));
  },
  /** No bridged calling: the drop address's phone (shared only while the delivery is yours and out). */
  async callPatient(code: string): Promise<Envelope<{ phone: string }>> {
    const current = await Deliveries.details(code);
    if (current.code !== 0 || !current.data) return current as unknown as Envelope<{ phone: string }>;
    if (!current.data.drop.phone) return { code: 1, message: 'No contact number on this delivery.' };
    return { code: 0, data: { phone: current.data.drop.phone } };
  },
  callLog: (code: string, event_type: 'INITIATED' | 'SUCCESS' | 'FAILED', message?: string) =>
    liveRequest('POST', deliveryPath(code, 'call-logs'), { event: event_type.toLowerCase(), ...(message ? { message: message.slice(0, 255) } : {}) }),
};

/* ---------------------------------------------------------- Notifications */

interface ApiNotification {
  id: number;
  event: string;
  title: string;
  body: string;
  data: { code?: string; type?: string } | null;
  unread: boolean;
  createdAt: string;
}

export const Notifications = {
  /** 20 a page, newest first. Opening the inbox doesn't mark anything read: a row is read when it's opened (markRead), or with "Mark all read". */
  async page(n: number): Promise<Envelope<{ data: AgentNotification[]; current_page: number; last_page: number }>> {
    const r = await liveRequest<{ rows: ApiNotification[]; total: number; page: number; pageSize: number }>('GET', `me/notifications?page=${n}&limit=20`);
    return mapped(r, (p) => ({
      data: p.rows.map((x) => ({
        id: x.id,
        type: x.event,
        title: x.title,
        message: x.body,
        target: x.data?.type,
        // Only a booking's code is a booking id (a support ticket's isn't); a delivery's is its order code.
        booking_id: !x.data?.type || x.data.type === 'lab_booking' ? (x.data?.code ?? undefined) : undefined,
        delivery_code: x.data?.type === 'delivery' ? (x.data.code ?? undefined) : undefined,
        ticket_code: x.data?.type === 'support_ticket' ? (x.data.code ?? undefined) : undefined,
        read_flag: x.unread ? 0 : 1,
        created_at: x.createdAt,
      })),
      current_page: p.page,
      last_page: Math.max(1, Math.ceil(p.total / p.pageSize)),
    }));
  },
  /** The server's unread count, for the bell's badge. */
  unreadCount: async (): Promise<Envelope<{ unread: number }>> => mapped(await liveRequest<{ unread: number }>('GET', 'me/notifications/unread-count'), (r) => ({ unread: Number(r.unread) || 0 })),
  /** One row opened: read. Returns the unread count left. */
  markRead: async (id: number): Promise<Envelope<{ unread: number }>> => mapped(await liveRequest<{ unread: number }>('POST', `me/notifications/${id}/read`, { read: true }), (r) => ({ unread: Number(r.unread) || 0 })),
  readAll: async (): Promise<Envelope<{ unread: number }>> => mapped(await liveRequest<{ unread: number }>('POST', 'me/notifications/read-all', {}), (r) => ({ unread: Number(r.unread) || 0 })),
};

/* ------------------------------------------------------------------ Help */

/** The server's ticket category for a subject the agent picked; a typed one is about their work (sample collection). */
export function ticketCategory(subject: string): string {
  const s = subject.trim().toLowerCase();
  if (s.startsWith('payment')) return 'Payments & Refunds';
  if (s.startsWith('test result')) return 'Diagnostics';
  if (s.startsWith('delivery') || s.includes('medicine')) return 'Pharmacy';
  if (s === 'app not working' || s === 'other') return 'Other';
  return 'Sample Collection';
}

export const Help = {
  /** `bookingRef`: the booking the request is about (raised from it), so support sees which one. */
  request: (subject: string, reason: string, bookingRef?: string) =>
    liveRequest('POST', 'me/support-tickets', { subject, category: ticketCategory(subject), description: reason, ...(bookingRef ? { bookingRef } : {}) }),
  /** The agent's requests, latest activity first, 20 a page. */
  tickets: async (n = 1): Promise<Envelope<{ data: SupportTicket[]; current_page: number; last_page: number }>> =>
    mapped(await liveRequest<{ rows: SupportTicket[]; total: number; page: number; pageSize: number }>('GET', `me/support-tickets?page=${n}&limit=20`), (p) => ({
      data: p.rows,
      current_page: p.page,
      last_page: Math.max(1, Math.ceil(p.total / p.pageSize)),
    })),
  /** One request and its thread (support shows as "KDC+ Support"). */
  ticket: async (code: string): Promise<Envelope<TicketDetail>> => liveRequest<TicketDetail>('GET', `me/support-tickets/${encodeURIComponent(code)}`),
  /** A reply; it reopens a resolved request (a closed one needs a new request). Returns the ticket. */
  reply: async (code: string, text: string): Promise<Envelope<TicketDetail>> => liveRequest<TicketDetail>('POST', `me/support-tickets/${encodeURIComponent(code)}/messages`, { text: text.trim() }),
};

/* ------------------------------------------------------------------- CMS */

export const Cms = {
  page: async (path: string): Promise<Envelope<{ data: { title: string; updated: string; sections: { heading: string; body: string }[] } }>> =>
    mapped(await liveRequest<{ title: string; updated: string; sections: { heading: string; body: string }[] }>('GET', `public/pages/${encodeURIComponent(path)}?app=agent`, undefined, { auth: false }), (page) => ({ data: page })),
};
