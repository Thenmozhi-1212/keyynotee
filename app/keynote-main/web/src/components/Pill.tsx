import type { ReactNode } from 'react';
import type { GroupKey, ZoneKey } from '@keynote/shared/types';

type Tone = 'good' | 'warn' | 'bad' | 'info' | 'plain';

// A pill always shows a word, never colour alone.
const TONE: Record<string, Tone> = {
  Done: 'good', Confirmed: 'good', confirmed: 'good', Resolved: 'good', Booked: 'good', 'Advance paid': 'good', 'Confirmed on site': 'good',
  Ready: 'good', Tested: 'good', Packed: 'good', 'On site': 'good', 'Backed up': 'good', Sent: 'good', Returned: 'good',
  Formatted: 'info', 'In progress': 'info', Quoted: 'info', waitlist: 'info', Loaded: 'info',
  'Quote awaited': 'warn', pending: 'warn', Draft: 'warn', Medium: 'warn',
  Open: 'bad', Blocked: 'bad', declined: 'bad', High: 'bad', Critical: 'bad',
};
export const toneOf = (status: string): Tone => TONE[status] ?? 'plain';

export function Pill({ tone, children, noDot }: { tone: Tone; children: ReactNode; noDot?: boolean }) {
  return <span className={'pill ' + tone + (noDot ? ' plain' : '')}>{children}</span>;
}

/** Pill for any status word, coloured by the shared map. */
export const StatusPill = ({ status }: { status: string }) => <Pill tone={toneOf(status)}>{status}</Pill>;

/** The small coloured square for a guest group or seat zone. */
export const GroupDot = ({ zone }: { zone: GroupKey | ZoneKey }) => <span className={'gdot ' + zone} />;
