/** Profile, History, Notifications, Need Help and policy pages (spec 7–10). */
import { resetCollectionState } from './collection';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { Btn, Div, P, Span, TextField } from '../components/primitives/index';
import {
  Bell, CalendarDays, CircleAlert, ClipboardCheck, CreditCard, FileText, FlaskConical,
  Headphones, History, Inbox, LifeBuoy, Lock, LogOut, Megaphone, Package, Phone, Plus, Receipt, RefreshCw, Send, ShieldCheck, TestTubes, Trash2, Wallet, X,
} from '../components/primitives/icons';
import { Screen } from '../components/ui/Screen';
import { ScreenHeader } from '../components/ui/Nav';
import { Loader } from '../components/ui/Loader';
import { Button, StickyBar } from '../components/ui/Button';
import { Card, Group, ListRow, Segmented, StatusBadge } from '../components/ui/Display';
import { Skeleton, StateBlock } from '../components/ui/Feedback';
import { BookingCard } from '../components/agent/BookingCard';
import { DeliveryCard } from '../components/agent/DeliveryCard';
import { useWorkTab } from '../hooks/useWorkTab';
import type { WorkTab } from '../navigation/routes';
import { ConfirmDialog, Grid, useColumns } from '../components/agent';
import { useNav, useParams } from '../navigation/navigation';
import { useFocusFetch } from '../hooks/useFocusFetch';
import { useMorePages } from '../hooks/useMorePages';
import { Auth, Cms, Deliveries, Help, Notifications, Profile, Bookings, HISTORY_PAGE, LIVE } from '../api/endpoints';
import { resetMockDb } from '../api/mockServer';
import { endSession } from '../api/client';
import { useSession } from '../store/session';
import { showToast } from '../store/toast';
import { openLegal } from '../domain/legal';
import { markOpened, openFromPush, stopPush, syncUnread, useOnPush } from '../notifications/push';
import type { AgentCashEntry, AgentNotification, AgentService, Booking, Delivery, TicketDetail } from '../domain/types';
import { extractList, formatDate, hasMorePages, normaliseStatus, relativeTime, rupee } from '../domain/rules';
import { dialSupport } from '../store/appConfig';

/* ======================================================= Cash ledger */

const ENTRY_LABEL: Record<AgentCashEntry['type'], string> = { collected: 'Collected', deposited: 'Deposited', adjustment: 'Adjustment' };

/** The agent's cash movements under the Cash card: what they collected and what KDC+ recorded as deposited. */
function CashEntries() {
  const { data, error } = useFocusFetch(() => Profile.cashEntries(1));
  const [more, setMore] = useState<{ rows: AgentCashEntry[]; page: number; last: number } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // A fresh first page (focus) drops pages loaded before it.
  const [firstPage, setFirstPage] = useState(data);
  if (firstPage !== data) {
    setFirstPage(data);
    setMore(null);
  }
  if (error) return <P className="mt-3 text-caption text-ink-400">Couldn’t load your cash entries.</P>;
  if (!data) return null;
  const rows = [...data.data, ...(more?.rows ?? [])];
  const page = more?.page ?? data.current_page;
  const last = more?.last ?? data.last_page;
  const loadMore = async () => {
    setLoadingMore(true);
    const r = await Profile.cashEntries(page + 1);
    setLoadingMore(false);
    if (r.code === 0 && r.data) setMore({ rows: [...(more?.rows ?? []), ...r.data.data], page: r.data.current_page, last: r.data.last_page });
    else showToast(r.message || 'Couldn’t load more entries', 'critical');
  };
  return (
    <Div className="mt-3 border-t border-ink-100 pt-3">
      <P className="text-caption font-semibold uppercase tracking-[.08em] text-ink-400">Cash entries</P>
      {rows.length === 0 ? (
        <P className="mt-1.5 text-body-sm text-ink-500">No cash collected or deposited yet.</P>
      ) : (
        rows.map((e) => (
          <Div key={e.id} className="mt-2 flex-row items-center justify-between gap-3">
            <Div className="min-w-0 flex-1">
              <P className="text-body-sm font-semibold text-ink-900">
                {ENTRY_LABEL[e.type] ?? e.type}
                {e.bookingCode || e.orderCode ? <Span className="font-normal text-ink-500"> · {e.bookingCode ?? e.orderCode}</Span> : null}
              </P>
              <P className="text-caption text-ink-400">{formatDate(String(e.at))}{e.type === 'deposited' && e.reference ? ` · Ref ${e.reference}` : ''}</P>
            </Div>
            <P className={`text-body-sm font-semibold tabular-nums ${e.delta < 0 ? 'text-critical-700' : 'text-vital-700'}`}>
              {e.delta < 0 ? '−' : '+'}{rupee(Math.abs(e.delta))}
            </P>
          </Div>
        ))
      )}
      {page < last ? (
        <Btn onPress={loadMore} disabled={loadingMore} className="tap mt-2 self-start">
          <Span className="text-body-sm font-semibold text-brand-600">{loadingMore ? 'Loading…' : 'Show more'}</Span>
        </Btn>
      ) : null}
    </Div>
  );
}

