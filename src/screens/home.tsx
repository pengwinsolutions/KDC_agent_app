/** Home — active bookings (spec 4.4) and, for delivery agents, active medicine deliveries. */
import React, { useCallback, useEffect, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { View } from 'react-native';
import { Btn, Div, P, Span } from '../components/primitives/index';
import { Bell, ClipboardCheck, Inbox, Package, User, X } from '../components/primitives/icons';
import { Screen, DEVICE } from '../components/ui/Screen';
import { Skeleton, StateBlock } from '../components/ui/Feedback';
import { Loader } from '../components/ui/Loader';
import { useOnReconnect } from '../store/connectivity';
import { Logo } from '../components/ui/Logo';
import { Button } from '../components/ui/Button';
import { Segmented } from '../components/ui/Display';
import { BookingCard } from '../components/agent/BookingCard';
import { DeliveryCard } from '../components/agent/DeliveryCard';
import { ConfirmDialog, Grid, useCallDelivery, useCallPatient } from '../components/agent';
import { AgentMark } from './auth';
import { useNav, useParams } from '../navigation/navigation';
import type { WorkTab } from '../navigation/routes';
import { useFocusFetch } from '../hooks/useFocusFetch';
import { useWorkTab } from '../hooks/useWorkTab';
import { Bookings, Deliveries, LIVE, Profile } from '../api/endpoints';
import { CodeSheet } from '../components/agent/CodeSheet';
import { UnableSheet } from '../components/agent/UnableSheet';
import { badgeText, useSession } from '../store/session';
import { showToast } from '../store/toast';
import { syncUnread, useOnPush } from '../notifications/push';
import type { Booking } from '../domain/types';
import { cashToCollect, normaliseStatus } from '../domain/rules';
import { profile } from '../mock-data/seed';

/** How often Home re-checks a locked collection code (operations may have reset it). */
export const LOCKED_RECHECK_MS = 15_000;

export function HomeScreen() {
  const nav = useNav();
  const unread = useSession((s) => s.unread);
  const { data, loading, refreshing, error, reload, refresh } = useFocusFetch(() => {
    // The bell follows the server's unread count each time Home comes back into view.
    syncUnread();
    return Bookings.active();
  });
  const bookings = data ?? [];
  // A push (a job assigned or cancelled): the list updates without pulling to refresh.
  useOnPush(reload);
  // A locked collection code: operations reset it over the phone, and no push reaches this phone,
  // so the list checks again every little while until the card unlocks.
  const focused = useIsFocused();
  const anyLocked = LIVE && bookings.some((b) => b.code_locked && normaliseStatus(b.booking_status) === 'ONMYWAY');
  useEffect(() => {
    if (!anyLocked || !focused) return;
    const timer = setInterval(() => void reload(), LOCKED_RECHECK_MS);
    return () => clearInterval(timer);
  }, [anyLocked, focused, reload]);
  const { calling, call } = useCallPatient();
  const [rejecting, setRejecting] = useState<Booking | null>(null);
  const [rejectReason, setRejectReason] = useState<string | null>(null);
  const [busyReject, setBusyReject] = useState(false);
  const [coding, setCoding] = useState<Booking | null>(null);
  const [unableOf, setUnableOf] = useState<Booking | null>(null);
  const { data: me } = useFocusFetch(() => Profile.get());
  const firstName = (LIVE ? (me?.name ?? '') : profile.name).split(' ')[0];
  const deliveriesQ = useFocusFetch(() => Deliveries.active());
  const deliveries = deliveriesQ.data ?? [];
  // Deliveries and collections still assigned stay visible even if operations removed that skill meanwhile.
  const { tab, setTab, both } = useWorkTab(me, useParams<'home'>()?.tab, deliveries.length, bookings.length);
  const reloadDeliveries = deliveriesQ.reload;
  // A delivery assigned or taken away (agent.delivery_assigned / _unassigned): the list updates too.
  useOnPush(reloadDeliveries);
  // Back online after a drop: both lists catch up without a pull to refresh.
  useOnReconnect(() => {
    reload();
    reloadDeliveries();
  });
  const delivering = useCallDelivery();

  const startCollection = async (code: string) => {
    if (!coding) return null;
    const res = await Bookings.setStatus(coding.id, 'ONGOING', code);
    if (res.code !== 0) {
      // A wrong code uses up a try (the fifth locks it): the card catches up, showing the lock instead of the slider.
      const fresh = await reload();
      const now = fresh.code === 0 ? fresh.data?.find((x) => x.id === coding.id) : undefined;
      if (fresh.code === 0 && (!now || now.code_locked || normaliseStatus(now.booking_status) !== 'ONMYWAY')) {
        // Locked, or no longer on the way (reassigned, cancelled): another code can't help, so the sheet closes.
        setCoding(null);
        showToast(res.message || 'Couldn’t start collection', 'critical');
        return null;
      }
      return res.message || 'Couldn’t start collection';
    }
    const bookingId = coding.booking_id;
    setCoding(null);
    nav.navigate('test-details', { params: { bookingId } });
    reload();
    return null;
  };

  /* Jobs by day: overdue ones (an earlier day, not finished) first, then today's, then later ones.
     The counts are today's, as the title says. */
  const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const dayOf = (b: Booking) => String(b.booking_date ?? '').slice(0, 10);
  const overdue = bookings.filter((b) => dayOf(b) && dayOf(b) < todayKey);
  const todays = bookings.filter((b) => dayOf(b) === todayKey || !dayOf(b));
  const later = bookings.filter((b) => dayOf(b) > todayKey);
  const counts = {
    ACCEPTED: todays.filter((b) => normaliseStatus(b.booking_status) === 'ACCEPTED').length,
    ONMYWAY: todays.filter((b) => normaliseStatus(b.booking_status) === 'ONMYWAY').length,
    ONGOING: todays.filter((b) => normaliseStatus(b.booking_status) === 'ONGOING').length,
  };

  const slide = useCallback(
    async (b: Booking) => {
      const status = normaliseStatus(b.booking_status);
      if (status === 'ACCEPTED') {
        // A booking for a later day: setting off now would tell the patient the technician is coming and lock their cancel/reschedule.
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
        if (String(b.booking_date ?? '').slice(0, 10) > today) return showToast('You can start this trip on the day of the booking.', 'caution');
        const res = await Bookings.setStatus(b.id, 'ONMYWAY');
        if (res.code === 0) showToast('Trip started', 'success');
        else showToast(res.message || 'Couldn’t start the trip', 'critical');
        await reload();
      } else if (status === 'ONMYWAY') {
        // Live: the code comes from the customer at the door, not from the server.
        if (LIVE && b.code_locked) return showToast('Collection code locked. Call KDC+ to reset it.', 'critical');
        if (LIVE) return setCoding(b);
        const res = await Bookings.setStatus(b.id, 'ONGOING', b.agent_otp);
        if (res.code === 0) nav.navigate('test-details', { params: { bookingId: b.booking_id } });
        else showToast(res.message || 'Couldn’t start collection', 'critical');
        await reload();
      } else if (status === 'ONGOING') {
        nav.navigate('test-details', { params: { bookingId: b.booking_id } });
      } else if (cashToCollect(b)) {
        nav.navigate('collect-payment', { params: { bookingId: b.booking_id, mode: 'booking', completeAfter: true } });
      }
    },
    [nav, reload],
  );

  const reject = async () => {
    if (!rejecting) return;
    setBusyReject(true);
    const res = await Bookings.setStatus(rejecting.id, 'REJECTED', undefined, rejectReason ?? undefined);
    setBusyReject(false);
    if (res.code === 0) {
      showToast('Booking rejected', 'success');
      setRejecting(null);
      setRejectReason(null);
      reload();
    } else {
      showToast(res.message || 'Couldn’t reject the booking', 'critical');
      // Refused because it moved on (started, reassigned, cancelled): the list shows where it is now.
      if (res.status === 409 || res.status === 404) {
        setRejecting(null);
        setRejectReason(null);
        reload();
      }
    }
  };

  const deliveryCounts = {
    ASSIGNED: deliveries.filter((d) => d.status === 'ASSIGNED').length,
    PICKED_UP: deliveries.filter((d) => d.status === 'PICKED_UP').length,
    FAILED: deliveries.filter((d) => d.status === 'FAILED').length,
  };
  const onDeliveries = tab === 'deliveries';
  const pull = () => (onDeliveries ? deliveriesQ.refresh() : refresh());

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <Screen background="bg-canvas" onRefresh={pull} refreshing={onDeliveries ? deliveriesQ.refreshing : refreshing} padTop={false} topScrim statusBackdrop="bg-white">
      {/* Header */}
      <Div className="bg-white px-5 pb-4" style={{ paddingTop: DEVICE.safeTop + 10 }}>
        <Div className="flex-row items-center justify-between">
          <Div className="flex-row items-center gap-2.5">
            <Logo variant="wordmark" width={74} />
            <AgentMark small />
          </Div>
          <Div className="flex-row items-center gap-2">
            <Btn
              onPress={() => nav.navigate('notifications')}
              accessibilityLabel={`Notifications, ${unread} unread`}
              className="tap relative flex-col h-[42px] w-[42px] items-center justify-center rounded-full bg-ink-50"
            >
              <Bell className="h-[20px] w-[20px] text-ink-700" strokeWidth={2.1} />
              {unread > 0 && (
                <View style={{ position: 'absolute', top: -2, right: -4, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: '#DC2626', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#FFFFFF' }}>
                  <P className="text-[10px] font-bold text-white">{badgeText(unread)}</P>
                </View>
              )}
            </Btn>
            <Btn
              onPress={() => nav.navigate('profile')}
              accessibilityLabel="Profile"
              className="tap flex-col h-[42px] w-[42px] items-center justify-center rounded-full bg-brand-600"
            >
              <User className="h-[20px] w-[20px] text-white" strokeWidth={2.2} />
            </Btn>
          </Div>
        </Div>
        <P className="mt-5 text-body text-ink-500">{greeting}{firstName ? `, ${firstName}` : ''}</P>
        <P className="mt-0.5 font-display text-[26px] font-extrabold tracking-[-0.5px] text-ink-900">{onDeliveries ? 'Today’s deliveries' : 'Today’s collections'}</P>
        {both ? (
          <Segmented
            className="mt-4"
            value={tab}
            onChange={(id) => setTab(id as WorkTab)}
            options={[
              { id: 'collections', label: 'Collections', count: bookings.length },
              { id: 'deliveries', label: 'Deliveries', count: deliveries.length },
            ]}
          />
        ) : null}
        {onDeliveries ? (
          <Div className="mt-4 flex-row gap-2.5">
            <Stat label="To pick up" value={deliveryCounts.ASSIGNED} dot="#EA580C" />
            <Stat label="Picked up" value={deliveryCounts.PICKED_UP} dot="#0068C8" />
            <Stat label="Bring back" value={deliveryCounts.FAILED} dot="#DC2626" />
          </Div>
        ) : (
          <Div className="mt-4 flex-row gap-2.5">
            <Stat label="Accepted" value={counts.ACCEPTED} dot="#EA580C" />
            <Stat label="On the way" value={counts.ONMYWAY} dot="#0068C8" />
            <Stat label="In progress" value={counts.ONGOING} dot="#7C3AED" />
          </Div>
        )}
      </Div>

      <Div className="px-4 pb-8 pt-4">
        {onDeliveries ? (
          deliveriesQ.loading ? (
            <Div className="gap-3">
              <Div className="py-4">
                <Loader label="Loading your deliveries" />
              </Div>
              <Skeleton className="h-[260px] w-full" rounded={18} />
            </Div>
          ) : deliveriesQ.error && !deliveries.length ? (
            <StateBlock
              icon={<X className="h-[26px] w-[26px]" strokeWidth={2.2} />}
              tone="critical"
              title="Couldn’t load deliveries"
              body={deliveriesQ.error}
              primary={<Button size="md" onClick={() => reloadDeliveries('initial')}>Try again</Button>}
            />
          ) : deliveries.length === 0 ? (
            <Div className="mt-10">
              <StateBlock
                icon={<Package className="h-[26px] w-[26px]" strokeWidth={2} />}
                tone="brand"
                title="No deliveries right now"
                body="Medicine orders KDC+ gives you appear here."
                secondary={
                  <Button variant="tertiary" size="md" icon={<ClipboardCheck className="h-[16px] w-[16px] text-ink-800" strokeWidth={2.2} />} onClick={() => nav.navigate('history', { params: { tab: 'deliveries' } })}>
                    View history
                  </Button>
                }
              />
            </Div>
          ) : (
            // One job per row, full width, on tablets too: easier to scan and act on in order.
            <Grid
              columns={1}
              items={deliveries}
              keyOf={(d) => d.code}
              render={(d) => (
                <DeliveryCard
                  delivery={d}
                  calling={delivering.calling === d.code}
                  onCall={() => delivering.call(d)}
                  onOpen={() => nav.navigate('delivery-details', { params: { code: d.code } })}
                />
              )}
            />
          )
        ) : loading ? (
          <Div className="gap-3">
            <Div className="py-4">
              <Loader label="Loading your jobs" />
            </Div>
            <Skeleton className="h-[300px] w-full" rounded={18} />
          </Div>
        ) : error && !bookings.length ? (
          <StateBlock
            icon={<X className="h-[26px] w-[26px]" strokeWidth={2.2} />}
            tone="critical"
            title="Couldn’t load bookings"
            body={error}
            primary={<Button size="md" onClick={() => reload('initial')}>Try again</Button>}
          />
        ) : bookings.length === 0 ? (
          <Div className="mt-10">
            <StateBlock
              icon={<Inbox className="h-[26px] w-[26px]" strokeWidth={2} />}
              tone="brand"
              title="No active bookings"
              body="New bookings assigned to you will appear here."
              secondary={
                <Button variant="tertiary" size="md" icon={<ClipboardCheck className="h-[16px] w-[16px] text-ink-800" strokeWidth={2.2} />} onClick={() => nav.navigate('history')}>
                  View history
                </Button>
              }
            />
          </Div>
        ) : (
          <Div className="gap-6">
            {[
              { key: 'overdue', title: 'Overdue', hint: 'From an earlier day and not finished: complete or call the customer.', items: overdue, tone: 'text-critical-600' },
              { key: 'today', title: 'Today', hint: todays.length ? undefined : 'Nothing scheduled for today.', items: todays, tone: 'text-ink-900' },
              { key: 'later', title: 'Upcoming', hint: undefined, items: later, tone: 'text-ink-900' },
            ]
              .filter((g) => g.items.length || g.key === 'today')
              .map((g) => (
                <Div key={g.key}>
                  <Div className="mb-2.5 flex-row items-baseline justify-between px-1">
                    <P className={`text-title-sm ${g.tone}`}>{g.title}</P>
                    {g.items.length ? <P className="text-caption font-semibold text-ink-400">{g.items.length}</P> : null}
                  </Div>
                  {g.hint ? <P className="mb-2.5 px-1 text-body-sm text-ink-500">{g.hint}</P> : null}
                  {g.items.length ? (
                    <Grid
                      columns={1}
                      items={g.items}
                      keyOf={(b) => String(b.id)}
                      render={(b) => (
                        <BookingCard
                          booking={b}
                          calling={calling === b.id}
                          onCall={() => call(b)}
                          onSlide={() => slide(b)}
                          onReject={() => setRejecting(b)}
                          onUnable={() => setUnableOf(b)}
                        />
                      )}
                    />
                  ) : null}
                </Div>
              ))}
          </Div>
        )}
      </Div>

      <ConfirmDialog
        visible={Boolean(rejecting)}
        destructive
        title="Reject this booking?"
        message="KDC+ operations will assign it to another agent. Tell them why (optional)."
        confirmLabel="Reject booking"
        cancelLabel="Keep booking"
        loading={busyReject}
        onConfirm={reject}
        onCancel={() => {
          setRejecting(null);
          setRejectReason(null);
        }}
      >
        <Div className="mt-4 flex-row flex-wrap justify-center gap-2">
          {REJECT_REASONS.map((r) => {
            const on = rejectReason === r;
            return (
              <Btn key={r} onPress={() => setRejectReason(on ? null : r)} className={`tap rounded-chip px-3 py-1.5 ${on ? 'bg-critical-600' : 'bg-white ring-1 ring-inset ring-ink-200'}`}>
                <Span className={`text-body-sm font-semibold ${on ? 'text-white' : 'text-ink-700'}`}>{r}</Span>
              </Btn>
            );
          })}
        </Div>
      </ConfirmDialog>
      <UnableSheet
        booking={unableOf}
        onClose={() => setUnableOf(null)}
        onDone={() => {
          setUnableOf(null);
          reload();
        }}
      />
      <CodeSheet visible={Boolean(coding)} onSubmit={startCollection} onClose={() => setCoding(null)} />
    </Screen>
  );
}

/** Why the agent can't take a booking (sent to operations with the rejection). */
const REJECT_REASONS = ['Can’t reach in time', 'Too far away', 'Vehicle problem', 'Not well', 'Other'];

function Stat({ label, value, dot }: { label: string; value: number; dot: string }) {
  return (
    <Div className="flex-1 rounded-tile bg-ink-50 px-3 py-2.5">
      <Div className="flex-row items-center gap-1.5">
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dot }} />
        <Span className="text-caption text-ink-500">{label}</Span>
      </Div>
      <P className="mt-1 font-display text-[22px] font-extrabold tabular-nums text-ink-900">{value}</P>
    </Div>
  );
}
