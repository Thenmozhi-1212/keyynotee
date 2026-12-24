import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/** Draws a QR code in the browser from the pass token. Black on white so every scanner reads it. */
export function QrCode({ text, size, fallback }: { text: string; size: number; fallback: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(text, { width: size * 2, margin: 0, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((url) => live && setSrc(url))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [text, size]);
  if (failed)
    return (
      <div className="mono" style={{ width: size, height: size, display: 'grid', placeItems: 'center', color: '#000', fontSize: 11, textAlign: 'center' }}>
        {fallback}
      </div>
    );
  return src ? <img src={src} width={size} height={size} alt={`QR code for pass ${fallback}`} /> : <div style={{ width: size, height: size }} />;
}
