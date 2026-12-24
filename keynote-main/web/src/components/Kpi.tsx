import type { ReactNode } from 'react';

/** Label, big number, small hint. A warn or bad border when the number needs attention. */
export function Kpi({ label, value, of, hint, tone }: { label: string; value: ReactNode; of?: ReactNode; hint?: ReactNode; tone?: 'warn' | 'bad' | '' }) {
  return (
    <div className={'kpi ' + (tone || '')}>
      <span className="l">{label}</span>
      <span className="v">
        {value}
        {of != null && <small> / {of}</small>}
      </span>
      {hint != null && hint !== '' && <span className="s">{hint}</span>}
    </div>
  );
}

export const Kpis = ({ children, style }: { children: ReactNode; style?: React.CSSProperties }) => (
  <div className="kpis" style={style}>
    {children}
  </div>
);
