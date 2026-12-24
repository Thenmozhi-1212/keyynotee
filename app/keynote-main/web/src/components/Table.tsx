import type { ReactNode, CSSProperties } from 'react';

/** Sticky header; scrolls sideways inside its own box on phones, never the whole page. */
export function Table({ head, children, flat, tableStyle }: { head: ReactNode; children: ReactNode; flat?: boolean; tableStyle?: CSSProperties }) {
  return (
    <div className="tw" style={flat ? { border: 0 } : undefined}>
      <table style={tableStyle}>
        <thead>
          <tr>{head}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
