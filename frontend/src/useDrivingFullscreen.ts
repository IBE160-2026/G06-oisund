import { useCallback, useEffect, useRef, useState } from 'react';

export function useDrivingFullscreen() {
  const request = useRef<Promise<void> | null>(null);
  const [wanted, setWanted] = useState(() => {
    try { return localStorage.getItem('bussassistent.driving-fullscreen') === '1'; } catch { return false; }
  });

  const enter = useCallback(() => {
    setWanted(true);
    try { localStorage.setItem('bussassistent.driving-fullscreen', '1'); } catch {}
    const root = document.documentElement;
    if (document.fullscreenElement || !document.fullscreenEnabled || !root.requestFullscreen) return;
    // Call inside the button event, before the server round trip consumes activation.
    const attempt = root.requestFullscreen({ navigationUI: 'hide' });
    request.current = attempt;
    void attempt.catch(() => { if (request.current === attempt) request.current = null; });
  }, []);

  const restore = useCallback(() => {
    try {
      if (localStorage.getItem('bussassistent.driving-fullscreen') === '1'
          && navigator.userActivation?.isActive) enter();
    } catch {}
  }, [enter]);

  const release = useCallback(() => {
    const attempt = request.current;
    request.current = null;
    if (!attempt) return;
    void attempt.then(() => {
      if (!request.current && document.fullscreenElement === document.documentElement) return document.exitFullscreen();
    }).catch(() => {});
  }, []);

  const leave = release;
  useEffect(() => release, [release]);
  return { enter, leave, restore, wanted };
}
