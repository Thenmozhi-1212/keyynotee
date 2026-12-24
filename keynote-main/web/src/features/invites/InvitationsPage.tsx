// Invitations: send about 130 to seat 100. Replies by group, the waitlist, the message schedule
// and the four templates. Sending is a server job: one copy per guest, sent in the background.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Message, MessageStatus } from '@keynote/shared/types';
import { useEvent, useGuests, useResource, useAction, patchCached } from '../../api/queries';
import { promoteFromWaitlist } from '../../api/guests';
import { sendMessage, setMessageStatus } from '../../api/messages';
import { ApiFailure } from '../../api/client';
import { pathOf } from '../../app/nav';
import { replyFunnel, tLabel } from '@keynote/shared/rules';
import { addDays, fmtDate } from '@keynote/shared/dates';
import { pct } from '@keynote/shared/format';
import { GROUPS, GROUP_KEYS, MESSAGE_STATUSES } from '@keynote/shared/constants';
import { PageHead } from '../../components/PageHead';
import { Button } from '../../components/Button';
import { GroupDot } from '../../components/Pill';
import { Bar } from '../../components/Bars';
import { Table } from '../../components/Table';
import { Modal } from '../../components/Modal';
import { Empty, Loading, Note } from '../../components/Note';
import { copyText } from '../guests/GuestModals';

