// Tasks: everything that must be arranged, with a division owner and a due date counted back
// from the event date. Two views: list (status is a dropdown) and board (a dropdown moves a card).
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useEvent, useTasks, useDivisions, useAction } from '../../api/queries';
import { createTask } from '../../api/tasks';
import { useNow } from '../../app/useNow';
import { AREAS, TASK_STATUSES } from '@keynote/shared/constants';
import { dueDate, isOverdue, tLabel } from '@keynote/shared/rules';
import { fmtDate } from '@keynote/shared/dates';
import { zodResolver } from '../../lib/forms';
import type { TaskStatus } from '@keynote/shared/types';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Button } from '../../components/Button';
import { Search } from '../../components/Search';
import { Segment } from '../../components/Tabs';
import { StatusPill } from '../../components/Pill';
import { Modal } from '../../components/Modal';
import { Field } from '../../components/Field';
import { Loading } from '../../components/Note';
import { TaskTable, TaskStatusSelect } from './TaskTable';

const taskSchema = z.object({
  title: z.string().trim().min(1, 'Enter the task first'),
  area: z.string().min(1),
  daysBefore: z.coerce.number<number>().int('Whole days only'),
  priority: z.enum(['High', 'Medium', 'Low']),
  note: z.string(),
});
type TaskForm = z.infer<typeof taskSchema>;

function AddTaskModal({ onClose }: { onClose: () => void }) {
  const { register, handleSubmit, formState } = useForm<TaskForm>({ resolver: zodResolver(taskSchema), defaultValues: { title: '', area: 'ven', daysBefore: 7, priority: 'Medium', note: '' } });
  const save = useAction((v: TaskForm) => createTask(v), { touches: ['tasks'], done: 'Task added' });
  const submit = handleSubmit((v) => save.mutate(v, { onSuccess: onClose }));
  return (
    <Modal
      title="Add task"
      label="Add task"
      onClose={onClose}
      focusFirstField
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={save.isPending} onClick={submit}>
            Add task
          </Button>
        </>
      }
    >
      <form className="mb" onSubmit={submit} noValidate>
        <div className="formgrid">
          <Field id="tk_title" label="Task" wide error={formState.errors.title?.message}>
            <input id="tk_title" {...register('title')} />
          </Field>
          <Field id="tk_area" label="Area">
            <select id="tk_area" {...register('area')}>
              {Object.entries(AREAS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field id="tk_t" label="Days before event" error={formState.errors.daysBefore?.message}>
            <input id="tk_t" type="number" {...register('daysBefore')} />
          </Field>
          <Field id="tk_pri" label="Priority">
            <select id="tk_pri" {...register('priority')}>
              <option>High</option>
              <option>Medium</option>
              <option>Low</option>
            </select>
          </Field>
          <Field id="tk_note" label="Note" wide>
            <input id="tk_note" {...register('note')} />
          </Field>
        </div>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

export default function TasksPage() {
  const now = useNow();
  const { data: ev } = useEvent();
  const { data: tasks } = useTasks();
  const { data: divisions = [] } = useDivisions();
  const [q, setQ] = useState('');
  const [area, setArea] = useState('all');
  const [div, setDiv] = useState('all');
  const [status, setStatus] = useState('all');
  const [view, setView] = useState<'list' | 'board'>('list');
  const [adding, setAdding] = useState(false);
  if (!ev || !tasks) return <Loading />;

  let list = tasks.slice().sort((a, b) => b.daysBefore - a.daysBefore);
  if (area !== 'all') list = list.filter((t) => t.area === area);
  if (status !== 'all') list = list.filter((t) => t.status === status);
  if (div !== 'all') list = list.filter((t) => t.divisionId === div);
  if (q) list = list.filter((t) => (t.title + (t.note ?? '')).toLowerCase().includes(q.toLowerCase()));
  const overdue = tasks.filter((t) => isOverdue(ev.date, t, now.date)).length;
  const divName = (id: string) => divisions.find((d) => d.id === id)?.name ?? id;

  return (
    <>
      <PageHead
        title="Tasks"
        sub="Everything that must be arranged, with a division owner and a due date counted back from the event date."
        actions={
          <Button variant="primary" icon="plus" onClick={() => setAdding(true)}>
            Add task
          </Button>
        }
      />
      <Kpis>
        {TASK_STATUSES.map((s) => {
          const c = tasks.filter((t) => t.status === s).length;
          return <Kpi key={s} label={s} value={c} tone={s === 'Blocked' && c ? 'bad' : ''} />;
        })}
        <Kpi label="Overdue" value={overdue} hint="past their due date" tone={overdue ? 'warn' : ''} />
      </Kpis>
      <div className="tools">
        <Search label="Search tasks" placeholder="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="sel" aria-label="Area" value={area} onChange={(e) => setArea(e.target.value)}>
          <option value="all">All areas</option>
          {Object.entries(AREAS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select className="sel" aria-label="Division" value={div} onChange={(e) => setDiv(e.target.value)}>
          <option value="all">All divisions</option>
          {divisions.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <select className="sel" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="all">All statuses</option>
          {TASK_STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <Segment style={{ marginLeft: 'auto' }} value={view} onChange={setView} items={[['list', 'List'], ['board', 'Board']]} />
      </div>
      {view === 'board' ? (
        <div className="board">
          {TASK_STATUSES.map((s: TaskStatus) => {
            const cards = list.filter((t) => t.status === s);
            return (
              <div className="col" key={s}>
                <h3>
                  <span>{s}</span>
                  <span className="muted">{cards.length}</span>
                </h3>
                {cards.slice(0, 40).map((t) => (
                  <div className="tcard" key={t.id}>
                    <div className="cellmain">{t.title}</div>
                    <div className="small muted">
                      {divName(t.divisionId)} · {tLabel(t.daysBefore)} · {fmtDate(dueDate(ev.date, t))}
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'space-between' }}>
                      <StatusPill status={t.priority} />
                      <TaskStatusSelect task={t} compact />
                    </div>
                  </div>
                ))}
                {cards.length > 40 && <div className="small muted">and {cards.length - 40} more, use filters</div>}
              </div>
            );
          })}
        </div>
      ) : (
        <TaskTable tasks={list} />
      )}
      {adding && <AddTaskModal onClose={() => setAdding(false)} />}
    </>
  );
}
