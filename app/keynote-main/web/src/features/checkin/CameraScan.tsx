import { useEffect, useRef, useState } from 'react';
import { Modal } from '../../components/Modal';
import { Button } from '../../components/Button';
import { Note } from '../../components/Note';

type Scanner = { stop: () => Promise<void>; clear: () => void; isScanning?: boolean };

/** Scans a pass QR with the phone's back camera. Works in the browser, no native app needed. */
export function CameraScan({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);
  const resultRef = useRef(onResult);
  resultRef.current = onResult;

  useEffect(() => {
    let scanner: Scanner | null = null;
    let cancelled = false;
    (async () => {
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (cancelled) return;
        const s = new Html5Qrcode('kn-scan', { verbose: false });
        scanner = s as unknown as Scanner;
        await s.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (text) => {
            if (done.current) return;
            done.current = true;
            if (navigator.vibrate) navigator.vibrate(60);
            resultRef.current(text);
          },
          () => {},
        );
        if (cancelled) await s.stop().catch(() => {});
      } catch {
        if (!cancelled) setError('The camera could not start. Allow camera access for this site, or type the pass code instead.');
      }
    })();
    return () => {
      cancelled = true;
      if (scanner) scanner.stop().then(() => scanner?.clear()).catch(() => {});
    };
  }, []);

  return (
    <Modal title="Scan a pass" label="Scan a pass" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
      <div className="mb">
        {error ? (
          <Note tone="warn" icon="alert">
            <span>{error}</span>
          </Note>
        ) : (
          <p className="small muted">Hold the guest's QR pass inside the square. It opens the guest as soon as it reads.</p>
        )}
        <div id="kn-scan" className="scanbox" />
      </div>
    </Modal>
  );
}
