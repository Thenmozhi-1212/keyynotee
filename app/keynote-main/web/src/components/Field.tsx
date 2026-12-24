import type { ReactNode } from 'react';

/** A labelled form field with a plain-words error under it. */
export function Field({ id, label, wide, error, children }: { id?: string; label: string; wide?: boolean; error?: string; children: ReactNode }) {
  return (
    <div className={'field' + (wide ? ' wide' : '')}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error && (
        <span className="small" role="alert" style={{ color: 'var(--bad)' }}>
          {error}
        </span>
      )}
    </div>
  );
}

/** A read-only label and value pair (used in detail cards). */
export const Info = ({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) => (
  <div className={'field' + (wide ? ' wide' : '')}>
    <label>{label}</label>
    <div>{children}</div>
  </div>
);
