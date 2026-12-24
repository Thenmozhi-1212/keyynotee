// Setup (founder only): event details, exports, and the training-mode sample-data tools.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useEvent, useTasks, useAction } from '../../api/queries';
import { updateEvent } from '../../api/event';
import { fillDemoActivity, resetSampleData } from '../../api/training';
import { fileUrl } from '../../api/client';
import { useUi } from '../../app/store';
import { dayDiff, fmtDate } from '@keynote/shared/dates';
import { PageHead } from '../../components/PageHead';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { Field } from '../../components/Field';
import { CheckItem, Loading, Note } from '../../components/Note';
import { AccountsCard } from './AccountsCard';

const EXPORTS: [string, string][] = [
  ['Guest list (PDF)', '/exports/guests.pdf'],
  ['Seating chart (PDF)', '/exports/seating.pdf'],
  ['Call sheet (PDF)', '/exports/call-sheet.pdf'],
  ['Passes, 6 per page (PDF)', '/exports/passes.pdf'],
  ['After-event summary (PDF)', '/exports/summary.pdf'],
  ['Guest list (CSV)', '/exports/guests.csv'],
  ['Seating chart (CSV)', '/exports/seating.csv'],
  ['Call sheet (CSV)', '/exports/call-sheet.csv'],
  ['Hampers and snacks (CSV)', '/exports/hampers.csv'],
];
const STILL_TO_BUILD = [
  'WhatsApp needs the Business account keys and Meta-approved templates set on the server (see the API README); until then a test sender only writes to the log',
  'SMS and email senders (WhatsApp is built)',
];
const DECISIONS = [
  'Keep a printed guest list and seating chart at the gate as a backup, whatever the software does.',
  'Guest phone numbers are personal data. Collect them with a clear consent line and keep access limited to the producer and desk.',
  'Decide whether this becomes a module in Founders Desk or stays a separate tool.',
  'Agree who gets which role: founder, producer, desk, volunteer, vendor.',
  'Can a waitlisted guest be confirmed when their group is full? The screen asks for the producer\'s override.',
];

