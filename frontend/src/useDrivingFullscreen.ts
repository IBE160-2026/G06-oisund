import { useCallback, useEffect, useRef, useState } from 'react';

export function useDrivingFullscreen() {
  const request = useRef<Promise<void> | null>(null);
  const [wanted, setWanted] = useState(false);

  function enter() {
    setWanted(true);
    const root = document.documentElement;
    if (document.fullscreenElement || !document.fullscreenEnabled || !root.requestFullscreen) return;
    // Call inside the button event, before the server round trip consumes activation.
    const attempt = root.requestFullscreen({ navigationUI: 'hide' });
    request.current = attempt;
    void attempt.catch(() => { if (request.current === attempt) request.current = null; });
  }

  const release = useCallback(() => {
    const attempt = request.current;
    request.current = null;
    if (!attempt) return;
    void attempt.then(() => {
      if (!request.current && document.fullscreenElement === document.documentElement) return document.exitFullscreen();
    }).catch(() => {});
  }, []);

  const leave = useCallback(() => { setWanted(false); release(); }, [release]);
  useEffect(() => release, [release]);
  return { enter, leave, wanted };
}
