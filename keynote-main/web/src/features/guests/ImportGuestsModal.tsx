// Import guests from a spreadsheet saved as CSV. The server checks every row first; if any row is
// wrong nothing is saved, and the rows to fix are listed. Pass codes are made by the server.
import { useState } from 'react';
import { useAction } from '../../api/queries';
import { post } from '../../api/client';
import { csvToGuests, GUEST_TEMPLATE } from '../../lib/csv';
import { Modal } from '../../components/Modal';
import { Button } from '../../components/Button';
import { Note } from '../../components/Note';

interface ImportResult { created: number; ready: number; problems: { row: number; message: string }[] }
const importGuests = (rows: Record<string, string>[], dryRun: boolean) => post<ImportResult>('/guests/import', { rows, dryRun });

export function ImportGuestsModal({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<Record<string, string>[] | null>(null);
  const [unknown, setUnknown] = useState<string[]>([]);
  const [check, setCheck] = useState<ImportResult | null>(null);
  const dry = useAction((r: Record<string, string>[]) => importGuests(r, true), { touches: [] });
  const save = useAction(() => importGuests(rows!, false), { touches: ['guests'], done: (r) => `${r.created} guests added` });

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const parsed = csvToGuests(await file.text());
    setRows(parsed.rows);
    setUnknown(parsed.unknownHeaders);
    setCheck(null);
    if (parsed.rows.length) dry.mutate(parsed.rows, { onSuccess: setCheck });
  };
  const ready = check && !check.problems.length && check.ready > 0;

  return (
    <Modal
      title="Import guests"
      label="Import guests"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready} busy={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: onClose })}>
            {ready ? `Add ${check.ready} guests` : 'Add guests'}
          </Button>
        </>
      }
    >
      <div className="mb">
        <p className="small">
          Save the spreadsheet as CSV. The first row holds the headings: <b>Name, Group, Role, Phone, Instagram, Diet, Reply</b>. Group is Influencer, Intern, Business or Friends. Pass codes are made by the server.{' '}
          <a href={'data:text/csv;charset=utf-8,' + encodeURIComponent(GUEST_TEMPLATE)} download="keynote-guest-template.csv">
            Download an example
          </a>
        </p>
        <input type="file" accept=".csv,text/csv" aria-label="Spreadsheet file (CSV)" onChange={(e) => pick(e.target.files?.[0])} style={{ marginTop: 10 }} />
        {rows && !rows.length && (
          <Note tone="bad" icon="alert" style={{ marginTop: 10 }}>
            <span>No guests found. Check that the first row holds the headings.</span>
          </Note>
        )}
        {unknown.length > 0 && (
          <Note tone="warn" icon="alert" style={{ marginTop: 10 }}>
            <span>These columns are ignored: {unknown.join(', ')}.</span>
          </Note>
        )}
        {dry.isPending && <p className="small muted">Checking {rows?.length} rows…</p>}
        {check && check.problems.length > 0 && (
          <Note tone="bad" icon="alert" style={{ marginTop: 10 }}>
            <span>
              Nothing is saved until these rows are fixed:
              <br />
              {check.problems.slice(0, 12).map((p) => (
                <span key={p.row} style={{ display: 'block' }}>
                  Row {p.row}: {p.message}
                </span>
              ))}
              {check.problems.length > 12 && <span>and {check.problems.length - 12} more</span>}
            </span>
          </Note>
        )}
        {ready && (
          <Note tone="brand" style={{ marginTop: 10 }}>
            <span>All {check.ready} rows look right.</span>
          </Note>
        )}
      </div>
    </Modal>
  );
}
