// Budget: planned and paid per line. Left to pay = planned minus paid. A line with no quote
// shows "To quote" and counts as still open. Numbers use the Indian format.
import { useState, useEffect } from 'react';
import type { BudgetLine } from '@keynote/shared/types';
import { useGuests, useResource, useAction, patchCached } from '../../api/queries';
import { updateBudgetLine } from '../../api/vendors';
import { budgetLeft, budgetPerGuest } from '@keynote/shared/rules';
import { inr, num } from '@keynote/shared/format';
import { PageHead } from '../../components/PageHead';
import { Kpi, Kpis } from '../../components/Kpi';
import { Table } from '../../components/Table';
import { Loading, Note } from '../../components/Note';
import { useUi } from '../../app/store';

/** A number box that saves when the person leaves it (or presses Enter). */
function AmountInput({ value, placeholder, label, onSave, disabled }: { value: number | null; placeholder: string; label: string; onSave: (v: number | null) => void; disabled?: boolean }) {
  const [v, setV] = useState(value == null ? '' : String(value));
  useEffect(() => setV(value == null ? '' : String(value)), [value]);
  const commit = () => {
    const next = v.trim() === '' ? null : Math.max(0, Math.round(Number(v)));
    if (next !== value && !Number.isNaN(next)) onSave(next);
  };
  return (
    <input
      className="input s num"
      style={{ width: 120, textAlign: 'right' }}
      type="number"
      min="0"
      inputMode="numeric"
      value={v}
      placeholder={placeholder}
      aria-label={label}
      disabled={disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

export default function BudgetPage() {
  const { data: lines } = useResource('budget');
  const { data: guests = [] } = useGuests();
  // The producer reads the budget; only the founder changes it.
  const canEdit = useUi((s) => s.role) === 'founder';
  const upd = useAction((v: { id: string; patch: Partial<Pick<BudgetLine, 'planned' | 'paid'>> }) => updateBudgetLine(v.id, v.patch), {
    touches: ['budget'],
    optimistic: (qc, v) => patchCached<BudgetLine>(qc, 'budget', (b) => b.id === v.id, v.patch),
  });
  if (!lines) return <Loading />;

  const plan = lines.reduce((a, b) => a + (b.planned || 0), 0);
  const paid = lines.reduce((a, b) => a + (b.paid || 0), 0);
  const open = lines.filter((b) => b.planned == null).length;
  const confirmed = guests.filter((g) => g.reply === 'confirmed').length;
  const over = lines.filter((b) => b.planned != null && (b.paid ?? 0) > b.planned);

  return (
    <>
      <PageHead title="Budget" sub="Planned and paid amounts per line. Only the hamper line has an estimate so far; the rest wait for vendor quotes." />
      <Kpis>
        <Kpi label="Planned so far" value={inr(plan || null)} hint={open + ' lines still to quote'} tone={open ? 'warn' : ''} />
        <Kpi label="Paid" value={inr(paid || null)} />
        <Kpi label="Left to pay" value={inr(plan - paid)} />
        <Kpi label="Per confirmed guest" value={inr(budgetPerGuest(plan, confirmed))} hint="on the amounts known so far" />
      </Kpis>
      <Table
        head={
          <>
            <th>Line</th>
            <th className="r">Planned (Rs)</th>
            <th className="r">Paid (Rs)</th>
            <th className="r">Left (Rs)</th>
            <th>Note</th>
          </>
        }
      >
        {lines.map((b) => (
          <tr key={b.id}>
            <td className="cellmain">{b.category}</td>
            <td className="r">
              <AmountInput disabled={!canEdit} value={b.planned} placeholder="To quote" label="Planned" onSave={(v) => upd.mutate({ id: b.id, patch: { planned: v } })} />
            </td>
            <td className="r">
              <AmountInput disabled={!canEdit} value={b.paid} placeholder="0" label="Paid" onSave={(v) => upd.mutate({ id: b.id, patch: { paid: v } })} />
            </td>
            <td className="r num">{b.planned == null ? '-' : num(budgetLeft(b))}</td>
            <td className="small muted">{b.note}</td>
          </tr>
        ))}
        <tr>
          <td>
            <b>Total</b>
          </td>
          <td className="r num">
            <b>{num(plan)}</b>
          </td>
          <td className="r num">
            <b>{num(paid)}</b>
          </td>
          <td className="r num">
            <b>{num(plan - paid)}</b>
          </td>
          <td />
        </tr>
      </Table>
      {over.length > 0 && (
        <Note tone="bad" icon="alert">
          <span>Paid is above planned on: {over.map((b) => b.category).join(', ')}.</span>
        </Note>
      )}
      <Note tone="warn" icon="alert">
        <span>The hamper figure is a rough planning estimate from the event plan, not a quote. Get real quotes before you commit.</span>
      </Note>
    </>
  );
}
