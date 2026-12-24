// Who can sign in (founder only). Adding a person gives an invite link to send them; the link lets
// them set their own password once, within 3 days. A role change signs them out at once.
import { useState } from 'react';
import type { RoleKey } from '@keynote/shared/types';
import { ROLES, ROLE_KEYS } from '@keynote/shared/permissions';
import { fmtDate } from '@keynote/shared/dates';
import { useAction, useResource, useTeam } from '../../api/queries';
import { createAccount, newInviteLink, updateAccount, type Account, type Invite } from '../../api/users';
import { useUi } from '../../app/store';
import { Button } from '../../components/Button';
import { Field } from '../../components/Field';
import { Modal } from '../../components/Modal';
import { Note } from '../../components/Note';
import { Pill } from '../../components/Pill';
import { Table } from '../../components/Table';
import { copyText } from '../guests/GuestModals';

const linkOf = (i: Invite) => window.location.origin + i.invitePath;

function status(a: Account) {
  if (!a.isActive) return <Pill tone="plain">Switched off</Pill>;
  if (a.inviteExpired) return <Pill tone="bad">Link expired</Pill>;
  if (a.invitePending) return <Pill tone="warn">Link sent</Pill>;
  if (a.locked) return <Pill tone="bad">Locked 15 min</Pill>;
  return <Pill tone="good">Active</Pill>;
}

function LinkNote({ invite, name }: { invite: Invite; name: string }) {
  return (
    <Note tone="brand" style={{ marginTop: 10 }}>
      <span>
        Send this link to {name} (it works once, until {fmtDate(invite.expiresAt.slice(0, 10))}). It is shown only now.
        <br />
        <span className="mono small" style={{ wordBreak: 'break-all' }}>
          {linkOf(invite)}
        </span>{' '}
        <Button size="sm" icon="copy" onClick={() => copyText(linkOf(invite))}>
          Copy link
        </Button>
      </span>
    </Note>
  );
}

function AddAccountModal({ onClose }: { onClose: () => void }) {
  const { data: team = [] } = useTeam();
  const [f, setF] = useState({ name: '', email: '', role: 'volunteer' as RoleKey, teamMemberId: '' });
  const [made, setMade] = useState<(Invite & { name: string }) | null>(null);
  const add = useAction(() => createAccount({ ...f, teamMemberId: f.teamMemberId || null }), { touches: ['accounts'], done: 'Person added' });
  const pickPerson = (id: string) => {
    const t = team.find((x) => x.id === id);
    setF((v) => ({ ...v, teamMemberId: id, name: v.name || t?.name || '' }));
  };
  return (
    <Modal
      title="Add a person who can sign in"
      label="Add account"
      onClose={onClose}
      focusFirstField
      footer={
        made ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" busy={add.isPending} onClick={() => add.mutate(undefined, { onSuccess: (r) => setMade({ ...r, name: f.name }) })}>
              Add and make link
            </Button>
          </>
        )
      }
    >
      <div className="mb">
        {made ? (
          <LinkNote invite={made} name={made.name} />
        ) : (
          <div className="formgrid">
            <Field id="ac_team" label="On the team list as (optional)" wide>
              <select id="ac_team" value={f.teamMemberId} onChange={(e) => pickPerson(e.target.value)}>
                <option value="">Not on the team list</option>
                {team.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {t.role}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="ac_name" label="Name">
              <input id="ac_name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            </Field>
            <Field id="ac_email" label="Email">
              <input id="ac_email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            </Field>
            <Field id="ac_role" label="Role" wide>
              <select id="ac_role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as RoleKey })}>
                {ROLE_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {ROLES[k].label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function AccountsCard() {
  const me = useUi((s) => s.user);
  const { data: accounts = [] } = useResource('accounts');
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState<(Invite & { name: string }) | null>(null);
  const upd = useAction((v: { id: string; change: Parameters<typeof updateAccount>[1] }) => updateAccount(v.id, v.change), { touches: ['accounts'], done: 'Saved' });
  const invite = useAction((a: Account) => newInviteLink(a.id).then((i) => ({ ...i, name: a.name })), { touches: ['accounts'], done: () => null });

  return (
    <div className="card">
      <div className="ch">
        <h2>People who can sign in</h2>
        <Button size="sm" variant="primary" icon="plus" onClick={() => setAdding(true)}>
          Add person
        </Button>
      </div>
      <p className="small muted">There is no public sign-up. Add a person, send them the link, and they set their own password. Changing someone's role signs them out at once.</p>
      {link && <LinkNote invite={link} name={link.name} />}
      <Table
        flat
        head={
          <>
            <th>Person</th>
            <th>Role</th>
            <th>Status</th>
            <th />
          </>
        }
      >
        {accounts.map((a) => {
          const self = a.id === me?.id;
          return (
            <tr key={a.id}>
              <td>
                <div className="cellmain">{a.name}</div>
                <div className="cellsub">
                  {a.email}
                  {a.teamMemberName ? ` · ${a.teamMemberName}` : ''}
                </div>
              </td>
              <td>
                <select className="sel" aria-label={`Role of ${a.name}`} value={a.role} disabled={self} onChange={(e) => upd.mutate({ id: a.id, change: { role: e.target.value as RoleKey } })}>
                  {ROLE_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {ROLES[k].label}
                    </option>
                  ))}
                </select>
              </td>
              <td className="nw">{status(a)}</td>
              <td className="nw">
                {!self && (
                  <>
                    <Button size="sm" busy={invite.isPending && invite.variables?.id === a.id} onClick={() => invite.mutate(a, { onSuccess: setLink })} title="A new link to set a password. The old password stops working.">
                      New link
                    </Button>{' '}
                    <Button size="sm" onClick={() => upd.mutate({ id: a.id, change: { isActive: !a.isActive } })}>
                      {a.isActive ? 'Switch off' : 'Switch on'}
                    </Button>
                  </>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
      {adding && <AddAccountModal onClose={() => setAdding(false)} />}
    </div>
  );
}
