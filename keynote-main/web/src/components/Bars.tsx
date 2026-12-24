import type { ReactNode } from 'react';
import { pct } from '@keynote/shared/format';

/** A stacked bar: each part is [percent, fill class]. */
export function Bar({ parts, thick, style }: { parts: [number, string, React.CSSProperties?][]; thick?: boolean; style?: React.CSSProperties }) {
  return (
    <div className={'bar' + (thick ? ' thick' : '')} style={style}>
      {parts.map(([w, cls, st], i) => (
        <i key={i} className={cls} style={{ width: Math.max(0, w) + '%', ...st }} />
      ))}
    </div>
  );
}

/** Label, progress bar, "n / max". */
export function RowBar({ label, value, max, fill = 'fill-ink', text }: { label: ReactNode; value: number; max: number; fill?: string; text?: string }) {
  return (
    <div className="row-bar">
      <span>{label}</span>
      <Bar parts={[[Math.min(100, pct(value, max)), fill]]} />
      <span className="n">{text ?? `${value} / ${max}`}</span>
    </div>
  );
}