/* ============================================================ Profile */

export function ProfileScreen() {
  const nav = useNav();
  const { data: me } = useFocusFetch(() => Profile.get());
  const { data: cash, error: cashError, reload: reloadCash } = useFocusFetch(() => Profile.cash());
  const [confirm, setConfirm] = useState<'logout' | 'delete' | 'reset' | null>(null);
  const [busy, setBusy] = useState(false);

  const signOut = () => {
    // This phone leaves the account first (that needs the session), then the session ends. Neither may
    // throw unhandled; the next agent on this phone starts with none of this one's visit state.
    endSession(stopPush).catch(() => undefined);
    resetCollectionState();
    nav.resetTo('login');
  };

  const onConfirm = async () => {
    if (confirm === 'logout') signOut();
    else if (confirm === 'delete') {
      setBusy(true);
      const r = await Profile.deleteAccount();
      setBusy(false);
      if (r.code === 0) {
        showToast('Account deletion requested', 'success');
        signOut();
      } else showToast(r.message || 'Couldn’t request deletion', 'critical');
    } else if (confirm === 'reset') {
      resetMockDb();
      useSession.setState({ unread: 3 });
      showToast('Demo data restored', 'success');
      setConfirm(null);
      nav.resetTo('home');
      return;
    }
    setConfirm(null);
  };

  const askForPassword = async () => {
    const id = me?.mobile || me?.agent_code;
    if (!id) return;
    const r = await Auth.passwordHelp(id);
    showToast(r.code === 0 ? 'Request sent. KDC+ operations will reset your password and contact you.' : r.message || 'Couldn’t send the request', r.code === 0 ? 'success' : 'critical');
  };

  const initials = (me?.name ?? 'KDC').split(' ').map((w) => w[0]).slice(0, 2).join('');

  return (
    <Screen>
      <ScreenHeader title="Profile" />
      <Div className="mx-auto w-full max-w-[680px] gap-4 px-4 pb-10 pt-4">
        <View style={{ borderRadius: 22, padding: 20, experimental_backgroundImage: 'linear-gradient(165deg, #0A3D70 0%, #0057A8 48%, #0068C8 100%)' } as any}>
          <Div className="flex-row items-center gap-4">
            <Span className="flex-col h-[60px] w-[60px] items-center justify-center rounded-full bg-white/15">
              <Span className="font-display text-[22px] font-extrabold text-white">{initials}</Span>
            </Span>
            <Div className="min-w-0 flex-1">
              <P className="text-body-sm text-white/70">Hello,</P>
              <P className="font-display text-[22px] font-extrabold text-white">{me?.name ?? '—'}</P>
              <P className="mt-0.5 text-body-sm text-white/75">{me?.agent_code ?? ''}{me?.city ? ` · ${me.city}` : ''}</P>
            </Div>
          </Div>
          <Div className="mt-4 flex-row flex-wrap gap-2">
            <Span className="rounded-chip bg-white/14 px-3 py-1.5 text-caption font-semibold text-white">+91 {me?.mobile ?? ''}</Span>
            {me?.email ? <Span className="rounded-chip bg-white/14 px-3 py-1.5 text-caption font-semibold text-white">{me.email}</Span> : null}
          </Div>
        </View>

        {me?.services?.length ? (
          <Card elevation="tile">
            <P className="text-caption font-semibold uppercase tracking-[.08em] text-ink-400">Your skills</P>
            <Div className="mt-2.5 flex-row flex-wrap gap-2">
              {me.services.map((s) => {
                const { label, Icon } = SKILLS[s];
                return (
                  <Span key={s} className="flex-row items-center gap-1.5 rounded-chip bg-brand-50 px-3 py-1.5">
                    <Icon className="h-[14px] w-[14px] text-brand-700" strokeWidth={2.2} />
                    <Span className="text-caption font-semibold text-brand-700">{label}</Span>
                  </Span>
                );
              })}
            </Div>
            <P className="mt-2 text-caption text-ink-400">KDC+ operations set your skills.</P>
          </Card>
        ) : null}

        {cash ? (
          <Card elevation="tile">
            <Div className="flex-row items-center justify-between gap-3">
              <Div className="min-w-0 flex-1">
                <P className="text-caption font-semibold uppercase tracking-[.08em] text-ink-400">Cash in hand</P>
                <P className="mt-1 font-display text-[26px] font-extrabold tabular-nums text-ink-900">{rupee(cash.cashInHand)}</P>
              </Div>
              <Span className="flex-col h-[42px] w-[42px] items-center justify-center rounded-full bg-vital-50">
                <Wallet className="h-[20px] w-[20px] text-vital-700" strokeWidth={2.1} />
              </Span>
            </Div>
            <P className="mt-2 text-body-sm text-ink-500">
              Collected {rupee(cash.labCollected)} from lab bookings{cash.codCollected ? ` and ${rupee(cash.codCollected)} on deliveries` : ''} · deposited {rupee(cash.deposited)}
              {cash.adjusted ? ` · adjusted ${rupee(cash.adjusted)}` : ''}
            </P>
            <P className="mt-1 text-caption text-ink-400">
              {cash.lastDepositAt ? `Last deposit ${ago(String(cash.lastDepositAt))}. ` : ''}Deposit cash with KDC+ operations.
            </P>
            <CashEntries />
          </Card>
        ) : cashError ? (
          // The figure couldn't load: say so (the agent hands this cash in), rather than hiding the card.
          <Card elevation="tile">
            <P className="text-caption font-semibold uppercase tracking-[.08em] text-ink-400">Cash in hand</P>
            <P className="mt-1 text-body-sm text-ink-500">{cashError}</P>
            <Btn onPress={() => reloadCash('refresh')} className="tap mt-2 self-start">
              <Span className="text-body-sm font-semibold text-brand-600">Try again</Span>
            </Btn>
          </Card>
        ) : null}

        <Group>
          <ListRow
            icon={<Phone className="h-[18px] w-[18px]" strokeWidth={2.1} />}
            title={me?.mobile ? `Username: +91 ${me.mobile}` : 'Username'}
            subtitle="Your name, number and password are set by KDC+ operations. Tap to ask for a change."
            onClick={() => nav.navigate('help')}
          />
          <ListRow
            icon={<Lock className="h-[18px] w-[18px]" strokeWidth={2.1} />}
            title="Need a new password?"
            subtitle="Ask KDC+ operations to reset it"
            onClick={() => void askForPassword()}
            last
          />
        </Group>

        <Group>
          <ListRow
            icon={<History className="h-[18px] w-[18px]" strokeWidth={2.1} />}
            title="History"
            subtitle={me?.services?.includes('medicine_delivery') ? (me.services.includes('sample_collection') ? 'Past bookings and deliveries' : 'Past deliveries') : LIVE ? 'Completed and cancelled bookings' : 'Completed and rejected bookings'}
            onClick={() => nav.navigate('history')}
            last
          />
        </Group>

        <Group>
          <ListRow icon={<LifeBuoy className="h-[18px] w-[18px]" strokeWidth={2.1} />} title="Get Help" subtitle="Raise a support request" onClick={() => nav.navigate('help')} />
          <ListRow icon={<Inbox className="h-[18px] w-[18px]" strokeWidth={2.1} />} title="My requests" subtitle="Replies from KDC+ Support" onClick={() => nav.navigate('tickets')} />
          <ListRow
            icon={<Phone className="h-[18px] w-[18px]" strokeWidth={2.1} />}
            title="Call Us"
            subtitle="KDC+ field operations"
            onClick={() => void dialSupport()}
            last
          />
        </Group>

        <Group>
          <ListRow icon={<Receipt className="h-[18px] w-[18px]" strokeWidth={2.1} />} title="Cancellation & Refund Policy" onClick={() => openLegal('refund')} />
          <ListRow icon={<ShieldCheck className="h-[18px] w-[18px]" strokeWidth={2.1} />} title="Privacy Policy" onClick={() => openLegal('privacy')} />
          <ListRow icon={<FileText className="h-[18px] w-[18px]" strokeWidth={2.1} />} title="Terms & Conditions" onClick={() => openLegal('terms')} last />
        </Group>

        <Group>
          <ListRow icon={<Trash2 className="h-[18px] w-[18px]" strokeWidth={2.1} />} title="Delete Account" danger onClick={() => setConfirm('delete')} />
          <ListRow icon={<LogOut className="h-[18px] w-[18px]" strokeWidth={2.1} />} title="Logout" danger onClick={() => setConfirm('logout')} last />
        </Group>

        {!LIVE ? (
          <Group>
            <ListRow icon={<RefreshCw className="h-[18px] w-[18px]" strokeWidth={2.1} />} title="Reset demo data" subtitle="Prototype only: restores the sample bookings" onClick={() => setConfirm('reset')} last />
          </Group>
        ) : null}

        <P className="text-center text-caption text-ink-400">KDC+ Agent · version 1.0 (1)</P>
      </Div>

      <ConfirmDialog
        visible={confirm !== null}
        destructive={confirm !== 'reset'}
        loading={busy}
        title={confirm === 'logout' ? 'Log out?' : confirm === 'delete' ? 'Delete your account?' : 'Reset demo data?'}
        message={
          confirm === 'logout'
            ? 'You’ll need your mobile number and password to sign in again.'
            : confirm === 'delete'
              ? 'KDC+ operations will close your agent account. This can’t be undone.'
              : 'All bookings and notifications go back to the original sample data.'
        }
        confirmLabel={confirm === 'logout' ? 'Log out' : confirm === 'delete' ? 'Request deletion' : 'Reset'}
        onConfirm={onConfirm}
        onCancel={() => setConfirm(null)}
      />
    </Screen>
  );
}

