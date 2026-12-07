/**
 * "Unable to collect": after setting off (on the way, or at the door), the agent can't finish the
 * visit. The booking goes back to KDC+ operations with the reason, and leaves the agent's list.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Div, P, TextAreaField } from '../primitives/index';
import { Button } from '../ui/Button';
import { ModalSheet } from '../ui/Feedback';
import { RadioRow } from '../ui/Inputs';
import { Bookings } from '../../api/endpoints';
import { UNABLE_REASONS, unableReason } from '../../domain/rules';
import type { Booking } from '../../domain/types';
import { showToast } from '../../store/toast';

export function UnableSheet({ booking, onClose, onDone }: { booking: Booking | null; onClose: () => void; onDone: () => void }) {
  const [preset, setPreset] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  useEffect(() => {
    if (booking) {
      setPreset(null);
      setNote('');
      setError(null);
    }
  }, [booking]);

  const submit = async () => {
    if (!booking || sending.current) return;
    const r = unableReason(preset, note);
    if ('problem' in r) return setError(r.problem);
    sending.current = true;
    setBusy(true);
    const res = await Bookings.unable(booking.id, r.reason).finally(() => {
      sending.current = false;
    });
    setBusy(false);
    if (res.code !== 0) return setError(res.message || 'Couldn’t send this to operations. Try again.');
    showToast('Booking returned to KDC+ operations', 'success');
    onDone();
  };

  return (
    <ModalSheet
      visible={Boolean(booking)}
      onClose={busy ? () => undefined : onClose}
      title="Unable to collect"
      subtitle={booking ? `${booking.booking_id} · KDC+ operations will reassign it` : undefined}
      footer={
        <Button variant="danger" loading={busy} disabled={!preset} onClick={submit}>
          Send to operations
        </Button>
      }
    >
      <Div className="gap-2.5 pb-2">
        {UNABLE_REASONS.map((r) => (
          <RadioRow
            key={r}
            selected={preset === r}
            title={r}
            onClick={() => {
              setPreset(r);
              setError(null);
            }}
          />
        ))}
        <Div className="mt-1.5 gap-[7px]">
          <P className="text-body-sm font-semibold text-ink-600">Details{preset === 'Other' ? ' (required)' : ' (optional)'}</P>
          <TextAreaField
            value={note}
            onChangeText={(v: string) => {
              setNote(v);
              setError(null);
            }}
            maxLength={250}
            placeholder="What happened"
            className="min-h-[84px] w-full rounded-ctl bg-white px-4 py-3 text-body text-ink-900 placeholder:text-ink-300 ring-1 ring-inset ring-ink-200"
          />
        </Div>
        {error ? <P className="text-caption text-critical-600">{error}</P> : null}
      </Div>
    </ModalSheet>
  );
}
