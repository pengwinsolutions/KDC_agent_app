/** The end-to-end booking flow (spec section 3) against the in-app backend. */
import { Auth, Bookings, Help, Notifications, Profile } from '../src/api/endpoints';
import { resetMockDb } from '../src/api/mockServer';
import { useSession } from '../src/store/session';
import { cashDuePending } from '../src/domain/rules';

jest.setTimeout(30000);

beforeEach(() => {
  resetMockDb();
  useSession.setState({ token: null });
});

async function login() {
  expect((await Auth.sendOtp('9876543210')).code).toBe(0);
  const v = await Auth.verifyOtp('9876543210', '1234');
  expect(v.code).toBe(0);
  useSession.getState().setToken(v.data!.token);
}

it('rejects unregistered numbers and wrong OTPs', async () => {
  expect((await Auth.sendOtp('9000000000')).code).not.toBe(0);
  expect((await Auth.verifyOtp('9876543210', '0000')).message).toBe('Invalid Otp.');
});

it('needs a token for secure endpoints', async () => {
  expect((await Bookings.active()).code).toBe(401);
});

it('online booking: trip, collection, samples, complete', async () => {
  await login();
  const b = (await Bookings.active('KDC-HC-10421')).data![0];

  expect((await Bookings.setStatus(b.id, 'ONGOING', b.agent_otp)).code).not.toBe(0); // order enforced
  expect((await Bookings.setStatus(b.id, 'ONMYWAY')).code).toBe(0);
  expect((await Bookings.setStatus(b.id, 'ONGOING', 'wrong')).code).not.toBe(0); // agent OTP
  expect((await Bookings.setStatus(b.id, 'ONGOING', b.agent_otp)).code).toBe(0);
  expect((await Bookings.setStatus(b.id, 'ONGOING', b.agent_otp)).code).toBe(0); // re-send is a no-op

  await Bookings.uploadSamples(b.booking_id, [{ color: 'lavender', sample_id: 'A1' }]);
  await Bookings.uploadSamples(b.booking_id, [{ color: 'lavender', sample_id: 'B1' }], b.others[0].id);
  expect((await Bookings.setStatus(b.id, 'COMPLETED')).code).toBe(0);

  expect((await Bookings.active()).data!.some((x) => x.id === b.id)).toBe(false);
  expect((await Bookings.past()).data!.some((x) => x.id === b.id)).toBe(true);
});

it('added patient on an online booking blocks completion until the due is collected', async () => {
  await login();
  const b = (await Bookings.active('KDC-HC-10415')).data![0]; // ONGOING, online
  const added = await Bookings.addPatients(b.id, [{ full_name: 'Ravi Rao', gender: 'Male', dob: '1990-01-01', patient_mobile: '' }]);
  expect(added.code).toBe(0);
  expect(cashDuePending(added.data)).toBe(true);
  expect(added.data!.cash_due).toBe(1599);

  const blocked = await Bookings.setStatus(b.id, 'COMPLETED');
  expect(blocked.code).toBe(2);

  expect((await Bookings.collectCashDue(b.booking_id)).code).toBe(0);
  expect(cashDuePending((await Bookings.details(b.booking_id)).data)).toBe(false);
  expect((await Bookings.setStatus(b.id, 'COMPLETED')).code).toBe(0);
});

it('cash booking ends PAID', async () => {
  await login();
  const b = (await Bookings.active('KDC-HC-10418')).data![0]; // ONMYWAY, cash ₹649
  expect((await Bookings.setStatus(b.id, 'ONGOING', b.agent_otp)).code).toBe(0);
  expect((await Bookings.setStatus(b.id, 'COMPLETED')).code).toBe(0);
  expect((await Bookings.setStatus(b.id, 'PAID')).code).toBe(0);
  const after = (await Bookings.details(b.booking_id)).data!;
  expect(after.booking_status).toBe('PAID');
  expect(after.payment_status).toBe(1);
});

it('cash booking: the payment is recorded before the booking closes', async () => {
  await login();
  const b = (await Bookings.active('KDC-HC-10418')).data![0]; // ONMYWAY, cash
  expect((await Bookings.setStatus(b.id, 'ONGOING', b.agent_otp)).code).toBe(0);
  expect((await Bookings.setStatus(b.id, 'PAID')).code).toBe(0);
  expect((await Bookings.details(b.booking_id)).data).toMatchObject({ booking_status: 'ONGOING', payment_status: 1 });
  expect((await Bookings.setStatus(b.id, 'COMPLETED')).code).toBe(0);
  expect((await Bookings.details(b.booking_id)).data).toMatchObject({ booking_status: 'COMPLETED', payment_status: 1 });
});

it('unable to collect: only after setting off; the booking leaves the agent’s list', async () => {
  await login();
  const b = (await Bookings.active('KDC-HC-10418')).data![0]; // ONMYWAY
  expect((await Bookings.unable(b.id, 'abc')).code).not.toBe(0); // too short
  expect((await Bookings.unable(b.id, 'Patient not at home')).code).toBe(0);
  expect((await Bookings.active()).data!.some((x) => x.id === b.id)).toBe(false);
  const accepted = (await Bookings.active()).data!.find((x) => x.booking_status === 'ACCEPTED');
  if (accepted) expect((await Bookings.unable(accepted.id, 'Patient not at home')).code).not.toBe(0);
});

it('cash entries list the cash collected', async () => {
  await login();
  const r = await Profile.cashEntries(1);
  expect(r.code).toBe(0);
  expect(Array.isArray(r.data!.data)).toBe(true);
});

it('reject only from accepted', async () => {
  await login();
  const b = (await Bookings.active('KDC-HC-10424')).data![0];
  expect((await Bookings.setStatus(b.id, 'REJECTED')).code).toBe(0);
  expect((await Bookings.details(b.booking_id)).data!.booking_status).toBe('REJECTED');
});

it('pages notifications', async () => {
  await login();
  const n1 = await Notifications.page(1);
  expect(n1.data!.data).toHaveLength(20);
  expect(n1.data!.last_page).toBe(2);
});

it('opening the inbox reads nothing; opening a row or “mark all read” does', async () => {
  await login();
  const before = (await Notifications.unreadCount()).data!.unread;
  expect(before).toBeGreaterThan(0);
  const n1 = await Notifications.page(1);
  expect((await Notifications.unreadCount()).data!.unread).toBe(before);
  const unread = n1.data!.data.find((n) => n.read_flag !== 1)!;
  expect((await Notifications.markRead(unread.id)).data!.unread).toBe(before - 1);
  expect((await Notifications.readAll()).data!.unread).toBe(0);
});

it('support requests: raise one, see it in the list, read the thread and reply', async () => {
  await login();
  expect((await Help.tickets()).data!.data).toHaveLength(0);
  expect((await Help.request('Payment problem', 'The QR code did not load at the door')).code).toBe(0);
  const list = (await Help.tickets()).data!.data;
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ subject: 'Payment problem', statusText: 'Open' });
  const t = await Help.reply(list[0].id, 'Booking KDC-HC-10418');
  expect(t.data!.thread.map((m) => m.text)).toEqual(['The QR code did not load at the door', 'Booking KDC-HC-10418']);
  expect((await Help.ticket(list[0].id)).data!.thread).toHaveLength(2);
});

it('cash in hand: demo cash bookings and delivered cash-on-delivery orders', async () => {
  await login();
  const c = (await Profile.cash()).data!;
  expect(c.cashInHand).toBe(c.labCollected + c.codCollected - c.deposited + c.adjusted);
});
