/** The live layer (src/api/live.ts, src/api/client.ts) against a fake backend. */
jest.mock('../src/api/config', () => ({ API_CONFIG: { useMock: false, baseUrl: 'https://api.test/api/v1', timeoutMs: 5000 } }));

import { codeOf, idOf, NOT_REGISTERED, servicesOf, toBooking, toDelivery, tubeOf, type ApiBooking, type ApiDelivery } from '../src/api/live';
import { adoptSession, API_CONFIG, endSession, isLocalApi, liveRequest, refreshSession, restoreSession, setSessionExpiredHandler, UNAVAILABLE, CANT_CONNECT } from '../src/api/client';
import { Auth, Bookings, Deliveries, Notifications, Profile } from '../src/api/endpoints';
import { isPatientDone, patientSlots, patientsOf } from '../src/domain/rules';
import { useSession } from '../src/store/session';
import { loadRefreshToken, saveRefreshToken } from '../src/store/secure';

type Reply = { status: number; body?: unknown } | Error;
let replies: ((url: string, init: RequestInit) => Reply)[] = [];
const calls: { url: string; init: RequestInit }[] = [];
const ok = (data: unknown, message = 'Request completed successfully') => ({ status: 200, body: { code: 1, message, data, errors: null } });

beforeEach(() => {
  replies = [];
  calls.length = 0;
  useSession.setState({ token: null });
  (globalThis as any).fetch = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = replies.shift();
    if (!next) throw new Error(`unexpected call ${init.method} ${url}`);
    const r = next(url, init);
    if (r instanceof Error) throw r;
    return { status: r.status, json: async () => r.body } as Response;
  });
});

const booking = (over: Partial<ApiBooking> = {}): ApiBooking => ({
  code: 'KDC-DX-CGJ59B5F',
  status: 'agent_on_the_way',
  appStatus: 'ONMYWAY',
  slot: { date: '2026-11-15', window: '07:00–08:00', startsAt: '2026-11-15T01:30:00.000Z' },
  lab: { code: 'KDC-LB-1234', name: 'Vijaya Diagnostics' },
  address: { line: 'Flat 302, Lake View', area: 'Madhapur', city: 'Hyderabad', pincode: '500081', lat: 17.44, lng: 78.39 },
  contactPhone: '9876587002',
  people: [
    { id: 41, name: 'Rahul Verma', gender: 'male', age: 35, addedByAgent: false, tests: ['Complete Blood Count', 'Urine Routine'], requiredTubes: ['EDTA', 'URN'], samples: [{ tube: 'EDTA', barcode: 'KDC24A71903' }] },
    { id: 42, name: 'Meena Verma', gender: 'female', age: 60, addedByAgent: true, tests: ['Complete Blood Count'], requiredTubes: ['EDTA'], samples: [] },
  ],
  paymentType: 'online',
  paymentStatus: 'paid',
  amount: 698,
  perPatientPrice: 349,
  cashDue: 349,
  cashDueCollected: false,
  codeLocked: false,
  ...over,
});

describe('mapping', () => {
  it('turns booking codes into the app’s numeric ids and back', () => {
    for (const code of ['KDC-DX-CGJ59B5F', 'KDC-DX-00000001', 'KDC-DX-ZZZZZZZZ', 'KDC-DX-0A1B2C3D']) {
      expect(codeOf(idOf(code))).toBe(code);
      expect(Number.isSafeInteger(idOf(code))).toBe(true);
    }
    expect(codeOf('KDC-DX-CGJ59B5F')).toBe('KDC-DX-CGJ59B5F');
  });

  it('maps tube colours to tube types', () => {
    expect([tubeOf('lavender'), tubeOf('Yellow'), tubeOf('grey'), tubeOf('blue'), tubeOf('urine'), tubeOf('EDTA'), tubeOf('pink')]).toEqual(['EDTA', 'SST', 'FLU', 'CIT', 'URN', 'EDTA', null]);
  });

  it('builds the app’s booking: primary patient, others, tubes, money, and never the collection code', () => {
    const b = toBooking(booking());
    expect(b).toMatchObject({
      id: idOf('KDC-DX-CGJ59B5F'),
      booking_id: 'KDC-DX-CGJ59B5F',
      booking_status: 'ONMYWAY',
      booking_date: '2026-11-15',
      booking_time: '07:00',
      self_flag: 1,
      user: { name: 'Rahul Verma', mobile: '9876587002', gender: 'Male', samples: [{ sample_id: 'KDC24A71903', color: 'lavender' }] },
      others: [{ id: 42, full_name: 'Meena Verma', gender: 'Female', samples: [], added_by_agent: 1 }],
      dno: 'Flat 302, Lake View',
      street: 'Madhapur',
      payment_type: 'ONLINE',
      payment_status: 1,
      cash_due: 349,
      cash_due_collected: 0,
      agent_otp: '',
      per_patient_price: 349,
    });
    expect(b.lab_samples.map((s) => [s.sample_code, s.sample_color, s.lab_name])).toEqual([['EDTA', 'lavender', 'Vijaya Diagnostics']]);
    // Urine is a container, flagged on the plan (the app adds its slot).
    expect(b.plan.plan_tests.some((t) => t.urine_sample_flag === 1)).toBe(true);
    // An age becomes a date of birth that gives the same age today.
    const [y] = b.others[0].dob.split('-').map(Number);
    expect(new Date().getFullYear() - y).toBe(60);
  });
});

