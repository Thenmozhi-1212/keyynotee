// Issues: anything that goes wrong on the day, with who owns it. Log it in ten seconds from any phone.
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import type { Issue, IssueStatus } from '@keynote/shared/types';
import { useEvent, useIssues, useDivisions, useAction, patchCached } from '../../api/queries';
import { createIssue } from '../../api/issues';
import { setIssueStatus } from '../../api/issues';
import { useNow } from '../../app/useNow';
import { useUi } from '../../app/store';
import { fmtDate, fmtTime, istParts } from '@keynote/shared/dates';
import { ISSUE_AREAS, ISSUE_STATUSES } from '@keynote/shared/constants';
import { zodResolver } from '../../lib/forms';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { StatusPill } from '../../components/Pill';
import { Table } from '../../components/Table';
import { Modal } from '../../components/Modal';
import { Field } from '../../components/Field';
import { Empty, Loading } from '../../components/Note';

const issueSchema = z.object({
  text: z.string().trim().min(1, 'Describe the issue'),
  area: z.string(),
  severity: z.enum(['Low', 'Medium', 'High', 'Critical']),
  owner: z.string().min(1),
});
type IssueForm = z.infer<typeof issueSchema>;

function LogIssueModal({ onClose }: { onClose: () => void }) {
  const { data: divisions = [] } = useDivisions();
  const { register, handleSubmit, formState } = useForm<IssueForm>({
    resolver: zodResolver(issueSchema),
    defaultValues: { text: '', area: 'Registration', severity: 'Medium', owner: divisions[0]?.name ?? 'Event leadership' },
  });
  const save = useAction((v: IssueForm) => createIssue(v), { touches: ['issues'], done: 'Issue logged' });
  const submit = handleSubmit((v) => save.mutate(v, { onSuccess: onClose }));
  return (
    <Modal
      title="Log issue"
      label="Log issue"
      onClose={onClose}
      focusFirstField
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} onClick={submit}>
            Log issue
          </Button>
        </>
      }
    >
      <form className="mb" onSubmit={submit} noValidate>
        <div className="formgrid">
          <Field id="is_text" label="What happened" wide error={formState.errors.text?.message}>
            <input id="is_text" {...register('text')} />
          </Field>
          <Field id="is_area" label="Area">
            <select id="is_area" {...register('area')}>
              {ISSUE_AREAS.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </Field>
          <Field id="is_sev" label="Severity">
            <select id="is_sev" {...register('severity')}>
              <option>Low</option>
              <option>Medium</option>
              <option>High</option>
              <option>Critical</option>
            </select>
          </Field>
          <Field id="is_owner" label="Owner" wide>
            <select id="is_owner" {...register('owner')}>
              {divisions.map((d) => (
                <option key={d.id}>{d.name}</option>
              ))}
            </select>
          </Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function IssuesPage() {
  const now = useNow();
  const simOn = useUi((s) => s.sim.on);
  const { data: ev } = useEvent();
  const { data: issues } = useIssues();
  const [adding, setAdding] = useState(false);
  const status = useAction((v: { id: string; status: IssueStatus }) => setIssueStatus(v.id, v.status), {
    touches: ['issues'],
    optimistic: (qc, v) => patchCached<Issue>(qc, 'issues', (i) => i.id === v.id, { status: v.status }),
  });
  if (!issues || !ev) return <Loading />;

  const open = issues.filter((i) => i.status !== 'Resolved');
  const high = open.filter((i) => i.severity === 'High' || i.severity === 'Critical');
  // on the day (or in rehearsal) show the time; before it, the date
  const when = (i: Issue) => {
    if (!i.createdAt) return 'Sample';
    const day = istParts(new Date(i.createdAt)).ymd;
    return simOn || now.date === ev.date || day === ev.date ? fmtTime(i.createdAt) : fmtDate(day);
  };

  return (
    <>
      <PageHead
        title="Issues"
        sub="Anything that goes wrong on the day, with who owns it. Log it in ten seconds from any phone."
        actions={
          <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
            Log issue
          </Button>
        }
      />
      <Kpis>
        <Kpi label="Open" value={open.length} tone={open.length ? 'warn' : ''} />
        <Kpi label="High or critical" value={high.length} tone={high.length ? 'bad' : ''} />
        <Kpi label="Resolved" value={issues.length - open.length} />
      </Kpis>
      {issues.length ? (
        <Table
          head={
            <>
              <th>When</th>
              <th>Issue</th>
              <th>Area</th>
              <th>Severity</th>
              <th>Owner</th>
              <th>Status</th>
            </>
          }
        >
          {issues.map((i) => (
            <tr key={i.id}>
              <td className="nw small muted">{when(i)}</td>
              <td>
                <div className="cellmain">{i.text}</div>
                {i.note && <div className="cellsub">{i.note}</div>}
              </td>
              <td>{i.area}</td>
              <td>
                <StatusPill status={i.severity} />
              </td>
              <td>{i.owner}</td>
              <td>
                <select className="sel" aria-label="Status" value={i.status} onChange={(e) => status.mutate({ id: i.id, status: e.target.value as IssueStatus })}>
                  {ISSUE_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <Empty>No issues logged. Use Log issue to add the first one.</Empty>
      )}
      {adding && <LogIssueModal onClose={() => setAdding(false)} />}
    </>
  );
}
