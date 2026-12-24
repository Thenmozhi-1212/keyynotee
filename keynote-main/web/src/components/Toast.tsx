import { useEffect, useState } from 'react';
import { useUi } from '../app/store';

/** One line, disappears after 2.6 seconds, announced to screen readers. */
export function Toast() {
  const t = useUi((s) => s.toast);
  const [shown, setShown] = useState<typeof t>(null);
  useEffect(() => {
    if (!t) return;
    setShown(t);
    const timer = setTimeout(() => setShown(null), 2600);
    return () => clearTimeout(timer);
  }, [t]);
  return (
    <div aria-live="polite">
      {shown && (
        <div className="toast" role="status" key={shown.id}>
          {shown.text}
        </div>
      )}
    </div>
  );
}