describe('client', () => {
  it('translates the backend envelope: success is code 0; field errors become the message', async () => {
    useSession.setState({ token: 'kdc_at_x' });
    replies.push(() => ok({ hello: 1 }));
    replies.push(() => ({ status: 422, body: { code: 0, message: 'Validation failed', data: null, errors: { otp: ['Invalid booking code (3 attempts left)'] } } }));
    replies.push(() => ({ status: 500, body: { code: 0, message: 'Something went wrong. Please try again.' } }));
    replies.push(() => ({ status: 503, body: { code: 0, message: 'KDC+ is down for maintenance until 6 AM.' } }));
    replies.push(() => new Error('offline'));
    expect(await liveRequest('GET', 'agent/me')).toEqual({ code: 0, message: 'Request completed successfully', data: { hello: 1 } });
    expect(await liveRequest('POST', 'x')).toMatchObject({ code: 1, message: 'Invalid booking code (3 attempts left)' });
    // A server failure is not the agent's connection; maintenance shows the server's own words.
    expect(await liveRequest('GET', 'x')).toMatchObject({ code: 1, message: UNAVAILABLE });
    expect(await liveRequest('GET', 'x')).toMatchObject({ code: 1, message: 'KDC+ is down for maintenance until 6 AM.' });
    // Unreachable on the live API: the agent-friendly words, no URL and no developer instructions.
    expect(await liveRequest('GET', 'x')).toMatchObject({ code: 1, message: CANT_CONNECT, status: 0 });
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer kdc_at_x' });
  });

  it('turns a non-JSON reply (the host’s HTML 503 page) into “temporarily unavailable”, never a parse error', async () => {
    useSession.setState({ token: 'kdc_at_x' });
    // Response.json() on an HTML page rejects with a SyntaxError, as fetch does.
    const page = (status: number) => ({ status, json: async () => JSON.parse('<!DOCTYPE html><html><body>503 Service Unavailable</body></html>') }) as unknown as Response;
    (globalThis as any).fetch = jest
      .fn()
      .mockResolvedValueOnce(page(503))
      .mockResolvedValueOnce(page(502))
      .mockResolvedValueOnce(page(200)) // a proxy's page with 200 is not a success either
      .mockResolvedValueOnce({ status: 200, json: async () => '<html></html>' } as unknown as Response);
    for (let i = 0; i < 4; i++) {
      const r = await liveRequest('GET', 'agent/bookings/active');
      expect(r).toMatchObject({ code: 1, message: UNAVAILABLE });
      expect(r.message).not.toMatch(/JSON|token|localhost|http|internet/i);
    }
  });

  it('names the address and how to start the backend only when the build points at a local backend', async () => {
    const live = API_CONFIG.baseUrl;
    try {
      expect(isLocalApi('https://api.kdcplus.com/api/v1')).toBe(false);
      for (const local of ['http://localhost:4000/api/v1', 'http://127.0.0.1:4000/api/v1', 'http://10.0.2.2:4000/api/v1']) {
        expect(isLocalApi(local)).toBe(true);
        API_CONFIG.baseUrl = local;
        replies.push(() => new Error('Network request failed'));
        expect(await liveRequest('GET', 'config/public', undefined, { auth: false })).toMatchObject({ code: 1, message: expect.stringContaining(`Can’t reach the KDC+ server at ${local}`) });
      }
      API_CONFIG.baseUrl = 'https://api.kdcplus.com/api/v1';
      replies.push(() => new Error('Network request failed'));
      const r = await liveRequest('GET', 'config/public', undefined, { auth: false });
      expect(r.message).toBe(CANT_CONNECT);
      expect(r.message).not.toMatch(/api:reverse|start:dev|localhost|https?:/);
    } finally {
      API_CONFIG.baseUrl = live;
    }
  });

  it('signs in: refresh token to the Keychain, access token in memory only', async () => {
    replies.push(() => ok({ accessToken: 'kdc_at_one', refreshToken: 'kdc_rt_one' }));
    const r = await Auth.verifyOtp('9848095001', '1234');
    expect(r).toMatchObject({ code: 0, data: { token: 'kdc_at_one' } });
    expect(await loadRefreshToken()).toBe('kdc_rt_one');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ accountType: 'agent', mobile: '9848095001', code: '1234' });
  });

  it('refreshes once for many calls that find the access token expired, then retries them', async () => {
    useSession.setState({ token: 'kdc_at_old' });
    await saveRefreshToken('kdc_rt_old');
    const unauthorised = () => ({ status: 401, body: { code: 0, message: 'Unauthorized' } });
    replies.push(unauthorised, unauthorised, unauthorised);
    replies.push((url, init) => {
      expect(url).toContain('auth/refresh');
      expect(JSON.parse(init.body as string)).toEqual({ refreshToken: 'kdc_rt_old' });
      return ok({ accessToken: 'kdc_at_new', refreshToken: 'kdc_rt_new' });
    });
    replies.push(() => ok(1), () => ok(2), () => ok(3));
    const results = await Promise.all([liveRequest('GET', 'a'), liveRequest('GET', 'b'), liveRequest('GET', 'c')]);
    expect(results.map((r) => r.code)).toEqual([0, 0, 0]);
    expect(calls.filter((c) => c.url.includes('auth/refresh'))).toHaveLength(1);
    expect(await loadRefreshToken()).toBe('kdc_rt_new');
    expect(useSession.getState().token).toBe('kdc_at_new');
  });

  it('a session that can’t be refreshed signs out once; an outage doesn’t', async () => {
    const ended = jest.fn();
    setSessionExpiredHandler(ended);
    useSession.setState({ token: 'kdc_at_old' });
    await saveRefreshToken('kdc_rt_old');
    replies.push(() => ({ status: 401, body: {} }), () => ({ status: 401, body: {} }));
    expect(await liveRequest('GET', 'a')).toMatchObject({ code: 401 });
    expect(ended).toHaveBeenCalledTimes(1);
    expect(await loadRefreshToken()).toBeNull();

    await saveRefreshToken('kdc_rt_live');
    useSession.getState().ensureInstallId(); // not a fresh install
    replies.push(() => new Error('offline'));
    expect(await restoreSession()).toBe('offline');
    replies.push(() => ({ status: 503, body: { code: 0, message: 'Service temporarily unavailable' } }));
    await expect(refreshSession()).rejects.toThrow();
    expect(await loadRefreshToken()).toBe('kdc_rt_live');
  });
});

