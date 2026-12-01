import { useEffect, useRef, useState } from 'react';

export function useDrivingWakeLock(enabled: boolean, verify: () => Promise<unknown>) {
  const check = useRef(verify);
  check.current = verify;
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false, generation = 0, pending = false;
    let lock: WakeLockSentinel | undefined;
    function release() {
      generation++;
      pending = false;
      const current = lock;
      lock = undefined;
      void current?.release().catch(() => {});
    }
    async function acquire() {
      if (disposed || pending || lock || document.visibilityState !== 'visible') return;
      const current = ++generation;
      pending = true;
      try {
        await check.current();
        if (disposed || current !== generation || document.visibilityState !== 'visible') return;
        const next = await navigator.wakeLock.request('screen');
        if (disposed || current !== generation || document.visibilityState !== 'visible') {
          await next.release();
          return;
        }
        lock = next.released ? undefined : next;
        setUnavailable(next.released);
        next.addEventListener('release', () => {
          if (lock === next) { lock = undefined; setUnavailable(true); }
        }, { once: true });
      } catch {
        if (!disposed && current === generation) setUnavailable(true);
      } finally {
        if (current === generation) pending = false;
      }
    }
    function visibility() {
      if (document.visibilityState === 'visible') void acquire();
      else release();
    }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', release);
    window.addEventListener('pageshow', visibility);
    void acquire();
    return () => {
      disposed = true;
      release();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', release);
      window.removeEventListener('pageshow', visibility);
    };
  }, [enabled]);
  return enabled && unavailable;
}