/** "3d ago", or "just now". */
const ago = (at: string) => {
  const r = relativeTime(at);
  return !r || r === 'just now' ? 'just now' : `${r} ago`;
};

const SKILLS: Record<AgentService, { label: string; Icon: typeof Package }> = {
  sample_collection: { label: 'Home sample collection', Icon: TestTubes },
  medicine_delivery: { label: 'Medicine delivery', Icon: Package },
};

/* ============================================================ History */

export function HistoryScreen() {
  const { data: me } = useFocusFetch(() => Profile.get());
  // Past collections stay reachable after operations take the collection skill away; agents who
  // don't collect (now) open on deliveries.
  const asked = useParams<'history'>()?.tab ?? (me?.services && !me.services.includes('sample_collection') ? 'deliveries' : undefined);
  const { tab, setTab, both } = useWorkTab(me, asked, 0, 1);
  return (
    <>
      {tab === 'deliveries' ? <PastDeliveries both={both} onTab={setTab} /> : <PastBookings both={both} onTab={setTab} />}
    </>
  );
}

function WorkSwitch({ value, onTab }: { value: WorkTab; onTab: (t: WorkTab) => void }) {
  return (
    <Segmented
      className="mb-4"
      value={value}
      onChange={(id) => onTab(id as WorkTab)}
      options={[
        { id: 'collections', label: 'Collections' },
        { id: 'deliveries', label: 'Deliveries' },
      ]}
    />
  );
}