describe('sign-in messages', () => {
  it('an unregistered number is told to contact operations; inactive, blocked and waits are the server’s words', async () => {
    replies.push(() => ({ status: 404, body: { code: 0, message: 'Please contact admin for registration.' } }));
    replies.push(() => ({ status: 403, body: { code: 0, message: 'This account is inactive. Contact KDC+ operations.' } }));
    replies.push(() => ({ status: 403, body: { code: 0, message: 'Your account has been blocked. Please contact KDC+ support.' } }));
    replies.push(() => ({ status: 429, body: { code: 0, message: 'Please wait 23 seconds before requesting another code.' } }));
    replies.push(() => ok({ codeLength: 4, expiresInSeconds: 300, resendAfterSeconds: 45 }, 'Code sent'));
    expect(await Auth.sendOtp('9848095001')).toMatchObject({ code: 1, status: 404, message: NOT_REGISTERED });
    expect(NOT_REGISTERED).toMatch(/isn’t registered.*Contact KDC\+ operations/);
    expect(await Auth.sendOtp('9848095001')).toMatchObject({ code: 1, message: 'This account is inactive. Contact KDC+ operations.' });
    expect(await Auth.sendOtp('9848095001')).toMatchObject({ code: 1, message: 'Your account has been blocked. Please contact KDC+ support.' });
    expect(await Auth.sendOtp('9848095001')).toMatchObject({ code: 1, status: 429, message: 'Please wait 23 seconds before requesting another code.' });
    expect(await Auth.sendOtp('9848095001')).toMatchObject({ code: 0, data: { resendAfterSeconds: 45 } });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ accountType: 'agent', mobile: '9848095001' });
  });

  it('a wrong, expired or locked code is the server’s words, not a generic one', async () => {
    replies.push(() => ({ status: 422, body: { code: 0, message: 'Incorrect code. 2 attempts left.', errors: { code: ['Incorrect code. 2 attempts left.'] } } }));
    replies.push(() => ({ status: 422, body: { code: 0, message: 'This code has expired. Request a new one.', errors: { code: ['This code has expired. Request a new one.'] } } }));
    replies.push(() => new Error('offline'));
    expect(await Auth.verifyOtp('9848095001', '0000')).toMatchObject({ code: 1, message: 'Incorrect code. 2 attempts left.' });
    expect(await Auth.verifyOtp('9848095001', '0000')).toMatchObject({ code: 1, message: 'This code has expired. Request a new one.' });
    expect(await Auth.verifyOtp('9848095001', '0000')).toMatchObject({ code: 1, status: 0, message: CANT_CONNECT });
  });
});

