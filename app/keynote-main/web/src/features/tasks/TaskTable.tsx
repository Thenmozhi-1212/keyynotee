import type { Task, TaskStatus } from '@keynote/shared/types';
import { useDivisions, useEvent, useTeam, useAction, patchCached } from '../../api/queries';
import { setTaskStatus } from '../../api/tasks';
import { dueDate, isOverdue, tLabel } from '@keynote/shared/rules';
import { fmtDate } from '@keynote/shared/dates';
import { TASK_STATUSES } from '@keynote/shared/constants';
import { Table } from '../../components/Table';
import { Empty } from '../../components/Note';
import { StatusPill } from '../../components/Pill';
import { useNow } from '../../app/useNow';

export function useTaskStatusAction() {
  return useAction((v: { id: string; status: TaskStatus; reason?: string }) => setTaskStatus(v.id, v.status, v.reason), {
    touches: ['tasks'],
    optimistic: (qc, v) => patchCached<Task>(qc, 'tasks', (t) => t.id === v.id, { status: v.status }),
  });
}

export function TaskStatusSelect({ task, compact }: { task: Task; compact?: boolean }) {
  const act = useTaskStatusAction();
  return (
    <select
      className="sel"
      style={compact ? { padding: '3px 6px', fontSize: 12 } : undefined}
      aria-label={compact ? 'Move' : 'Status'}
      value={task.status}
      onChange={(e) => {
        const status = e.target.value as TaskStatus;
        // A blocked task needs a reason, so the producer knows who to chase.
        const reason = status === 'Blocked' ? window.prompt('What is blocking this task?', task.blockedReason ?? '')?.trim() : undefined;
        if (status === 'Blocked' && !reason) return;
        act.mutate({ id: task.id, status, reason });
      }}
    >
      {TASK_STATUSES.map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  );
}

/** Task, division and owner, due date with T-label, status. Compact = read-only status, no priority. */
export function TaskTable({ tasks, compact }: { tasks: Task[]; compact?: boolean }) {
  const { data: ev } = useEvent();
  const { data: divisions = [] } = useDivisions();
  const { data: team = [] } = useTeam();
  const now = useNow();
  if (!ev) return null;
  if (!tasks.length) return <Empty>No tasks match.</Empty>;
  const divName = (id: string) => divisions.find((d) => d.id === id)?.name ?? id;
  return (
    <Table
      head={
        <>
          <th>Task</th>
          <th>Division</th>
          <th>Due</th>
          <th>Status</th>
          {!compact && <th>Priority</th>}
        </>
      }
    >
      {tasks.map((t) => {
        const own = team.find((m) => m.id === t.ownerId);
        return (
          <tr key={t.id}>
            <td>
              <div className="cellmain">{t.title}</div>
              {t.status === 'Blocked' && t.blockedReason && t.blockedReason !== t.note && <div className="cellsub">Blocked: {t.blockedReason}</div>}
              {t.note && <div className="cellsub">{t.note}</div>}
            </td>
            <td className="nw">
              <div>{divName(t.divisionId)}</div>
              <div className="cellsub">{own ? own.name : 'Unassigned'}</div>
            </td>
            <td className="nw">
              <div className="num">{fmtDate(dueDate(ev.date, t))}</div>
              <div className="cellsub">
                {tLabel(t.daysBefore)}
                {isOverdue(ev.date, t, now.date) && (
                  <>
                    {' · '}
                    <b style={{ color: 'var(--bad)' }}>overdue</b>
                  </>
                )}
              </div>
            </td>
            <td className="nw">{compact ? <StatusPill status={t.status} /> : <TaskStatusSelect task={t} />}</td>
            {!compact && (
              <td>
                <StatusPill status={t.priority} />
              </td>
            )}
          </tr>
        );
      })}
    </Table>
  );
}