/** A text box that saves shortly after typing stops. */
function useDebouncedSave(value: string, current: string | undefined, save: (v: string) => void) {
  useEffect(() => {
    if (current === undefined || value === current) return;
    const t = setTimeout(() => save(value), 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
}

export default function SetupPage() {
  const qc = useQueryClient();
  const { data: ev } = useEvent();
  const { data: tasks = [] } = useTasks();
  const { training, sim } = useUi();
  const [name, setName] = useState('');
  const [venue, setVenue] = useState('');
  const [pendingDate, setPendingDate] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [password, setPassword] = useState('');
  useEffect(() => {
    if (ev) {
      setName(ev.name);
      setVenue(ev.venue);
    }
  }, [ev?.name, ev?.venue]); // eslint-disable-line react-hooks/exhaustive-deps

  const upd = useAction((p: Parameters<typeof updateEvent>[0]) => updateEvent(p), { touches: ['event'] });
  useDebouncedSave(name, ev?.name, (v) => v.trim() && upd.mutate({ name: v.trim() }));
  useDebouncedSave(venue, ev?.venue, (v) => v.trim() && upd.mutate({ venue: v.trim() }));
  const arrivals = useAction(() => fillDemoActivity(sim.on ? sim.min : 16 * 60 + 40), { touches: ['guests', 'team'], done: 'Arrivals simulated' });
  const reset = useAction(() => resetSampleData(password), {
    touches: [],
    done: 'Sample data reset',
  });
  if (!ev) return <Loading />;

  const moveDate = (d: string) =>
    upd.mutate({ date: d, password }, { onSuccess: () => { setPendingDate(null); setPassword(''); qc.invalidateQueries(); } });

  return (
    <>
      <PageHead title="Setup" sub="Event details, exports, and the sample data in training mode." />
      <div className="grid g2">
        <div className="card">
          <div className="ch">
            <h2>Event details</h2>
          </div>
          <div className="formgrid">
            <Field id="ev_name" label="Event name" wide>
              <input id="ev_name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field id="ev_date" label="Event date">
              <input id="ev_date" type="date" value={ev.date} onChange={(e) => e.target.value && e.target.value !== ev.date && setPendingDate(e.target.value)} />
            </Field>
            <Field id="ev_seats" label="Hall seats">
              <input id="ev_seats" type="number" value={ev.hallSeats} disabled />
            </Field>
            <Field id="ev_venue" label="Venue" wide>
              <input id="ev_venue" value={venue} onChange={(e) => setVenue(e.target.value)} />
            </Field>
          </div>
          <p className="small muted" style={{ marginTop: 8 }}>
            The date is a sample. Change it once Broadway confirms, and every due date moves with it. The seat map is the 120-seat layout and changes with Broadway's answer.
          </p>
        </div>
        <div className="card">
          <div className="ch">
            <h2>Sample data</h2>
          </div>
          <p className="small">
            <b>Training mode is {training ? 'on' : 'off'}.</b> It is set on the server (TRAINING_MODE) and shows Rehearse the day and the sample-data tools below. It must be off for the real event.
          </p>
          {training && (
            <p className="small" style={{ marginTop: 8 }}>
              All names, phone numbers, vehicle numbers and statuses here are made up so you can review the screens. Phone numbers start with 00000 on purpose.
            </p>
          )}
          {training ? (
            <div className="actions" style={{ marginTop: 10 }}>
              {confirmReset && (
                <input type="password" aria-label="Your password, to confirm the reset" placeholder="Your password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus style={{ maxWidth: 180 }} />
              )}
              <Button icon="users" busy={arrivals.isPending} onClick={() => arrivals.mutate()}>
                Simulate arrivals
              </Button>
              <Button
                variant="danger"
                icon="reset"
                busy={reset.isPending}
                onClick={() => {
                  if (!confirmReset) return setConfirmReset(true);
                  reset.mutate(undefined, { onSuccess: () => { setConfirmReset(false); setPassword(''); qc.invalidateQueries(); } });
                }}
              >
                {confirmReset ? 'Reset all sample data' : 'Reset all sample data…'}
              </Button>
            </div>
          ) : (
            <Note style={{ marginTop: 10 }}>
              <span>Sample-data tools and rehearsal are hidden. Every change here is real and seen by everyone.</span>
            </Note>
          )}
        </div>
      </div>
      <div className="grid g2">
        <div className="card">
          <div className="ch">
            <h2>Exports</h2>
          </div>
          <p className="small muted">Made by the server so everyone prints the same thing. Each download is logged. Print the guest list and seating chart the evening before and again 2 hours before doors open.</p>
          <div className="actions" style={{ marginTop: 10 }}>
            {EXPORTS.map(([label, path]) => (
              <a key={path} className="btn" href={fileUrl(path)} download>
                {label}
              </a>
            ))}
          </div>
          <div className="ch" style={{ marginTop: 16 }}>
            <h2>Still to build</h2>
          </div>
          <div className="list">
            {STILL_TO_BUILD.map((t) => (
              <CheckItem key={t} icon="info" color="var(--info)">
                {t}
              </CheckItem>
            ))}
          </div>
        </div>
        <div className="card">
          <div className="ch">
            <h2>Open decisions for the founder</h2>
          </div>
          <div className="list">
            {DECISIONS.map((t) => (
              <CheckItem key={t} icon="info" color="var(--info)">
                {t}
              </CheckItem>
            ))}
          </div>
        </div>
      </div>
      <AccountsCard />
      {pendingDate && (
        <Modal
          title="Change the event date?"
          label="Change the event date"
          onClose={() => setPendingDate(null)}
          footer={
            <>
              <Button onClick={() => setPendingDate(null)}>Cancel</Button>
              <Button variant="primary" busy={upd.isPending} onClick={() => moveDate(pendingDate)}>
                Change date
              </Button>
            </>
          }
        >
          <div className="mb">
            <p>
              Move the event from <b>{fmtDate(ev.date)}</b> to <b>{fmtDate(pendingDate)}</b>?
            </p>
            <Note tone="warn" icon="alert">
              <span>
                All {tasks.length} task due dates move by {Math.abs(dayDiff(pendingDate, ev.date))} {Math.abs(dayDiff(pendingDate, ev.date)) === 1 ? 'day' : 'days'}, because they are counted back from the event date. Vendor book-by dates, the message schedule and the run of show move too.
              </span>
            </Note>
            <Field id="ev_pw" label="Your password, to confirm" wide>
              <input id="ev_pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