describe('live booking flows', () => {
  beforeEach(() => useSession.setState({ token: 'kdc_at_x' }));

  it('starting collection needs the patient’s code, and is a no-op once started', async () => {
    replies.push(() => ok(booking()));
    expect(await Bookings.setStatus(idOf('KDC-DX-CGJ59B5F'), 'ONGOING')).toMatchObject({ code: 1, message: expect.stringContaining('code') });
    replies.push(() => ok(booking()), (url, init) => {
      expect(url).toContain('agent/bookings/KDC-DX-CGJ59B5F/status');
      expect(JSON.parse(init.body as string)).toEqual({ status: 'collecting', otp: '4821' });
      return ok(booking({ status: 'collecting', appStatus: 'ONGOING' }));
    });
    expect(await Bookings.setStatus(idOf('KDC-DX-CGJ59B5F'), 'ONGOING', '4821')).toMatchObject({ code: 0, data: { booking_status: 'ONGOING' } });
    replies.push(() => ok(booking({ status: 'collecting', appStatus: 'ONGOING' })));
    expect(await Bookings.setStatus(idOf('KDC-DX-CGJ59B5F'), 'ONGOING')).toMatchObject({ code: 0 });
    replies.push(() => ok(booking({ codeLocked: true })));
    expect(await Bookings.setStatus(idOf('KDC-DX-CGJ59B5F'), 'ONGOING', '1111')).toMatchObject({ code: 1, message: expect.stringContaining('operations') });
  });

  it('a recollection of a cash booking already paid and partly refunded (a person dropped) asks for no payment', async () => {
    const id = idOf('KDC-DX-CGJ59B5F');
    const b = booking({ status: 'collecting', appStatus: 'ONGOING', paymentType: 'cash', paymentStatus: 'partially_refunded', cashDue: 0 });
    expect(toBooking(b).payment_status).toBe(1);
    replies.push(() => ok(b));
    expect(await Bookings.setStatus(id, 'PAID')).toMatchObject({ code: 0, data: { payment_status: 1 } });
    expect(calls.filter((c) => c.url.endsWith('/payment'))).toHaveLength(0);
  });

  it('a cash retry after “complete” succeeded and “paid” failed goes straight to the payment', async () => {
    const id = idOf('KDC-DX-CGJ59B5F');
    const done = booking({ status: 'sample_collected', appStatus: 'COMPLETED', paymentType: 'cash', paymentStatus: 'unpaid', cashDue: 0 });
    // The payment screen's steps again: collection started (no code needed now), completed (no-op), then paid.
    replies.push(() => ok(done));
    expect(await Bookings.setStatus(id, 'ONGOING', '')).toMatchObject({ code: 0, data: { booking_status: 'COMPLETED' } });
    replies.push(() => ok(done));
    expect(await Bookings.setStatus(id, 'COMPLETED')).toMatchObject({ code: 0 });
    replies.push(() => ok(done), (url, init) => {
      expect(url).toContain('agent/bookings/KDC-DX-CGJ59B5F/payment');
      expect(JSON.parse(init.body as string)).toEqual({ method: 'cash' });
      return ok({ ...done, paymentStatus: 'paid' });
    });
    expect(await Bookings.setStatus(id, 'PAID')).toMatchObject({ code: 0, data: { payment_status: 1 } });
    replies.push(() => ok({ ...done, paymentStatus: 'paid' }));
    expect(await Bookings.setStatus(id, 'PAID')).toMatchObject({ code: 0 });
    expect(calls.filter((c) => c.url.endsWith('/status'))).toHaveLength(0);
    // Completing from collection still posts the status.
    replies.push(() => ok(booking({ status: 'collecting', appStatus: 'ONGOING' })), (url, init) => {
      expect(url).toContain('agent/bookings/KDC-DX-CGJ59B5F/status');
      expect(JSON.parse(init.body as string)).toEqual({ status: 'sample_collected' });
      return ok(done);
    });
    expect(await Bookings.setStatus(id, 'COMPLETED')).toMatchObject({ code: 0 });
  });

  it('UPI QR: the server’s QR; refused because the money is already in, it is paid', async () => {
    const cash = booking({ status: 'collecting', appStatus: 'ONGOING', paymentType: 'cash', paymentStatus: 'unpaid', cashDue: 0 });
    replies.push((url, init) => {
      expect(url).toBe('https://api.test/api/v1/agent/bookings/KDC-DX-CGJ59B5F/payment-qr');
      expect(JSON.parse(String(init.body))).toEqual({ cashDue: false });
      return ok({ imageUrl: 'https://rzp.io/qr/1', amount: 698, status: 'created' });
    });
    expect(await Bookings.paymentQr('KDC-DX-CGJ59B5F')).toMatchObject({ code: 0, data: { qr_image: 'https://rzp.io/qr/1', amount: 698, status: 'created' } });
    // Paid while the sheet was closed: 409, and the booking says paid.
    replies.push(() => ({ status: 409, body: { code: 0, message: 'This booking is already paid.', data: null, errors: null } }), () => ok({ ...cash, paymentStatus: 'paid' }));
    expect(await Bookings.paymentQr('KDC-DX-CGJ59B5F')).toMatchObject({ code: 0, data: { status: 'paid', amount: 698 } });
    replies.push(() => ({ status: 409, body: { code: 0, message: 'Nothing is due.', data: null, errors: null } }), () => ok({ ...cash, cashDue: 349, cashDueCollected: true }));
    expect(await Bookings.paymentQr('KDC-DX-CGJ59B5F', true)).toMatchObject({ code: 0, data: { status: 'paid', amount: 349 } });
    // Any other refusal is the server's words.
    replies.push(() => ({ status: 503, body: { code: 0, message: 'Online payments aren’t available right now.', data: null, errors: null } }), () => ok(cash));
    expect(await Bookings.paymentQr('KDC-DX-CGJ59B5F')).toMatchObject({ code: 1 });
  });

  it('keeps each person’s own tubes, so one person’s tubes are never asked of another', () => {
    const b = toBooking(booking({ people: [
      { id: 41, name: 'Rahul Verma', gender: 'male', age: 35, addedByAgent: false, tests: ['CBC', 'Urine Routine'], requiredTubes: ['EDTA', 'URN'], samples: [{ tube: 'EDTA', barcode: 'A1' }] },
      { id: 42, name: 'Meena Verma', gender: 'female', age: 60, addedByAgent: false, tests: ['Lipid Profile'], requiredTubes: ['SST'], samples: [{ tube: 'SST', barcode: 'B1' }] },
    ] }));
    expect(b.lab_samples.map((s) => s.sample_code)).toEqual(['EDTA', 'SST']);
    const [rahul, meena] = patientsOf(b);
    expect(patientSlots(b, rahul).map((s) => s.code)).toEqual(['EDTA', 'URN']);
    expect(patientSlots(b, meena).map((s) => s.code)).toEqual(['SST']);
    // Rahul's urine is still missing; Meena has her whole set.
    expect([isPatientDone(rahul), isPatientDone(meena)]).toEqual([false, true]);
  });

  it('samples go to the right person with tube types; cash due already settled is fine', async () => {
    replies.push(() => ok(booking()), (url, init) => {
      expect(JSON.parse(init.body as string)).toEqual({ patientId: 41, samples: [{ tube: 'EDTA', barcode: 'KDC24A71903' }, { tube: 'URN', barcode: 'URN-77' }] });
      return ok(booking());
    });
    expect(await Bookings.uploadSamples('KDC-DX-CGJ59B5F', [{ color: 'lavender', sample_id: 'KDC24A71903' }, { color: 'urine', sample_id: 'URN-77' }, { color: 'blue', sample_id: ' ' }])).toMatchObject({ code: 0 });
    replies.push((url, init) => {
      expect(JSON.parse(init.body as string)).toMatchObject({ patientId: 42 });
      return ok(booking());
    });
    expect(await Bookings.uploadSamples('KDC-DX-CGJ59B5F', [{ color: 'lavender', sample_id: 'B-2' }], 42)).toMatchObject({ code: 0 });
    replies.push(() => ok(booking({ cashDueCollected: true })));
    expect(await Bookings.collectCashDue('KDC-DX-CGJ59B5F')).toMatchObject({ code: 0 });
    expect(calls.at(-1)!.url).toContain('agent/bookings/KDC-DX-CGJ59B5F');
  });

  it('people added at the door: age from the date of birth, mobile digits only', async () => {
    replies.push((url, init) => {
      expect(url).toContain(`agent/bookings/KDC-DX-CGJ59B5F/patients`);
      const body = JSON.parse(init.body as string);
      expect(body.patients[0]).toMatchObject({ fullName: 'Meena Verma', gender: 'female', mobile: '9876500001' });
      expect(body.patients[0].age).toBeGreaterThanOrEqual(59);
      return ok(booking());
    });
    const dob = `${new Date().getFullYear() - 60}-01-01`;
    expect(await Bookings.addPatients(idOf('KDC-DX-CGJ59B5F'), [{ full_name: 'Meena Verma', gender: 'Female', dob, patient_mobile: '+91 98765 00001' }])).toMatchObject({ code: 0 });
  });
});

