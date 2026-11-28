import { useCallback, useEffect, useRef } from 'react';

export function useDrivingFullscreen() {
  const request = useRef<Promise<void> | null>(null);

  function enter() {
    const root = document.documentElement;
    if (document.fullscreenElement || !document.fullscreenEnabled || !root.requestFullscreen) return;
    // Call inside the button event, before the server round trip consumes activation.
    const attempt = root.requestFullscreen({ navigationUI: 'hide' });
    request.current = attempt;
    void attempt.catch(() => { if (request.current === attempt) request.current = null; });
  }

  const leave = useCallback(() => {
    const attempt = request.current;
    request.current = null;
    if (!attempt) return;
    void attempt.then(() => {
      if (!request.current && document.fullscreenElement === document.documentElement) return document.exitFullscreen();
    }).catch(() => {});
  }, []);

  useEffect(() => leave, [leave]);
  return { enter, leave };
}
