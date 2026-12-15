'use client';

import { useEffect, useRef, useState } from 'react';
import { usePrefs } from './Prefs';

const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code', 'data_matrix'];

interface NativeDetector {
  detect(src: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
interface NativeCtor {
  new (opts?: { formats?: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}
type TrackCaps = MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] };

/**
 * Camera scanning for normal product barcodes (EAN-13/8, UPC, Code 128/39, ITF…) and QR.
 * Uses the browser's native BarcodeDetector when it exists (fast and accurate on Android Chrome),
 * otherwise ZXing with the 1D formats enabled + "try harder". Asks for a 1080p back camera because
 * thin 1D bars can't be read from the default 640x480 stream.
 */
export function CameraScanner({ onResult, onClose }: { onResult: (code: string) => void; onClose: () => void }) {
  const { t } = usePrefs();
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [torchOk, setTorchOk] = useState(false);
  const [torch, setTorch] = useState(false);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let zxingStop: (() => void) | undefined;

    const cleanup = () => {
      stopped = true;
      if (timer) clearInterval(timer);
      zxingStop?.();
      stream?.getTracks().forEach((tr) => tr.stop());
    };
    const finish = (code: string) => {
      if (stopped || !code) return;
      cleanup();
      onResult(code.trim());
    };

    async function startZxing(video: HTMLVideoElement, s: MediaStream) {
      const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
      const hints = new Map<number, unknown>();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39, BarcodeFormat.CODE_93, BarcodeFormat.ITF, BarcodeFormat.CODABAR, BarcodeFormat.QR_CODE, BarcodeFormat.DATA_MATRIX,
      ]);
      hints.set(DecodeHintType.TRY_HARDER, true);
      const reader = new BrowserMultiFormatReader(hints as Map<never, never>, { delayBetweenScanAttempts: 80 });
      const controls = await reader.decodeFromStream(s, video, (result) => {
        if (result) finish(result.getText());
      });
      zxingStop = () => controls.stop();
      if (stopped) controls.stop();
    }

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera API');
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      if (stopped) return cleanup();
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => undefined);

      const track = stream.getVideoTracks()[0];
      trackRef.current = track;
      const caps = (track.getCapabilities?.() ?? {}) as TrackCaps;
      setTorchOk(!!caps.torch);
      if (caps.focusMode?.includes('continuous')) {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined);
      }

      const Native = (window as unknown as { BarcodeDetector?: NativeCtor }).BarcodeDetector;
      if (Native) {
        try {
          const supported = (await Native.getSupportedFormats?.()) ?? NATIVE_FORMATS;
          const formats = NATIVE_FORMATS.filter((f) => supported.includes(f));
          const detector = new Native(formats.length ? { formats } : undefined);
          let busy = false;
          let failures = 0;
          timer = setInterval(async () => {
            if (busy || stopped || video.readyState < 2) return;
            busy = true;
            try {
              const found = await detector.detect(video);
              if (found[0]?.rawValue) finish(found[0].rawValue);
              failures = 0;
            } catch {
              // native detector is unreliable on some devices: after repeated errors switch to ZXing
              if (++failures >= 5 && timer) {
                clearInterval(timer);
                timer = null;
                void startZxing(video, stream as MediaStream).catch((e: Error) => setErr(e.message));
              }
            } finally {
              busy = false;
            }
          }, 120);
          return;
        } catch {
          /* fall through to ZXing */
        }
      }
      await startZxing(video, stream);
    })().catch((e: Error) => {
      if (!stopped) setErr(e.message || 'camera error');
    });

    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function toggleTorch() {
    const track = trackRef.current;
    if (!track) return;
    const next = !torch;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorch(next);
    } catch {
      setTorchOk(false);
    }
  }

  return (
    <div className="fixed inset-0 z-30 flex flex-col bg-black">
      <div className="relative min-h-0 flex-1">
        <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
        {/* wide frame: product barcodes are long thin strips */}
        <div className="pointer-events-none absolute inset-x-3 top-[30%] h-[22%] rounded-2xl border-4 border-white/90">
          <div className="absolute inset-x-2 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/90" />
        </div>
        <p className="pointer-events-none absolute inset-x-0 top-[56%] px-6 text-center text-base font-bold text-white drop-shadow">
          {t('حط الباركود جوه الإطار وثبّت الموبايل')}
        </p>
      </div>
      {err ? <p className="bg-red-700 p-3 text-center text-white">{t('الكاميرا مش شغالة. اسمح بالوصول للكاميرا من إعدادات المتصفح.')} ({err})</p> : null}
      <div className="flex gap-2 bg-black p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
        {torchOk ? (
          <button onClick={() => void toggleTorch()} className={`h-14 flex-1 rounded-xl text-lg font-bold ${torch ? 'bg-amber-400 text-black' : 'bg-white/20 text-white'}`}>
            🔦 {t('الفلاش')}
          </button>
        ) : null}
        <button onClick={onClose} className="h-14 flex-[2] rounded-xl bg-brand text-lg font-bold text-white">
          {t('إغلاق الكاميرا')}
        </button>
      </div>
    </div>
  );
}