/* ------------------------------------------------------------ Deliveries */

/** The backend's delivery view, as GET /agent/deliveries sends it (docs/delivery-fleet-api.md). */
const apiDelivery = (over: Partial<ApiDelivery> = {}): ApiDelivery => ({
  code: 'KDC-PH-AB12CD34',
  status: 'out_for_delivery',
  appStatus: 'ASSIGNED',
  canAct: true,
  nextStep: 'pick_up',
  pickup: { pharmacy: { code: 'KDC-PS-0007', name: 'Apollo Pharmacy' }, address: { line: 'Plot 12', locality: 'Madhapur', city: 'Hyderabad', pincode: '500081' }, phone: '9849011001', geo: null, pickedUpAt: null },
  drop: { name: 'Lakshmi Reddy', address: { label: 'Home', line: 'Flat 402', area: 'Kondapur', city: 'Hyderabad', pincode: '500084' }, geo: { lat: 17.46, lng: 78.36 }, phone: '9876501234' },
  items: { lines: 1, units: 2 },
  payment: { method: 'cod', collectAmount: 101, collectPaise: 10100, collectedPaise: null },
  window: { slot: '26 Nov, 9 AM–12 PM', startsAt: '2026-11-26T03:30:00.000Z' },
  attempts: { count: 1, max: 3, current: 1 },
  codeLocked: false,
  codeTriesLeft: 5,
  dispatchedAt: '2026-11-25T08:00:00.000Z',
  deliveredAt: null,
  deliveredTo: null,
  lastFailure: null,
  ...over,
});

describe('deliveries mapping', () => {
  it('maps the delivery view: pickup, drop, cash in rupees from paise, window, attempts, lock', () => {
    expect(toDelivery(apiDelivery())).toEqual({
      code: 'KDC-PH-AB12CD34',
      status: 'ASSIGNED',
      orderStatus: 'out_for_delivery',
      canAct: true,
      nextStep: 'pick_up',
      pickup: { pharmacyCode: 'KDC-PS-0007', name: 'Apollo Pharmacy', line: 'Plot 12', locality: 'Madhapur', city: 'Hyderabad', pincode: '500081', phone: '9849011001', lat: null, lng: null, pickedUpAt: null },
      drop: { name: 'Lakshmi Reddy', label: 'Home', line: 'Flat 402', area: 'Kondapur', city: 'Hyderabad', pincode: '500084', lat: 17.46, lng: 78.36, phone: '9876501234' },
      items: { lines: 1, units: 2 },
      payment: { method: 'cod', collect: 101, collected: null },
      slot: '26 Nov, 9 AM–12 PM',
      startsAt: '2026-11-26T03:30:00.000Z',
      attempts: { count: 1, max: 3, current: 1 },
      codeLocked: false,
      codeTriesLeft: 5,
      dispatchedAt: '2026-11-25T08:00:00.000Z',
      deliveredAt: null,
      deliveredTo: null,
      lastFailure: null,
    });
  });

  it('copes with a past delivery: no pharmacy, no address, prepaid, collected cash, a failure', () => {
    const d = toDelivery(apiDelivery({
      appStatus: 'DELIVERED', canAct: false, nextStep: null, pickup: null,
      drop: { name: null, address: null, geo: null, phone: null },
      payment: { method: 'online', collectAmount: 0, collectPaise: 0, collectedPaise: 13200 },
      attempts: { count: 2, max: 3, current: null }, codeTriesLeft: null,
      lastFailure: { reason: 'not_home', label: 'Patient not at home', note: null, at: '2026-11-25T09:00:00.000Z' },
    }));
    expect(d).toMatchObject({ status: 'DELIVERED', pickup: null, drop: { name: '', line: '', lat: null, phone: null }, payment: { method: 'online', collect: 0, collected: 132 }, codeTriesLeft: null, lastFailure: { reason: 'not_home' } });
    expect(toDelivery(apiDelivery({ appStatus: 'SOMETHING_NEW', canAct: false })).status).toBe('DELIVERED');
  });

  it('reads the agent’s skills; an older server without them means sample collection', () => {
    expect(servicesOf(['medicine_delivery', 'x'])).toEqual(['medicine_delivery']);
    expect(servicesOf(undefined)).toEqual(['sample_collection']);
    expect(servicesOf(null)).toEqual(['sample_collection']);
  });
});

