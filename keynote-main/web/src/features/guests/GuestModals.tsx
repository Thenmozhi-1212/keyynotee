// The guest card, the pass, and the add-guest form. Shared by Guests, Check-in and Seating.
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import type { Guest, Reply } from '@keynote/shared/types';
import { useEvent, useGuests, useResource, useAction, patchCached } from '../../api/queries';
import { createGuest, reissuePass, removeGuest, updateGuestNotes } from '../../api/guests';
import { GROUPS, GROUP_KEYS } from '@keynote/shared/constants';
import { fmtTime } from '@keynote/shared/dates';
import { zodResolver } from '../../lib/forms';
import { Modal } from '../../components/Modal';
import { Button } from '../../components/Button';
import { QrPass } from '../../components/QrPass';
import { Note } from '../../components/Note';
import { Field, Info } from '../../components/Field';
import { toast, useUi } from '../../app/store';

export function copyText(txt: string) {
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('Copied');
    } catch {
      toast('Select the text and copy it');
    }
    ta.remove();
  };
  try {
    navigator.clipboard.writeText(txt).then(() => toast('Copied'), fallback);
  } catch {
    fallback();
  }
}

export function PassModal({ guestId, onClose }: { guestId: string; onClose: () => void }) {
  const { data: guests = [] } = useGuests();
  const { data: ev } = useEvent();
  const g = guests.find((x) => x.id === guestId);
  const role = useUi((s) => s.role);
  const reissue = useAction((id: string) => reissuePass(id), { touches: ['guests'], done: 'New pass made. The old QR no longer works.' });
  if (!g || !ev) return null;
  return (
    <Modal
      title="Entry pass"
      label="Pass"
      onClose={onClose}
      footer={
        <>
          {(role === 'founder' || role === 'producer') && (
            <Button busy={reissue.isPending} onClick={() => reissue.mutate(g.id)} title="For a lost or shared pass: the old QR stops working">
              Reissue pass
            </Button>
          )}
          <Button icon="copy" onClick={() => copyText(g.passCode)}>
            Copy pass code
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="mb">
        <QrPass guest={g} event={ev} />
        <p className="small muted" style={{ textAlign: 'center' }}>
          The QR holds a signed code, not the guest's name or phone. If a pass is lost or shared, reissue it.
        </p>
      </div>
    </Modal>
  );
}

export function GuestModal({ guestId, onClose }: { guestId: string; onClose: () => void }) {
  const { data: guests = [] } = useGuests();
  const { data: ev } = useEvent();
  const { data: parking = [] } = useResource('parking');
  const g = guests.find((x) => x.id === guestId);
  const [notes, setNotes] = useState(g?.notes ?? '');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [password, setPassword] = useState('');
  const isFounder = useUi((s) => s.role) === 'founder';
  const saveNotes = useAction((v: { id: string; notes: string }) => updateGuestNotes(v.id, v.notes), {
    touches: ['guests'],
    optimistic: (qc, v) => patchCached<Guest>(qc, 'guests', (x) => x.id === v.id, { notes: v.notes }),
  });
  const remove = useAction((id: string) => removeGuest(id, password), { touches: ['guests', 'parking'], done: 'Guest removed' });

  // save notes shortly after typing stops
  useEffect(() => {
    if (!g || notes === (g.notes ?? '')) return;
    const t = setTimeout(() => saveNotes.mutate({ id: g.id, notes }), 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  if (!g || !ev) return null;
  const veh = g.vehicle ? (g.vehicle.type === '4W' ? 'Car' : 'Two-wheeler') + (g.vehicle.number ? ' · ' + g.vehicle.number : '') : 'No vehicle';
  const slot = parking.find((p) => p.ownerKind === 'guest' && p.ownerId === g.id);

  return (
    <Modal
      title={g.name}
      label="Guest"
      onClose={onClose}
      footer={
        <>
          {isFounder && confirmRemove && (
            <input type="password" aria-label="Your password, to confirm" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus style={{ maxWidth: 170 }} />
          )}
          {isFounder && (
            <Button
              variant="danger"
              busy={remove.isPending}
              onClick={() => (confirmRemove ? remove.mutate(g.id, { onSuccess: onClose }) : setConfirmRemove(true))}
            >
              {confirmRemove ? 'Remove guest' : 'Remove guest…'}
            </Button>
          )}
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="mb">
        {g.reply === 'confirmed' ? (
          <QrPass guest={g} event={ev} />
        ) : (
          <Note tone="warn">
            <span>The pass is created once the guest confirms.</span>
          </Note>
        )}
        <div className="formgrid">
          <Info label="Group">{GROUPS[g.group].label}</Info>
          <Info label="Role">{g.role || '-'}</Info>
          <Info label="Phone">
            <span className="mono">{g.phone}</span>
          </Info>
          <Info label="Instagram">{g.handle || '-'}</Info>
          <Info label="Diet">{g.diet}</Info>
          <Info label="Vehicle and parking">
            {veh}
            {slot ? ' · slot ' + slot.slot : ''}
          </Info>
          <Field id="gn" label="Notes" wide>
            <input id="gn" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Wheelchair seat, arriving late, etc." />
          </Field>
        </div>
        <div className="small muted">
          Check-in: {g.checkedInAt ? fmtTime(g.checkedInAt) : 'not yet'} · Snack: {g.snackServedAt ? fmtTime(g.snackServedAt) : 'not yet'} · Hamper:{' '}
          {g.hamper ? `${fmtTime(g.hamper.issuedAt)} by ${g.hamper.issuedBy}` : 'not yet'}
        </div>
      </div>
    </Modal>
  );
}

const guestSchema = z.object({
  name: z.string().trim().min(1, 'Enter the guest name'),
  group: z.enum(['inf', 'int', 'biz', 'fam']),
  role: z.string(),
  phone: z.string().trim().refine((p) => p === '' || /^\+?[\d\s-]{8,16}$/.test(p), 'Enter a phone number like +91 98765 43210'),
  handle: z.string(),
  diet: z.enum(['Veg', 'Non-veg', 'Jain']),
  reply: z.enum(['pending', 'confirmed', 'waitlist']),
});
type GuestForm = z.infer<typeof guestSchema>;

/** Add guest. A walk-in is added as a new confirmed guest with the note "Walk-in", never as a plus-one. */
export function AddGuestModal({ walkIn, onClose, onAdded }: { walkIn?: boolean; onClose: () => void; onAdded?: (g: Guest) => void }) {
  const { register, handleSubmit, formState } = useForm<GuestForm>({
    resolver: zodResolver(guestSchema),
    defaultValues: { name: '', group: 'inf', role: '', phone: '', handle: '', diet: 'Veg', reply: walkIn ? 'confirmed' : 'pending' },
  });
  const save = useAction((v: GuestForm) => createGuest({ ...v, reply: v.reply as Reply }, walkIn), { touches: ['guests'], done: 'Guest added' });
  const submit = handleSubmit((v) => save.mutate(v, { onSuccess: (g) => { onAdded?.(g); onClose(); } }));
  const e = formState.errors;
  return (
    <Modal
      title={walkIn ? 'Walk-in guest' : 'Add guest'}
      label="Add guest"
      onClose={onClose}
      focusFirstField
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} onClick={submit}>
            Add guest
          </Button>
        </>
      }
    >
      <form className="mb" onSubmit={submit} noValidate>
        {walkIn && (
          <Note>
            <span>Walk-ins are added as confirmed guests with the note "Walk-in". Once logins exist, this will ask for the producer's approval.</span>
          </Note>
        )}
        <div className="formgrid">
          <Field id="ag_name" label="Full name" wide error={e.name?.message}>
            <input id="ag_name" {...register('name')} />
          </Field>
          <Field id="ag_group" label="Group">
            <select id="ag_group" {...register('group')}>
              {GROUP_KEYS.map((k) => (
                <option key={k} value={k}>
                  {GROUPS[k].label}
                </option>
              ))}
            </select>
          </Field>
          <Field id="ag_role" label="Role">
            <input id="ag_role" placeholder="Food creator, owner, model" {...register('role')} />
          </Field>
          <Field id="ag_phone" label="Phone" error={e.phone?.message}>
            <input id="ag_phone" placeholder="+91" inputMode="tel" {...register('phone')} />
          </Field>
          <Field id="ag_handle" label="Instagram handle">
            <input id="ag_handle" placeholder="@" {...register('handle')} />
          </Field>
          <Field id="ag_diet" label="Diet">
            <select id="ag_diet" {...register('diet')}>
              <option>Veg</option>
              <option>Non-veg</option>
              <option>Jain</option>
            </select>
          </Field>
          {!walkIn && (
            <Field id="ag_rsvp" label="Reply">
              <select id="ag_rsvp" {...register('reply')}>
                <option value="pending">Pending</option>
                <option value="confirmed">Confirmed</option>
                <option value="waitlist">Waitlist</option>
              </select>
            </Field>
          )}
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
