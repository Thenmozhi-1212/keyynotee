import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'good' | 'danger';
  size?: 'sm' | 'lg';
  icon?: IconName;
  /** While the server is answering: shows a spinner and blocks a second tap. */
  busy?: boolean;
  children?: ReactNode;
}

export function Button({ variant, size, icon, busy, children, className, disabled, ...rest }: Props) {
  const cls = ['btn', variant, size, className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <span className="spin" aria-hidden="true" /> : icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}
