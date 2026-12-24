// People and vendors: team and volunteers, vendors, and the call sheet.
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import type { TeamMember, Vendor, VendorStatus } from '@keynote/shared/types';
import { VENDOR_STATUSES } from '@keynote/shared/types';
import { useEvent, useTeam, useDivisions, useResource, useAction, patchCached } from '../../api/queries';
import { createMember, toggleArrived } from '../../api/team';
import { saveVendor, setVendorStatus, type VendorInput } from '../../api/vendors';
import { bookByDate } from '@keynote/shared/rules';
import { fmtDate, fmtHHMM, fmtTime } from '@keynote/shared/dates';
import { inr, initials } from '@keynote/shared/format';
import { zodResolver } from '../../lib/forms';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { Search } from '../../components/Search';
import { Tabs } from '../../components/Tabs';
import { Pill } from '../../components/Pill';
import { Table } from '../../components/Table';
import { Modal } from '../../components/Modal';
import { Field } from '../../components/Field';
import { Loading, Note } from '../../components/Note';
import { useUi } from '../../app/store';

const LeadPill = ({ t }: { t: TeamMember }) => (t.isLead ? <Pill tone="info" noDot>Lead</Pill> : t.isDeputy ? <Pill tone="plain" noDot>Deputy</Pill> : null);

const personSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name'),
  divisionId: z.string().min(1),
  kind: z.enum(['BINI', 'Intern', 'Vendor']),
  role: z.string(),
  phone: z.string(),
});
type PersonForm = z.infer<typeof personSchema>;

function AddPersonModal({ onClose }: { onClose: () => void }) {
  const { data: divisions = [] } = useDivisions();
  const { register, handleSubmit, formState } = useForm<PersonForm>({ resolver: zodResolver(personSchema), defaultValues: { name: '', divisionId: 'lead', kind: 'BINI', role: '', phone: '' } });
  const save = useAction((v: PersonForm) => createMember(v), { touches: ['team'], done: 'Person added' });
  const submit = handleSubmit((v) => save.mutate(v, { onSuccess: onClose }));
  return (
    <Modal
      title="Add person"
      label="Add person"
      onClose={onClose}
      focusFirstField
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} onClick={submit}>
            Add person
          </Button>
        </>
      }
    >
      <form className="mb" onSubmit={submit} noValidate>
        <div className="formgrid">
          <Field id="ap_name" label="Name" wide error={formState.errors.name?.message}>
            <input id="ap_name" {...register('name')} />
          </Field>
          <Field id="ap_div" label="Division">
            <select id="ap_div" {...register('divisionId')}>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="ap_kind" label="Type">
            <select id="ap_kind" {...register('kind')}>
              <option>BINI</option>
              <option>Intern</option>
              <option>Vendor</option>
            </select>
          </Field>
          <Field id="ap_role" label="Role">
            <input id="ap_role" {...register('role')} />
          </Field>
          <Field id="ap_phone" label="Phone">
            <input id="ap_phone" placeholder="+91" inputMode="tel" {...register('phone')} />
          </Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

const vendorSchema = z.object({
  category: z.string().trim().min(1, 'Enter a category'),
  name: z.string(),
  contact: z.string(),
  quote: z.string().refine((s) => s === '' || Number(s) >= 0, 'A quote cannot be negative'),
  daysBefore: z.coerce.number<number>().int('Whole days only'),
  notes: z.string(),
});
type VendorForm = z.infer<typeof vendorSchema>;