export default function InvitationsPage() {
  const nav = useNavigate();
  const { data: ev } = useEvent();
  const { data: guests } = useGuests();
  const { data: messages = [] } = useResource('messages');
  const { data: templates = [] } = useResource('templates');
  const [override, setOverride] = useState<{ id: string; text: string } | null>(null);
  const promote = useAction((v: { id: string; override?: boolean }) => promoteFromWaitlist(v.id, v.override), {
    touches: ['guests'],
    done: (g) => g.name + ' confirmed',
    handles: ['group_full'],
  });
  const msg = useAction((v: { id: string; status: MessageStatus }) => setMessageStatus(v.id, v.status), {
    touches: ['messages'],
    optimistic: (qc, v) => patchCached<Message>(qc, 'messages', (m) => m.id === v.id, { status: v.status }),
  });
  const send = useAction((v: { id: string; again: boolean }) => sendMessage(v.id, v.again), {
    touches: ['messages'],
    done: (r) => `${r.queued} messages queued`,
  });
  if (!ev || !guests) return <Loading />;

  const first = (guests[0]?.name ?? 'Guest').split(' ')[0];
  const fill = (t: string) => t.replace('{name}', first).replace('{date}', fmtDate(ev.date)).replace('{link}', 'w2f.app/rsvp');
  const wl = guests.filter((g) => g.reply === 'waitlist');
  const confirm = (id: string) =>
    promote.mutate(
      { id },
      { onError: (e) => e instanceof ApiFailure && e.code === 'group_full' && setOverride({ id, text: e.message }) },
    );

  return (
    <>
      <PageHead
        title="Invitations"
        sub="Send about 130 invitations to seat 100. Replies update the guest list and seating."
        actions={
          <Button icon="users" onClick={() => nav(pathOf('guests'))}>
            Guest list
          </Button>
        }
      />
      <div className="grid g2">
        <div className="card">
          <div className="ch">
            <h2>Replies by group</h2>
          </div>
          {GROUP_KEYS.map((k) => {
            const b = replyFunnel(k, guests);
            const tot = b.invited;
            return (
              <div style={{ padding: '8px 0' }} key={k}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span>
                    <GroupDot zone={k} /> {GROUPS[k].label}
                  </span>
                  <span className="num muted">
                    {tot} invited, goal {GROUPS[k].target}
                  </span>
                </div>
                <Bar
                  thick
                  style={{ marginTop: 5 }}
                  parts={[
                    [pct(b.confirmed, tot), 'fill-good'],
                    [pct(b.waitlist, tot), 'fill-info'],
                    [pct(b.pending, tot), 'fill-warn'],
                    [pct(b.declined, tot), 'fill-bad', { opacity: 0.7 }],
                  ]}
                />
                <div className="xs muted" style={{ marginTop: 3 }}>
                  {b.confirmed} confirmed · {b.waitlist} waitlist · {b.pending} waiting · {b.declined} declined
                </div>
              </div>
            );
          })}
          <div className="legend" style={{ marginTop: 8 }}>
            <span><i className="gdot" style={{ background: 'var(--good)' }} />Confirmed</span>
            <span><i className="gdot" style={{ background: 'var(--info)' }} />Waitlist</span>
            <span><i className="gdot" style={{ background: 'var(--warn)' }} />Waiting</span>
            <span><i className="gdot" style={{ background: 'var(--bad)' }} />Declined</span>
          </div>
        </div>
        <div className="card">
          <div className="ch">
            <h2>Waitlist</h2>
            <span className="small muted">{wl.length} waiting</span>
          </div>
          {wl.length ? (
            <div className="list">
              {wl.map((g) => {
                const full = replyFunnel(g.group, guests).confirmed >= GROUPS[g.group].target;
                return (
                  <div className="li" key={g.id}>
                    <GroupDot zone={g.group} />
                    <div className="grow">
                      <div>{g.name}</div>
                      <div className="small muted">
                        {GROUPS[g.group].short} · {full ? 'group is full' : 'seat available'}
                      </div>
                    </div>
                    <Button size="sm" busy={promote.isPending && promote.variables?.id === g.id} onClick={() => confirm(g.id)}>
                      Confirm
                    </Button>
                  </div>
                );
              })}
            </div>
          ) : (
            <Empty>Nobody on the waitlist.</Empty>
          )}
          <p className="small muted" style={{ marginTop: 8 }}>
            Invitation numbers assume about 75% of influencers, 70% of business people and 90% of interns and friends turn up. Adjust after the first RSVP count.
          </p>
        </div>
      </div>
      <div className="card">
        <div className="ch">
          <h2>Message schedule</h2>
        </div>
        <Table
          flat
          head={
            <>
              <th>Message</th>
              <th>Goes to</th>
              <th>When</th>
              <th>Status</th>
              <th>Sending</th>
            </>
          }
        >
          {messages.map((c) => (
            <tr key={c.id}>
              <td className="cellmain">{c.name}</td>
              <td>{c.to}</td>
              <td className="nw">
                <span className="num">{fmtDate(addDays(ev.date, -c.daysBefore))}</span> <span className="cellsub">{c.daysBefore === 0 ? 'event day' : tLabel(c.daysBefore)}</span>
              </td>
              <td>
                <select className="sel" aria-label="Status" value={c.status} onChange={(e) => msg.mutate({ id: c.id, status: e.target.value as MessageStatus })}>
                  {MESSAGE_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </td>
              <td className="nw">
                {c.log ? (
                  <span className="small">
                    {c.log.sent} sent{c.log.queued ? `, ${c.log.queued} waiting` : ''}{c.log.failed ? `, ${c.log.failed} failed` : ''}{c.log.skipped ? `, ${c.log.skipped} skipped` : ''}{' '}
                    <Button size="sm" busy={send.isPending && send.variables?.id === c.id} onClick={() => window.confirm(`Send "${c.name}" to everyone again?`) && send.mutate({ id: c.id, again: true })}>
                      Send again
                    </Button>
                  </span>
                ) : (
                  <Button size="sm" busy={send.isPending && send.variables?.id === c.id} onClick={() => window.confirm(`Send "${c.name}" to: ${c.to}?`) && send.mutate({ id: c.id, again: false })}>
                    Send
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
        <Note style={{ marginTop: 10 }}>
          <span>Messages go out between 8 AM and 9 PM, never twice to the same guest unless you choose Send again, and never to a guest marked do-not-contact. Messages go by WhatsApp once its keys are set on the server; until then a test sender records them without sending.</span>
        </Note>
      </div>
      <div className="grid g2">
        {templates.map((t) => (
          <div className="card" key={t.key}>
            <div className="ch">
              <h2>{t.label}</h2>
              <Button size="sm" icon="copy" onClick={() => copyText(t.body.replace('{date}', fmtDate(ev.date)))}>
                Copy
              </Button>
            </div>
            <p className="small" style={{ background: 'var(--surface2)', border: '1px solid var(--line)', borderRadius: 10, padding: 10, whiteSpace: 'pre-wrap' }}>
              {fill(t.body)}
            </p>
          </div>
        ))}
      </div>
      {override && (
        <Modal
          title="Group is full"
          label="Producer override"
          onClose={() => setOverride(null)}
          footer={
            <>
              <Button onClick={() => setOverride(null)}>Cancel</Button>
              <Button variant="primary" busy={promote.isPending} onClick={() => promote.mutate({ id: override.id, override: true }, { onSuccess: () => setOverride(null) })}>
                Confirm anyway
              </Button>
            </>
          }
        >
          <div className="mb">
            <Note tone="warn" icon="alert">
              <span>{override.text} Confirming takes a seat from the buffer. Only the event producer should approve this.</span>
            </Note>
          </div>
        </Modal>
      )}
    </>
  );
}