function PastDeliveries({ both, onTab }: { both: boolean; onTab: (t: WorkTab) => void }) {
  const nav = useNav();
  const { data, loading, error, refreshing, refresh, reload } = useFocusFetch(() => Deliveries.past());
  const { list, more, loadingMore, loadMore } = useMorePages(data, Deliveries.past, deliveryKey, HISTORY_PAGE);
  const delivered = list.filter((d) => d.status === 'DELIVERED').length;
  const other = list.length - delivered;

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <ScreenHeader title="History" subtitle="Past deliveries" />
      <Div className="px-4 pb-10 pt-4">
        {both ? <WorkSwitch value="deliveries" onTab={onTab} /> : null}
        <Div className="mb-4 flex-row gap-2.5">
          <Summary label="Total" value={list.length} tone="text-ink-900" />
          <Summary label="Delivered" value={delivered} tone="text-vital-700" />
          <Summary label="Returned / other" value={other} tone="text-ink-600" />
        </Div>
        {loading ? (
          <Div className="gap-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[200px] w-full" rounded={18} />)}</Div>
        ) : error ? (
          <StateBlock icon={<X className="h-[26px] w-[26px]" strokeWidth={2.2} />} tone="critical" title="Couldn’t load history" body={error} primary={<Button size="md" onClick={() => reload('initial')}>Try again</Button>} />
        ) : list.length === 0 ? (
          <StateBlock icon={<Package className="h-[26px] w-[26px]" strokeWidth={2} />} tone="brand" title="No past deliveries yet" body="Delivered and returned orders appear here." />
        ) : (
          <Grid
            items={list}
            keyOf={(d) => d.code}
            render={(d) => <DeliveryCard delivery={d} variant="past" onOpen={() => nav.navigate('delivery-details', { params: { code: d.code } })} />}
          />
        )}
        {!loading && !error && more ? <LoadMore loading={loadingMore} onPress={loadMore} /> : null}
      </Div>
    </Screen>
  );
}

function PastBookings({ both, onTab }: { both: boolean; onTab: (t: WorkTab) => void }) {
  const nav = useNav();
  const { data, loading, error, refreshing, refresh, reload } = useFocusFetch(() => Bookings.past());
  const first = useMemo(() => (data ? (extractList(data) as Booking[]) : null), [data]);
  const { list, more, loadingMore, loadMore } = useMorePages(first, Bookings.past, bookingKey, HISTORY_PAGE);
  const completed = list.filter((b: any) => ['COMPLETED', 'PAID'].includes(normaliseStatus(b.booking_status))).length;
  const rejected = list.filter((b: any) => normaliseStatus(b.booking_status) === 'REJECTED').length;

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <ScreenHeader title="History" subtitle="Past bookings" />
      <Div className="px-4 pb-10 pt-4">
        {both ? <WorkSwitch value="collections" onTab={onTab} /> : null}
        <Div className="mb-4 flex-row gap-2.5">
          <Summary label="Total" value={list.length} tone="text-ink-900" />
          <Summary label="Completed" value={completed} tone="text-vital-700" />
          {/* Live: a booking the agent rejects goes back to operations for another agent, so it isn't in their history; cancelled ones (shown as rejected) are. */}
          <Summary label={LIVE ? 'Cancelled' : 'Rejected'} value={rejected} tone="text-critical-600" />
        </Div>
        {loading ? (
          <Div className="gap-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[200px] w-full" rounded={18} />)}</Div>
        ) : error ? (
          <StateBlock icon={<X className="h-[26px] w-[26px]" strokeWidth={2.2} />} tone="critical" title="Couldn’t load history" body={error} primary={<Button size="md" onClick={() => reload('initial')}>Try again</Button>} />
        ) : list.length === 0 ? (
          <StateBlock icon={<ClipboardCheck className="h-[26px] w-[26px]" strokeWidth={2} />} tone="brand" title="No past bookings yet" body={LIVE ? 'Completed and cancelled bookings appear here.' : 'Completed and rejected bookings appear here.'} />
        ) : (
          <Grid
            items={list}
            keyOf={(b: any) => String(b.id)}
            render={(b: any) => <BookingCard booking={b} variant="past" onOpen={() => nav.navigate('booking-details', { params: { bookingId: b.booking_id } })} />}
          />
        )}
        {!loading && !error && more ? <LoadMore loading={loadingMore} onPress={loadMore} /> : null}
      </Div>
    </Screen>
  );
}