describe('live delivery flows', () => {
  beforeEach(() => useSession.setState({ token: 'kdc_at_x' }));

  it('profile: GET agent/me with services', async () => {
    replies.push(() => ok({ code: 'KDC-AG-4MCE', name: 'Ravi Kumar', city: 'Hyderabad', mobile: '9440012345', email: null, status: 'active', services: ['sample_collection', 'medicine_delivery'] }));
    expect(await Profile.get()).toMatchObject({ code: 0, data: { agent_code: 'KDC-AG-4MCE', services: ['sample_collection', 'medicine_delivery'] } });
  });

  it('lists by scope, opens one, picks up', async () => {
    replies.push((url) => {
      expect(url).toBe('https://api.test/api/v1/agent/deliveries?scope=active');
      return ok([apiDelivery()]);
    });
    expect((await Deliveries.active()).data![0].code).toBe('KDC-PH-AB12CD34');
    replies.push((url) => {
      expect(url).toContain('agent/deliveries?scope=past');
      return ok([]);
    });
    expect(await Deliveries.past()).toMatchObject({ code: 0, data: [] });
    replies.push((url, init) => {
      expect(url).toContain('agent/deliveries/KDC-PH-AB12CD34/picked-up');
      expect(init.method).toBe('POST');
      return ok(apiDelivery({ appStatus: 'PICKED_UP', nextStep: 'deliver' }), 'Picked up');
    });
    expect(await Deliveries.pickedUp('KDC-PH-AB12CD34')).toMatchObject({ code: 0, message: 'Picked up', data: { status: 'PICKED_UP' } });
  });

  it('deliver: the code, who took it and the photo id; a wrong code is the server’s words', async () => {
    replies.push((_url, init) => {
      expect(JSON.parse(init.body as string)).toEqual({ otp: '0000' });
      return { status: 422, body: { code: 0, message: 'Validation failed', data: null, errors: { otp: ['Wrong delivery code. 4 tries left.'] } } };
    });
    expect(await Deliveries.deliver('KDC-PH-AB12CD34', '0000', { deliveredTo: '  ' })).toMatchObject({ code: 1, message: 'Wrong delivery code. 4 tries left.' });
    replies.push((url, init) => {
      expect(url).toContain('agent/deliveries/KDC-PH-AB12CD34/deliver');
      expect(JSON.parse(init.body as string)).toEqual({ otp: '4821', deliveredTo: 'Security, Gate 2', podFileId: 77 });
      return ok(apiDelivery({ appStatus: 'DELIVERED', status: 'delivered', canAct: false, nextStep: null, deliveredTo: 'Security, Gate 2' }), 'Delivered');
    });
    expect(await Deliveries.deliver('KDC-PH-AB12CD34', '4821', { deliveredTo: ' Security, Gate 2 ', podFileId: 77 })).toMatchObject({ code: 0, data: { status: 'DELIVERED' } });
    replies.push(() => ({ status: 409, body: { code: 0, message: 'Too many wrong codes. Ask KDC+ to reset the delivery code.', data: null, errors: null } }));
    expect(await Deliveries.deliver('KDC-PH-AB12CD34', '1111')).toMatchObject({ code: 1, message: expect.stringContaining('reset') });
  });

  it('the proof photo goes up as multipart with purpose delivery_proof', async () => {
    // The app runs on React Native's FormData (file parts as {uri, name, type}), not Node's.
    const g = globalThis as unknown as { FormData: unknown };
    const nodeFormData = g.FormData;
    // eslint-disable-next-line @react-native/no-deep-imports -- React Native doesn't export its FormData
    g.FormData = require('react-native/Libraries/Network/FormData').default;
    replies.push((url, init) => {
      expect(url).toBe('https://api.test/api/v1/files');
      expect(init.body).toBeInstanceOf(FormData);
      expect((init.headers as Record<string, string>)['Content-Type']).toBeUndefined();
      const parts = (init.body as any)._parts as [string, any][];
      expect(parts.find(([k]) => k === 'purpose')?.[1]).toBe('delivery_proof');
      expect(parts.find(([k]) => k === 'file')?.[1]).toMatchObject({ uri: 'file:///cache/shot.jpg', type: 'image/jpeg' });
      return ok({ id: 77, purpose: 'delivery_proof' });
    });
    try {
      expect(await Deliveries.uploadProof('file:///cache/shot.jpg')).toEqual({ code: 0, message: 'Request completed successfully', data: { id: 77 } });
    } finally {
      g.FormData = nodeFormData;
    }
  });

  it('a failed delivery sends the reason and a trimmed note; calls are logged in the server’s words', async () => {
    replies.push((url, init) => {
      expect(url).toContain('agent/deliveries/KDC-PH-AB12CD34/delivery-failed');
      expect(JSON.parse(init.body as string)).toEqual({ reason: 'other', note: 'Gate closed' });
      return ok(apiDelivery({ appStatus: 'FAILED', status: 'delivery_failed', canAct: false, nextStep: 'return_to_pharmacy' }));
    });
    expect(await Deliveries.failed('KDC-PH-AB12CD34', 'other', ' Gate closed ')).toMatchObject({ code: 0, data: { status: 'FAILED', nextStep: 'return_to_pharmacy' } });
    replies.push((url, init) => {
      expect(url).toContain('agent/deliveries/KDC-PH-AB12CD34/call-logs');
      expect(JSON.parse(init.body as string)).toEqual({ event: 'initiated' });
      return ok({ logged: true });
    });
    expect((await Deliveries.callLog('KDC-PH-AB12CD34', 'INITIATED')).code).toBe(0);
    replies.push(() => ok(apiDelivery({ drop: { name: 'X', address: null, geo: null, phone: null } })));
    expect(await Deliveries.callPatient('KDC-PH-AB12CD34')).toMatchObject({ code: 1 });
  });

  it('inbox rows about a delivery carry its order code', async () => {
    replies.push(() => ok({ rows: [{ id: 9, event: 'agent.delivery_assigned', title: 'New delivery', body: 'x', data: { type: 'delivery', code: 'KDC-PH-AB12CD34' }, unread: true, createdAt: '2026-11-25T08:00:00.000Z' }], total: 1, page: 1, pageSize: 20 }));
    const r = await Notifications.page(1);
    expect(r.data!.data[0]).toMatchObject({ target: 'delivery', delivery_code: 'KDC-PH-AB12CD34', booking_id: undefined });
  });
});

