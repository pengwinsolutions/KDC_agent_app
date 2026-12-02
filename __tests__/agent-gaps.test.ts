/** Gaps fixed after the live audit: cash due, paid cash bookings, errors vs closed jobs, code lock, barcodes, dialing. */
jest.mock('../src/api/config', () => ({ API_CONFIG: { useMock: false, baseUrl: 'https://api.test/api/v1', timeoutMs: 5000 } }));

import { dueOf, idOf, toBooking, type ApiBooking } from '../src/api/live';
import { Bookings } from '../src/api/endpoints';
import { duplicateBarcode, proceedCase } from '../src/domain/rules';
import { dialable } from '../src/utils/dialable';
import { useSession } from '../src/store/session';

type Reply = { status: number; body?: unknown } | Error;
let replies: (() => Reply)[] = [];
const calls: { url: string; init: RequestInit }[] = [];
const ok = (data: unknown) => ({ status: 200, body: { code: 1, message: 'ok', data, errors: null } });

beforeEach(() => {
  replies = [];
  calls.length = 0;
  useSession.setState({ token: 'access' });
  (globalThis as any).fetch = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = replies.shift();
    if (!next) throw new Error(`unexpected call ${init.method} ${url}`);
    const r = next();
    if (r instanceof Error) throw r;
    return { status: r.status, json: async () => r.body } as Response;
  });
});

const booking = (over: Partial<ApiBooking> = {}): ApiBooking => ({
  code: 'KDC-DX-CGJ59B5F',
  status: 'collecting',
  appStatus: 'ONGOING',
  slot: { date: '2026-11-15', window: '07:00–08:00', startsAt: '2026-11-15T01:30:00.000Z' },
  lab: { code: 'KDC-LB-1234', name: 'Vijaya Diagnostics' },
  address: { line: 'Flat 302', area: 'Madhapur', city: 'Hyderabad', pincode: '500081', lat: null, lng: null },
  contactPhone: '9876587002',
  people: [{ id: 41, name: 'Rahul Verma', gender: 'male', age: 35, addedByAgent: false, tests: ['CBC'], requiredTubes: ['EDTA'], samples: [] }],
  paymentType: 'online',
  paymentStatus: 'paid',
  amount: 698,
  perPatientPrice: 349,
  cashDue: 698,
  cashDueCollected: false,
  cashDueOutstanding: 349,
  codeLocked: false,
  ...over,
});

describe('cash due: what is still owed, not the running total', () => {
  it('maps cash_due from cashDueOutstanding (second person added after the first was paid)', () => {
    expect(toBooking(booking()).cash_due).toBe(349);
  });
  it('falls back for an older server without cashDueOutstanding', () => {
    expect(dueOf({ cashDue: 349, cashDueCollected: false })).toBe(349);
    expect(dueOf({ cashDue: 349, cashDueCollected: true })).toBe(0);
  });
  it('collectCashDue does nothing when nothing is outstanding', async () => {
    replies.push(() => ok(booking({ cashDueOutstanding: 0, cashDueCollected: true })));
    expect(await Bookings.collectCashDue('KDC-DX-CGJ59B5F')).toMatchObject({ code: 0 });
    expect(calls.filter((c) => c.url.endsWith('/cash-due'))).toHaveLength(0);
  });
});

describe('Proceed for a cash booking already paid (e.g. by UPI QR), then a person added', () => {
  const paidCash = { ...toBooking(booking({ paymentType: 'cash', paymentStatus: 'paid' })) };
  it('asks only for the added person’s due, never the full amount again', () => {
    expect(proceedCase(paidCash)).toBe('cash_due');
    expect(proceedCase({ ...paidCash, cash_due: 0 })).toBe('complete');
  });
  it('an unpaid cash booking still collects the whole amount', () => {
    expect(proceedCase(toBooking(booking({ paymentType: 'cash', paymentStatus: 'unpaid', cashDueOutstanding: 0, cashDue: 0 })))).toBe('cash');
  });
});

describe('a job in progress never looks closed on a network error', () => {
  it('passes a network error through', async () => {
    replies.push(() => new Error('network down'));
    const r = await Bookings.active('KDC-DX-CGJ59B5F');
    expect(r.code).toBe(1);
    expect(r.data).toBeUndefined();
  });
  it('a server error stays an error', async () => {
    replies.push(() => ({ status: 503, body: { code: 0, message: 'Down', data: null, errors: null } }));
    expect((await Bookings.active('KDC-DX-CGJ59B5F')).code).toBe(1);
  });
  it('gone (404) is an empty list', async () => {
    replies.push(() => ({ status: 404, body: { code: 0, message: 'Not found', data: null, errors: null } }));
    expect(await Bookings.active('KDC-DX-CGJ59B5F')).toEqual({ code: 0, data: [] });
  });
});

describe('collection code lock', () => {
  it('is mapped onto the booking so the card can show it before the agent tries', () => {
    expect(toBooking(booking({ codeLocked: true })).code_locked).toBe(true);
    expect(toBooking(booking()).code_locked).toBe(false);
    expect(idOf('KDC-DX-CGJ59B5F')).toBeGreaterThan(0);
  });
});

describe('tube barcodes', () => {
  it('finds a barcode used twice for one person, case and spaces ignored', () => {
    expect(duplicateBarcode(['KDC1', ' kdc1 '])).toBe('kdc1');
    expect(duplicateBarcode(['KDC1', 'KDC2'])).toBeNull();
  });
  it('finds a barcode already on someone else in the booking', () => {
    expect(duplicateBarcode(['KDC9'], ['kdc9'])).toBe('KDC9');
    expect(duplicateBarcode(['', 'KDC3'], ['KDC4'])).toBeNull();
  });
});

describe('dialable', () => {
  it('keeps digits and a leading +, nothing else', () => {
    expect(dialable('+91 98765-43210')).toBe('+919876543210');
    expect(dialable('98765 43210;,#*')).toBe('9876543210'); // pause, wait and USSD characters never reach the dialer
    expect(dialable('12+34')).toBe('1234');
    expect(dialable('')).toBe('');
  });
});