const deliveryKey = (d: Delivery) => d.code;
const bookingKey = (b: Booking) => String(b.id);

/** Older history, a page at a time. */
function LoadMore({ loading, onPress }: { loading: boolean; onPress: () => void }) {
  return (
    <Div className="mt-4">
      <Button variant="secondary" size="md" loading={loading} onClick={onPress}>
        Load older
      </Button>
    </Div>
  );
}

function Summary({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <Card elevation="tile" className="flex-1 !p-3.5">
      <P className="text-caption text-ink-500">{label}</P>
      <P className={`mt-1 font-display text-[22px] font-extrabold tabular-nums ${tone}`}>{value}</P>
    </Card>
  );
}

/* ====================================================== Notifications */

const pick = (o: any, keys: string[]) => keys.map((k) => o?.[k]).find((v) => v !== undefined && v !== null && v !== '');

/** Field names vary across the API; normalise them (spec 9.4). */
function normaliseNotification(raw: any): AgentNotification {
  const read = pick(raw, ['read_flag', 'is_read', 'read_at']);
  return {
    id: Number(raw.id),
    type: String(raw.type ?? raw.data?.type ?? ''),
    title: String(pick(raw, ['title', 'heading', 'subject']) ?? 'KDC+ Agent'),
    message: String(pick(raw, ['message', 'body', 'description', 'content']) ?? ''),
    image: pick(raw, ['image', 'image_url']),
    booking_id: raw.booking_id ?? raw.data?.booking_id,
    delivery_code: raw.delivery_code,
    ticket_code: raw.ticket_code,
    target: raw.target ?? raw.data?.type,
    read_flag: read === 1 || read === true || (typeof read === 'string' && read !== '0') ? 1 : 0,
    created_at: String(pick(raw, ['created_at', 'date']) ?? ''),
  };
}

function iconFor(type: string) {
  const t = type.toUpperCase();
  if (t.includes('DELIVERY')) return { Icon: Package, bg: 'bg-brand-50', fg: 'text-brand-600' };
  if (t.startsWith('BOOK')) return { Icon: CalendarDays, bg: 'bg-brand-50', fg: 'text-brand-600' };
  if (t.startsWith('PAY')) return { Icon: CreditCard, bg: 'bg-vital-50', fg: 'text-vital-600' };
  if (t.includes('REPORT') || t.includes('TEST')) return { Icon: FlaskConical, bg: 'bg-caution-50', fg: 'text-caution-700' };
  if (t.includes('BROADCAST')) return { Icon: Megaphone, bg: 'bg-ink-50', fg: 'text-ink-700' };
  if (t.includes('SUPPORT')) return { Icon: Headphones, bg: 'bg-brand-50', fg: 'text-brand-600' };
  return { Icon: Bell, bg: 'bg-ink-50', fg: 'text-ink-600' };
}