describe('inbox, support and cash', () => {
  beforeEach(() => useSession.setState({ token: 'kdc_at_x' }));

  it('opening the inbox reads nothing; a row is read when opened, and the badge takes the server’s count', async () => {
    replies.push(() => ok({ rows: [{ id: 11, event: 'agent.support_replied', title: 'Support replied', body: 'x', data: { type: 'support_ticket', code: 'KDC-ST-000123' }, unread: true, createdAt: '2026-11-25T08:00:00.000Z' }], total: 1, page: 1, pageSize: 20 }));
    const r = await Notifications.page(1);
    expect(calls).toHaveLength(1);
    expect(r.data!.data[0]).toMatchObject({ target: 'support_ticket', ticket_code: 'KDC-ST-000123', booking_id: undefined, read_flag: 0 });

    replies.push((url, init) => {
      expect(url).toBe('https://api.test/api/v1/me/notifications/11/read');
      expect(JSON.parse(String(init.body))).toEqual({ read: true });
      return ok({ unread: 4 });
    });
    expect(await Notifications.markRead(11)).toMatchObject({ code: 0, data: { unread: 4 } });
    replies.push((url) => {
      expect(url).toBe('https://api.test/api/v1/me/notifications/unread-count');
      return ok({ unread: 2 });
    });
    expect(await Notifications.unreadCount()).toMatchObject({ code: 0, data: { unread: 2 } });
    replies.push((url, init) => {
      expect(`${init.method} ${url}`).toBe('POST https://api.test/api/v1/me/notifications/read-all');
      return ok({ updated: 2, unread: 0 });
    });
    expect(await Notifications.readAll()).toMatchObject({ code: 0, data: { unread: 0 } });
  });

  it('lists the agent’s requests, opens the thread and replies', async () => {
    const { Help } = require('../src/api/endpoints') as typeof import('../src/api/endpoints');
    const ticket = { id: 'KDC-ST-000123', subject: 'Payment problem', category: 'Payments & Refunds', priority: 'Medium', status: 'waiting', statusText: 'Waiting for your reply', created: '2026-11-25T08:00:00.000Z', updated: '2026-11-25T09:00:00.000Z' };
    replies.push((url) => {
      expect(url).toBe('https://api.test/api/v1/me/support-tickets?page=1&limit=20');
      return ok({ rows: [ticket], total: 21, page: 1, pageSize: 20 });
    });
    expect(await Help.tickets(1)).toMatchObject({ code: 0, data: { data: [{ id: 'KDC-ST-000123', statusText: 'Waiting for your reply' }], current_page: 1, last_page: 2 } });

    const thread = [
      { id: 1, from: 'requester', name: 'Ravi Kumar', text: 'The QR did not load', attachments: [], at: '2026-11-25T08:00:00.000Z' },
      { id: 2, from: 'support', name: 'KDC+ Support', text: 'Which booking?', attachments: [], at: '2026-11-25T09:00:00.000Z' },
    ];
    replies.push((url) => {
      expect(url).toBe('https://api.test/api/v1/me/support-tickets/KDC-ST-000123');
      return ok({ ...ticket, thread });
    });
    expect((await Help.ticket('KDC-ST-000123')).data!.thread[1]).toMatchObject({ from: 'support', text: 'Which booking?' });

    replies.push((url, init) => {
      expect(`${init.method} ${url}`).toBe('POST https://api.test/api/v1/me/support-tickets/KDC-ST-000123/messages');
      expect(JSON.parse(String(init.body))).toEqual({ text: 'KDC-DX-CGJ59B5F' });
      return ok({ ...ticket, status: 'in_progress', statusText: 'In progress', thread: [...thread, { id: 3, from: 'requester', name: 'Ravi Kumar', text: 'KDC-DX-CGJ59B5F', attachments: [], at: '2026-11-25T09:05:00.000Z' }] });
    });
    const r = await Help.reply('KDC-ST-000123', '  KDC-DX-CGJ59B5F ');
    expect(r.data).toMatchObject({ status: 'in_progress' });
    expect(r.data!.thread).toHaveLength(3);
  });

  it('a request goes to the category its subject is about', async () => {
    const { Help } = require('../src/api/endpoints') as typeof import('../src/api/endpoints');
    const { ticketCategory } = require('../src/api/live') as typeof import('../src/api/live');
    expect(['Booking issue', 'Delivery issue', 'Payment problem', 'Test results', 'App not working', 'Other', 'Tube shortage'].map(ticketCategory)).toEqual([
      'Sample Collection', 'Pharmacy', 'Payments & Refunds', 'Diagnostics', 'Other', 'Other', 'Sample Collection',
    ]);
    replies.push((url, init) => {
      expect(JSON.parse(String(init.body))).toEqual({ subject: 'Delivery issue', category: 'Pharmacy', description: 'Parcel seal was broken at pickup' });
      return ok({ id: 'KDC-ST-000124' });
    });
    expect((await Help.request('Delivery issue', 'Parcel seal was broken at pickup')).code).toBe(0);
  });

  it('rejecting a booking sends the agent’s reason (none: an empty body)', async () => {
    replies.push((url, init) => {
      expect(url).toBe('https://api.test/api/v1/agent/bookings/KDC-DX-CGJ59B5F/reject');
      expect(JSON.parse(String(init.body))).toEqual({ reason: 'Vehicle problem' });
      return ok({ code: 'KDC-DX-CGJ59B5F', status: 'REJECTED' });
    });
    expect((await Bookings.setStatus(idOf('KDC-DX-CGJ59B5F'), 'REJECTED', undefined, 'Vehicle problem')).code).toBe(0);
    replies.push((_url, init) => {
      expect(JSON.parse(String(init.body))).toEqual({});
      return ok({ code: 'KDC-DX-CGJ59B5F', status: 'REJECTED' });
    });
    expect((await Bookings.setStatus(idOf('KDC-DX-CGJ59B5F'), 'REJECTED')).code).toBe(0);
  });

  it('cash in hand comes from GET agent/cash', async () => {
    replies.push((url) => {
      expect(url).toBe('https://api.test/api/v1/agent/cash');
      return ok({ cashInHand: 1250, labCollected: 900, codCollected: 486, deposited: 136, adjusted: 0, lastDepositAt: null });
    });
    expect(await Profile.cash()).toMatchObject({ code: 0, data: { cashInHand: 1250, codCollected: 486 } });
  });
});

