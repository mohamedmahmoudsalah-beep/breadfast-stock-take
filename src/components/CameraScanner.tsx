'use client';

import { useEffect, useRef, useState } from 'react';
import { usePrefs } from './Prefs';

/** Camera barcode scanning (Android + iOS Safari) using ZXing. Loaded on demand to keep the app light. */
export function CameraScanner({ onResult, onClose }: { onResult: (code: string) => void; onClose: () => void }) {
  const { t } = usePrefs();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let stop: (() => void) | undefined;
    let done = false;
    (async () => {
      const { BrowserMultiFormatReader } = await import('@zxing/browser');
      const reader = new BrowserMultiFormatReader();
      const controls = await reader.decodeFromVideoDevice(undefined, videoRef.current ?? undefined, (result) => {
        if (result && !done) {
          done = true;
          onResult(result.getText());
        }
      });
      stop = () => controls.stop();
      if (done) controls.stop();
    })().catch((e: Error) => setErr(e.message || 'camera error'));
    return () => {
      done = true;
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-black">
      <video ref={videoRef} className="min-h-0 flex-1 object-cover" muted playsInline />
      <div className="pointer-events-none absolute inset-x-8 top-1/3 h-1/4 rounded-3xl border-4 border-white/80" />
      {err ? <p className="bg-red-700 p-3 text-center text-white">{t('الكاميرا مش شغالة. اسمح بالوصول للكاميرا من إعدادات المتصفح.')} ({err})</p> : null}
      <button onClick={onClose} className="h-16 bg-brand text-xl font-bold text-white">
        {t('إغلاق الكاميرا')}
      </button>
    </div>
  );
}