export function NotificationsScreen() {
  const [items, setItems] = useState<AgentNotification[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(true);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const fetching = useRef(false);

  const load = useCallback(async () => {
    setState((s) => (s === 'ready' ? s : 'loading'));
    const r = await Notifications.page(1);
    // Opening the inbox reads nothing: the badge follows the server's count.
    syncUnread();
    if (r.code !== 0) {
      setState('error');
      return;
    }
    const list = extractList(r.data).map(normaliseNotification);
    setItems(list);
    setPage(1);
    setMore(hasMorePages(r.data, list.length, 20));
    setState('ready');
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // A push while the inbox is open: show it.
  const focused = useIsFocused();
  useOnPush(() => {
    if (focused) load();
  });

  const open = (n: AgentNotification) => {
    if (n.read_flag !== 1) {
      setItems((cur) => cur.map((c) => (c.id === n.id ? { ...c, read_flag: 1 } : c)));
      markOpened(n.id);
    }
    openFromPush(n);
  };

  const [markingAll, setMarkingAll] = useState(false);
  const markAll = async () => {
    setMarkingAll(true);
    const r = await Notifications.readAll();
    setMarkingAll(false);
    if (r.code !== 0) return showToast(r.message || 'Couldn’t mark them read', 'critical');
    setItems((cur) => cur.map((c) => ({ ...c, read_flag: 1 })));
    useSession.getState().setUnread(r.data?.unread ?? 0);
  };
  const anyUnread = items.some((n) => n.read_flag !== 1);

  const loadMore = async () => {
    if (!more || fetching.current || state !== 'ready') return;
    fetching.current = true;
    setLoadingMore(true);
    const r = await Notifications.page(page + 1);
    fetching.current = false;
    setLoadingMore(false);
    if (r.code !== 0) return;
    const list = extractList(r.data).map(normaliseNotification);
    setItems((cur) => [...cur, ...list.filter((n) => !cur.some((c) => c.id === n.id))]);
    setPage(page + 1);
    setMore(hasMorePages(r.data, list.length, 20));
  };

  return (
    <Screen onEndReached={loadMore} onRefresh={load}>
      <ScreenHeader
        title="Notifications"
        right={
          anyUnread ? (
            <Btn onPress={markingAll ? undefined : markAll} accessibilityLabel="Mark all read" className="tap rounded-chip px-3 py-1.5">
              <Span className={`text-body-sm font-semibold ${markingAll ? 'text-ink-300' : 'text-brand-700'}`}>Mark all read</Span>
            </Btn>
          ) : undefined
        }
      />
      <Div className="mx-auto w-full max-w-[720px] px-4 pb-10 pt-3">
        {state === 'loading' ? (
          <Div className="gap-2.5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-[76px] w-full" rounded={16} />)}</Div>
        ) : state === 'error' ? (
          <Div className="mt-8">
            <StateBlock icon={<CircleAlert className="h-[26px] w-[26px]" strokeWidth={2.1} />} tone="critical" title="Couldn’t load notifications" body="Check your connection and try again." primary={<Button size="md" onClick={load}>Retry</Button>} />
          </Div>
        ) : items.length === 0 ? (
          <Div className="mt-8">
            <StateBlock icon={<Inbox className="h-[26px] w-[26px]" strokeWidth={2} />} tone="brand" title="You’re all caught up" body="Booking alerts and messages from KDC+ appear here." />
          </Div>
        ) : (
          <Div className="gap-2.5">
            {items.map((n) => {
              const { Icon, bg, fg } = iconFor(n.type);
              const unread = n.read_flag !== 1;
              return (
                <Btn
                  key={n.id}
                  onPress={() => open(n)}
                  className={`tap flex-row items-start gap-3 rounded-tile p-3.5 text-left ${unread ? 'bg-brand-50/70' : 'bg-white shadow-tile'}`}
                >
                  <Span className={`flex-col h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[11px] ${bg}`}>
                    <Icon className={`h-[18px] w-[18px] ${fg}`} strokeWidth={2.2} />
                  </Span>
                  <Div className="min-w-0 flex-1">
                    <Div className="flex-row items-start justify-between gap-3">
                      <P className={`min-w-0 flex-1 text-body ${unread ? 'font-bold' : 'font-semibold'} text-ink-900`}>{n.title}</P>
                      <Span className="shrink-0 text-caption text-ink-400">{relativeTime(n.created_at)}</Span>
                    </Div>
                    <P className="mt-0.5 text-body-sm leading-[19px] text-ink-500">{n.message}</P>
                  </Div>
                  {unread && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#0068C8', marginTop: 6 }} />}
                </Btn>
              );
            })}
            {loadingMore && (
              <Div className="py-3">
                <Loader size="sm" accessibilityLabel="Loading more" />
              </Div>
            )}
            {!more && items.length > 20 && <P className="py-3 text-center text-caption text-ink-400">That’s everything</P>}
          </Div>
        )}
      </Div>
    </Screen>
  );
}

/* =========================================================== Need Help */

const SUBJECTS = ['Booking issue', 'Delivery issue', 'Payment problem', 'Test results', 'App not working', 'Other'];

/** The server's subject length (support tickets). */
export const SUBJECT_MIN = 4;

export function HelpScreen() {
  const nav = useNav();
  const bookingRef = useParams<'help'>()?.bookingRef;
  const [subject, setSubject] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ subject?: string; reason?: string }>({});
  const [sending, setSending] = useState(false);
  const cols = useColumns();

  const submit = async () => {
    const e: typeof errors = {};
    if (!subject.trim()) e.subject = 'Choose or type a subject';
    else if (subject.trim().length < SUBJECT_MIN) e.subject = `Type at least ${SUBJECT_MIN} characters`;
    if (reason.trim().length < 10) e.reason = 'Describe the issue in at least 10 characters';
    setErrors(e);
    if (e.subject || e.reason) return;
    setSending(true);
    const r = await Help.request(subject.trim(), reason.trim(), bookingRef);
    setSending(false);
    if (r.code === 0) {
      showToast('We’ve received your request', 'success');
      // Replies arrive on the request: show it in the agent's list.
      nav.navigate('tickets', { replace: true });
    } else showToast(r.message || 'Couldn’t send your request', 'critical');
  };

  return (
    <Screen padBottom={false}>
      <ScreenHeader title="Get Help" subtitle={bookingRef} />
      <Div className="mx-auto w-full max-w-[680px] gap-5 px-4 pb-[140px] pt-4">
        <Card elevation="tile">
          <Div className="flex-row items-center gap-3">
            <Span className="flex-col h-[42px] w-[42px] items-center justify-center rounded-full bg-brand-50">
              <Headphones className="h-[20px] w-[20px] text-brand-600" strokeWidth={2.1} />
            </Span>
            <Div className="min-w-0 flex-1">
              <P className="text-body font-semibold text-ink-900">KDC+ field operations</P>
              <P className="text-body-sm text-ink-500">Average response time is under 24 hours.</P>
            </Div>
          </Div>
        </Card>

        <Div>
          <P className="text-body-sm font-semibold text-ink-600">What’s it about?</P>
          <Div className="mt-2.5 flex-row flex-wrap gap-2">
            {SUBJECTS.map((s) => {
              const on = subject === s;
              return (
                <Btn
                  key={s}
                  onPress={() => {
                    setSubject(s);
                    setErrors((x) => ({ ...x, subject: undefined }));
                  }}
                  className={`tap rounded-chip px-3.5 py-2 ${on ? 'bg-brand-600' : 'bg-white ring-1 ring-inset ring-ink-200'}`}
                  style={cols > 1 ? undefined : undefined}
                >
                  <Span className={`text-body-sm font-semibold ${on ? 'text-white' : 'text-ink-700'}`}>{s}</Span>
                </Btn>
              );
            })}
          </Div>
          <TextField
            value={subject}
            maxLength={80}
            onChangeText={(v: string) => {
              setSubject(v.slice(0, 80));
              setErrors((x) => ({ ...x, subject: undefined }));
            }}
            placeholder="Or type a subject"
            className={`mt-3 h-[52px] w-full rounded-ctl bg-white px-4 text-body-lg text-ink-900 placeholder:text-ink-300 ring-1 ring-inset ${errors.subject ? 'ring-critical-600' : 'ring-ink-200'}`}
          />
          {errors.subject && <P className="mt-1.5 text-caption text-critical-600">{errors.subject}</P>}
        </Div>

        <Div>
          <Div className="flex-row items-center justify-between">
            <P className="text-body-sm font-semibold text-ink-600">Describe the issue</P>
            <P className={`text-caption tabular-nums ${reason.length > 500 ? 'text-critical-600' : 'text-ink-400'}`}>{reason.length}/500</P>
          </Div>
          <TextField
            multiline
            value={reason}
            maxLength={500}
            onChangeText={(v: string) => {
              setReason(v.slice(0, 500));
              setErrors((x) => ({ ...x, reason: undefined }));
            }}
            placeholder="Booking ID, what happened and what you’ve tried"
            className={`mt-2 min-h-[150px] w-full rounded-ctl bg-white px-4 py-3 text-body-lg text-ink-900 placeholder:text-ink-300 ring-1 ring-inset ${errors.reason ? 'ring-critical-600' : 'ring-ink-200'}`}
          />
          {errors.reason && <P className="mt-1.5 text-caption text-critical-600">{errors.reason}</P>}
        </Div>
      </Div>
      <StickyBar>
        <Button loading={sending} icon={<Send className="h-[17px] w-[17px] text-white" strokeWidth={2.2} />} onClick={submit}>
          Send request
        </Button>
      </StickyBar>
    </Screen>
  );
}

/* ===================================================== My requests */

const TICKET_TONE: Record<string, 'brand' | 'success' | 'caution' | 'neutral'> = { open: 'brand', in_progress: 'brand', waiting: 'caution', resolved: 'success', closed: 'neutral' };

export function TicketsScreen() {
  const nav = useNav();
  const { data, loading, error, refreshing, refresh, reload } = useFocusFetch(() => Help.tickets(1));
  // A reply or status change (support_ticket push): the list updates.
  useOnPush(reload);
  const list = data?.data ?? [];
  return (
    <Screen onRefresh={refresh} refreshing={refreshing} padBottom={false}>
      <ScreenHeader title="My requests" subtitle="Support requests and replies" />
      <Div className="mx-auto w-full max-w-[720px] gap-2.5 px-4 pb-[140px] pt-3">
        {loading ? (
          [0, 1, 2].map((i) => <Skeleton key={i} className="h-[76px] w-full" rounded={16} />)
        ) : error ? (
          <StateBlock icon={<X className="h-[26px] w-[26px]" strokeWidth={2.2} />} tone="critical" title="Couldn’t load your requests" body={error} primary={<Button size="md" onClick={() => reload('initial')}>Try again</Button>} />
        ) : list.length === 0 ? (
          <Div className="mt-8">
            <StateBlock icon={<Inbox className="h-[26px] w-[26px]" strokeWidth={2} />} tone="brand" title="No requests yet" body="Requests you raise from Get Help, and KDC+ Support’s replies, appear here." />
          </Div>
        ) : (
          list.map((t) => (
            <Btn key={t.id} onPress={() => nav.navigate('ticket', { params: { code: t.id } })} className="tap w-full rounded-tile bg-white p-3.5 text-left shadow-tile">
              <Div className="flex-row items-start justify-between gap-3">
                <P className="min-w-0 flex-1 text-body font-semibold text-ink-900">{t.subject}</P>
                <StatusBadge tone={TICKET_TONE[t.status] ?? 'neutral'}>{t.statusText}</StatusBadge>
              </Div>
              <P className="mt-1 text-caption text-ink-400">
                {t.id} · updated {relativeTime(String(t.updated)) || '—'}
              </P>
            </Btn>
          ))
        )}
      </Div>
      <StickyBar>
        <Button icon={<Plus className="h-[17px] w-[17px] text-white" strokeWidth={2.4} />} onClick={() => nav.navigate('help')}>
          New request
        </Button>
      </StickyBar>
    </Screen>
  );
}

export function TicketScreen() {
  const nav = useNav();
  const { code } = useParams<'ticket'>();
  const { data: t, setData, loading, error, refreshing, refresh, reload } = useFocusFetch(() => Help.ticket(code));
  useOnPush(reload);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const closed = t?.status === 'closed';

  const send = async () => {
    if (!text.trim() || sending) return;
    setSending(true);
    const r = await Help.reply(code, text);
    setSending(false);
    if (r.code === 0 && r.data) {
      setData(r.data as TicketDetail);
      setText('');
    } else showToast(r.message || 'Couldn’t send your reply', 'critical');
  };

  return (
    <Screen onRefresh={refresh} refreshing={refreshing} padBottom={false}>
      <ScreenHeader title={t?.subject ?? 'Support request'} subtitle={code} />
      <Div className="mx-auto w-full max-w-[720px] gap-3 px-4 pb-[200px] pt-3">
        {loading ? (
          [0, 1].map((i) => <Skeleton key={i} className="h-[90px] w-full" rounded={16} />)
        ) : error || !t ? (
          <StateBlock icon={<X className="h-[26px] w-[26px]" strokeWidth={2.2} />} tone="critical" title="Couldn’t load this request" body={error ?? ''} primary={<Button size="md" onClick={() => reload('initial')}>Try again</Button>} />
        ) : (
          <>
            <Div className="flex-row items-center gap-2">
              <StatusBadge tone={TICKET_TONE[t.status] ?? 'neutral'}>{t.statusText}</StatusBadge>
              <P className="text-caption text-ink-400">{t.category}</P>
            </Div>
            {t.thread.map((m) => {
              const mine = m.from === 'requester';
              return (
                <Div key={m.id} className={`max-w-[88%] rounded-tile p-3.5 ${mine ? 'self-end bg-brand-50' : 'self-start bg-white shadow-tile'}`}>
                  <Div className="flex-row items-center justify-between gap-3">
                    <P className="text-caption font-semibold text-ink-600">{mine ? 'You' : m.name || 'KDC+ Support'}</P>
                    <Span className="text-caption text-ink-400">{relativeTime(String(m.at))}</Span>
                  </Div>
                  <P className="mt-1 text-body leading-[21px] text-ink-900">{m.text}</P>
                </Div>
              );
            })}
          </>
        )}
      </Div>
      {t ? (
        <StickyBar>
          {closed ? (
            <Div className="gap-2">
              <P className="text-center text-body-sm text-ink-500">This request is closed. Raise a new one if you still need help.</P>
              <Button variant="secondary" onClick={() => nav.navigate('help')}>New request</Button>
            </Div>
          ) : (
            <Div className="gap-2">
              <TextField
                multiline
                value={text}
                maxLength={2000}
                onChangeText={(v: string) => setText(v.slice(0, 2000))}
                placeholder={t.status === 'resolved' ? 'Reply to reopen this request' : 'Write a reply'}
                className="min-h-[52px] w-full rounded-ctl bg-white px-4 py-3 text-body-lg text-ink-900 placeholder:text-ink-300 ring-1 ring-inset ring-ink-200"
              />
              <Button loading={sending} disabled={!text.trim()} icon={<Send className="h-[17px] w-[17px] text-white" strokeWidth={2.2} />} onClick={send}>
                Send reply
              </Button>
            </Div>
          )}
        </StickyBar>
      ) : null}
    </Screen>
  );
}

/* ============================================================== Policy */

export function PolicyScreen() {
  const { path, title } = useParams<'policy'>();
  const { data, loading, error, reload } = useFocusFetch(() => Cms.page(path));
  const page = data?.data;
  return (
    <Screen>
      <ScreenHeader title={title} />
      <Div className="mx-auto w-full max-w-[720px] px-5 pb-10 pt-4">
        {loading ? (
          <Div className="gap-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[90px] w-full" rounded={14} />)}</Div>
        ) : error || !page ? (
          <StateBlock icon={<X className="h-[26px] w-[26px]" strokeWidth={2.2} />} tone="critical" title="Couldn’t load this page" body={error ?? ''} primary={<Button size="md" onClick={() => reload('initial')}>Try again</Button>} />
        ) : (
          <>
            <P className="font-display text-[26px] font-extrabold tracking-[-0.5px] text-ink-900">{page.title}</P>
            <P className="mt-1 text-body-sm text-ink-400">Last updated {page.updated}</P>
            <Div className="mt-5 gap-5">
              {page.sections.map((s) => (
                <Div key={s.heading}>
                  <P className="text-title-sm text-ink-900">{s.heading}</P>
                  <P className="mt-1.5 text-body leading-[23px] text-ink-600">{s.body}</P>
                </Div>
              ))}
            </Div>
          </>
        )}
      </Div>
    </Screen>
  );
}