describe('public config', () => {
  it('uses the server’s support number and code length, keeping the built-in ones if it can’t be loaded', async () => {
    const { useAppConfig, DEFAULT_OTP_LENGTH } = require('../src/store/appConfig') as typeof import('../src/store/appConfig');
    const builtIn = useAppConfig.getState().supportPhone;
    // Live builds carry no demo number: nothing to dial until the server's is loaded.
    expect(builtIn).toBe('');
    replies.push(() => ({ status: 503, body: { code: 0, message: 'Down' } }));
    await useAppConfig.getState().load();
    expect(useAppConfig.getState()).toMatchObject({ supportPhone: builtIn, otpLength: DEFAULT_OTP_LENGTH, loaded: false });

    replies.push((url, init) => {
      expect(url).toBe('https://api.test/api/v1/config/public?app=agent');
      expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
      return ok({ app: { supportPhone: '+911800000000' }, auth: { otpLength: 6 }, features: { 'payments.cash': true, 'payments.upi_qr': false } });
    });
    await useAppConfig.getState().load();
    // UPI QR switched off by KDC+: the payment screen offers cash only.
    expect(useAppConfig.getState()).toMatchObject({ supportPhone: '+911800000000', otpLength: 6, cashEnabled: true, upiEnabled: false, loaded: true });
    await useAppConfig.getState().load(); // once per launch
    expect(calls.filter((c) => c.url.includes('config/public'))).toHaveLength(2);
  });
});

describe('signing out', () => {
  it('forgets both tokens before any network answer, then tells the server', async () => {
    await adoptSession({ accessToken: 'a1', refreshToken: 'r1' });
    let leftWith: string | null = null;
    let release = () => {};
    const done = endSession(() => {
      leftWith = useSession.getState().token; // leaving the account still has the session
      return new Promise<void>((r) => (release = r));
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(leftWith).toBe('a1');
    expect(useSession.getState().token).toBeNull();
    expect(await loadRefreshToken()).toBeNull();
    expect(calls).toHaveLength(0);
    replies = [() => ok(null)];
    release();
    await done;
    expect(calls[0].url).toMatch(/auth\/logout$/);
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer a1' });
  });

  it('a refresh that was on its way does not bring the session back', async () => {
    await adoptSession({ accessToken: 'a1', refreshToken: 'r1' });
    (globalThis as any).fetch = jest.fn(async (url: string) => {
      if (url.endsWith('auth/refresh')) await endSession();
      return { status: 200, json: async () => ({ code: 1, data: { accessToken: 'a2', refreshToken: 'r2' } }) } as Response;
    });
    expect(await refreshSession()).toBeNull();
    expect(await loadRefreshToken()).toBeNull();
    expect(useSession.getState().token).toBeNull();
  });

  it('iPhone: a reinstalled app ignores the token the deleted one left in the Keychain', async () => {
    await saveRefreshToken('left-behind');
    useSession.setState({ installId: null });
    expect(await restoreSession()).toBe('signed-out');
    expect(calls).toHaveLength(0);
  });
});