function VendorModal({ vendor, onClose }: { vendor: Vendor | null; onClose: () => void }) {
  const v = vendor;
  const { register, handleSubmit, formState } = useForm<VendorForm>({
    resolver: zodResolver(vendorSchema),
    defaultValues: { category: v?.category ?? '', name: v?.name ?? '', contact: v?.contact ?? '', quote: v?.quote == null ? '' : String(v.quote), daysBefore: v?.daysBefore ?? 14, notes: v?.notes ?? '' },
  });
  const save = useAction((x: VendorInput) => saveVendor(v?.id ?? null, x), { touches: ['vendors'], done: 'Vendor saved' });
  const submit = handleSubmit((f) =>
    save.mutate({ category: f.category, name: f.name || 'To be shortlisted', contact: f.contact, quote: f.quote === '' ? null : Number(f.quote), daysBefore: f.daysBefore, notes: f.notes }, { onSuccess: onClose }),
  );
  const e = formState.errors;
  return (
    <Modal
      title={v ? 'Edit vendor' : 'Add vendor'}
      label="Vendor"
      onClose={onClose}
      focusFirstField
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} onClick={submit}>
            Save
          </Button>
        </>
      }
    >
      <form className="mb" onSubmit={submit} noValidate>
        <div className="formgrid">
          <Field id="av_cat" label="Category" error={e.category?.message}>
            <input id="av_cat" {...register('category')} />
          </Field>
          <Field id="av_name" label="Vendor name">
            <input id="av_name" {...register('name')} />
          </Field>
          <Field id="av_contact" label="Contact number">
            <input id="av_contact" placeholder="+91" inputMode="tel" {...register('contact')} />
          </Field>
          <Field id="av_quote" label="Quote (Rs)" error={e.quote?.message}>
            <input id="av_quote" type="number" min="0" {...register('quote')} />
          </Field>
          <Field id="av_due" label="Book by (days before event)" error={e.daysBefore?.message}>
            <input id="av_due" type="number" {...register('daysBefore')} />
          </Field>
          <Field id="av_notes" label="Notes" wide>
            <input id="av_notes" {...register('notes')} />
          </Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function PeoplePage() {
  const { data: ev } = useEvent();
  const { data: team } = useTeam();
  const { data: divisions = [] } = useDivisions();
  // Vendor quotes are budget: only the founder and producer see them, and only they change the team list.
  const role = useUi((s) => s.role);
  const planner = role === 'founder' || role === 'producer';
  const { data: vendors = [] } = useResource('vendors', planner);
  const [tab, setTab] = useState<'team' | 'vendors' | 'call'>('team');
  const [q, setQ] = useState('');
  const [div, setDiv] = useState('all');
  const [adding, setAdding] = useState(false);
  const [vendorOpen, setVendorOpen] = useState<Vendor | null | 'new'>(null);
  const arrive = useAction((id: string) => toggleArrived(id), { touches: ['team'] });
  const vstatus = useAction((v: { id: string; status: VendorStatus }) => setVendorStatus(v.id, v.status), {
    touches: ['vendors'],
    optimistic: (qc, v) => patchCached<Vendor>(qc, 'vendors', (x) => x.id === v.id, { status: v.status }),
  });
  if (!ev || !team) return <Loading />;

  const divName = (id: string) => divisions.find((d) => d.id === id)?.name ?? id;
  const arrived = team.filter((t) => t.arrivedAt).length;
  let body;
  if (tab === 'team') {
    let l = team;
    if (div !== 'all') l = l.filter((t) => t.divisionId === div);
    if (q) {
      const s = q.toLowerCase();
      l = l.filter((t) => (t.name + t.role + t.phone).toLowerCase().includes(s));
    }
    body = (
      <>
        <div className="tools">
          <Search label="Search team" placeholder="Search name, role or phone" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="sel" aria-label="Division" value={div} onChange={(e) => setDiv(e.target.value)}>
            <option value="all">All divisions</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          {planner && (
            <Button variant="primary" icon="plus" style={{ marginLeft: 'auto' }} onClick={() => setAdding(true)}>
              Add person
            </Button>
          )}
        </div>
        <Table
          head={
            <>
              <th>Name</th>
              <th>Division and role</th>
              <th>Type</th>
              <th>Phone</th>
              <th>Call time</th>
              <th>Arrived</th>
            </>
          }
        >
          {l.map((t) => (
            <tr key={t.id}>
              <td className="nw">
                <span className="cellmain">{t.name}</span> <LeadPill t={t} />
              </td>
              <td>
                <div>{divName(t.divisionId)}</div>
                <div className="cellsub">{t.role}</div>
              </td>
              <td>{t.kind}</td>
              <td className="nw mono">{t.phone}</td>
              <td className="num nw">{fmtHHMM(t.callTime)}</td>
              <td className="nw">
                {t.arrivedAt ? (
                  <>
                    <Pill tone="good">{fmtTime(t.arrivedAt)}</Pill>{' '}
                    {planner && (
                      <Button size="sm" busy={arrive.isPending && arrive.variables === t.id} onClick={() => arrive.mutate(t.id)}>
                        Undo
                      </Button>
                    )}
                  </>
                ) : !planner ? (
                  <span className="muted small">Not yet</span>
                ) : (
                  <Button size="sm" busy={arrive.isPending && arrive.variables === t.id} onClick={() => arrive.mutate(t.id)}>
                    Mark arrived
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </>
    );
  } else if (tab === 'vendors') {
    const quoted = vendors.reduce((a, v) => a + (v.quote || 0), 0);
    const toQuote = vendors.filter((v) => v.quote == null).length;
    body = (
      <>
        <Kpis>
          <Kpi label="Vendor lines" value={vendors.length} />
          <Kpi label="Booked or confirmed" value={vendors.filter((v) => ['Booked', 'Advance paid', 'Confirmed on site'].includes(v.status)).length} />
          <Kpi label="Still to quote" value={toQuote} tone={toQuote ? 'warn' : ''} />
          <Kpi label="Quoted so far" value={inr(quoted || null)} />
        </Kpis>
        <div className="tools">
          <Button variant="primary" icon="plus" style={{ marginLeft: 'auto' }} onClick={() => setVendorOpen('new')}>
            Add vendor
          </Button>
        </div>
        <Table
          head={
            <>
              <th>Category</th>
              <th>Vendor and contact</th>
              <th>Status</th>
              <th className="r">Quote</th>
              <th>Book by</th>
              <th>Notes</th>
            </>
          }
        >
          {vendors.map((v) => (
            <tr key={v.id}>
              <td className="cellmain nw">{v.category}</td>
              <td>
                <a href="#" onClick={(e) => { e.preventDefault(); setVendorOpen(v); }} style={{ color: 'inherit' }}>
                  <div className="cellmain">{v.name}</div>
                </a>
                <div className="cellsub mono">{v.contact || 'No contact yet'}</div>
              </td>
              <td>
                <select className="sel" aria-label="Status" value={v.status} onChange={(e) => vstatus.mutate({ id: v.id, status: e.target.value as VendorStatus })}>
                  {VENDOR_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </td>
              <td className="r num nw">{inr(v.quote)}</td>
              <td className="nw num">
                {fmtDate(bookByDate(ev.date, v))}
                <div className="cellsub">T-{v.daysBefore}</div>
              </td>
              <td className="small muted" style={{ maxWidth: 320 }}>
                {v.notes}
              </td>
            </tr>
          ))}
        </Table>
      </>
    );
  } else {
    body = (
      <>
        <Note tone="brand">
          <span>The one-page call sheet: every division, its lead and deputy, phone numbers and arrival times. The producer downloads the printable copy from Setup.</span>
        </Note>
        <div className="grid g2">
          {divisions.map((d) => (
            <div className="card" key={d.id}>
              <div className="ch">
                <h2>{d.name}</h2>
                <span className="chip">Call {fmtHHMM(d.callTime)}</span>
              </div>
              <div className="list">
                {team
                  .filter((t) => t.divisionId === d.id)
                  .map((t) => (
                    <div className="li" key={t.id}>
                      <span className="avatar">{initials(t.name)}</span>
                      <div className="grow">
                        <div>
                          {t.name} <LeadPill t={t} />
                        </div>
                        <div className="small muted">{t.role}</div>
                      </div>
                      <span className="mono small">{t.phone}</span>
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <>
      <PageHead
        title="People and vendors"
        sub={`Team, volunteers, vendors and the call sheet. ${team.length} people in ${divisions.length} divisions.`}
        actions={
          <span className="chip">
            {arrived} of {team.length} arrived
          </span>
        }
      />
      <Tabs value={tab} onChange={(k) => { setTab(k); setQ(''); }} items={planner ? [['team', 'Team and volunteers'], ['vendors', 'Vendors'], ['call', 'Call sheet']] : [['team', 'Team and volunteers'], ['call', 'Call sheet']]} />
      {body}
      {adding && <AddPersonModal onClose={() => setAdding(false)} />}
      {vendorOpen && <VendorModal vendor={vendorOpen === 'new' ? null : vendorOpen} onClose={() => setVendorOpen(null)} />}
    </>
  );
}
