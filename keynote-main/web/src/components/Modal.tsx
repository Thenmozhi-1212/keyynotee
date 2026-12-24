import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

interface Props {
  title: ReactNode;
  label: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  headExtra?: ReactNode;
  wide?: boolean;
  /** Put the cursor in the first field when it opens (forms). */
  focusFirstField?: boolean;
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Closes with the X, the Escape key or a tap outside; moves focus inside when opened and back when closed. */
export function Modal({ title, label, onClose, children, footer, headExtra, wide, focusFirstField }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current;
    const first = focusFirstField ? el?.querySelector<HTMLElement>('.mb input:not([type=hidden]), .mb select') : null;
    (first ?? el?.querySelector<HTMLElement>('[data-close]'))?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key === 'Tab' && el) {
        const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (!items.length) return;
        const a = items[0];
        const z = items[items.length - 1];
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, [focusFirstField]);

  return createPortal(
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' w' : '')} role="dialog" aria-modal="true" aria-label={label} ref={box}>
        <div className="mh">
          <h2>{title}</h2>
          {headExtra}
          <button type="button" className="iconbtn" data-close onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        {children}
        {footer && <div className="mf">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
