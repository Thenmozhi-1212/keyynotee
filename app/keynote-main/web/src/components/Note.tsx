import type { ReactNode, CSSProperties } from 'react';
import { Icon, type IconName } from './Icon';

export function Note({ tone, icon = 'info', children, style }: { tone?: 'warn' | 'bad' | 'brand'; icon?: IconName; children: ReactNode; style?: CSSProperties }) {
  return (
    <div className={'note' + (tone ? ' ' + tone : '')} style={style}>
      <Icon name={icon} />
      {children}
    </div>
  );
}

/** Empty lists say what will appear and how to add the first item. */
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;

/** Shown while a page's data is loading, so the screen is never blank. */
export const Loading = () => (
  <div className="empty" role="status">
    <span className="spin" style={{ verticalAlign: '-2px', marginRight: 8 }} />
    Loading…
  </div>
);

/** A green tick list item, used for rules and checklists. */
export function CheckItem({ children, icon = 'check', color = 'var(--good)' }: { children: ReactNode; icon?: IconName; color?: string }) {
  return (
    <div className="li">
      <Icon name={icon} style={{ width: 16, height: 16, color, flex: 'none' }} />
      <span>{children}</span>
    </div>
  );
}
