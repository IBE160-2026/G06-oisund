import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDrivingFullscreen } from './useDrivingFullscreen';
import { readDrivingResume } from './drivingResume';
import { PositionAssistance, DrivingSpeed, DrivingDeviceStatus, DrivingFullscreenButton } from './PositionAssistance';
import { ActiveRoadLimits } from './PrivateRoadLimits';
import { usePilotRoad } from './PrivateRoadArea';
import { positionStatus, Stops, useDriverNotices } from './PrivateDriving';
import { drivingRoadRoute, useStopTracking } from './drivingStops';
import { drivingClock } from './drivingPeriods';
import { privateNow } from './privateClock';
import { validStopPaths, type StopCall } from './stopProgression';

type Request = (path: string) => Promise<any>;
type Mutation = (path: string, body: object) => Promise<any>;
type Variant = {
  service_date: string; journey_id: string; source_sha256: string;
  pattern_id: string; direction: 'inbound' | 'outbound'; destination: string; stops: string[];
};
type Trip = {
  id: string; line_code: string; direction: Variant['direction']; headsign: string;
  position: number; position_confirmed?: boolean; progress_at: string; expires_at: string; calls: StopCall[];
};
const direction = (value: Variant['direction']) => value === 'inbound' ? 'Inngående' : 'Utgående';
const routeKey = (variant: Variant) => variant.service_date + '/' + variant.journey_id;
const title = 'Testtur · uten rutetid';

function readTrip(value: any): Trip | null {
  if (value?.trip === null) return null;
  const trip = value?.trip;
  if (!trip || typeof trip.id !== 'string' || typeof trip.line_code !== 'string'
      || !['inbound', 'outbound'].includes(trip.direction) || typeof trip.headsign !== 'string'
      || !Array.isArray(trip.calls) || trip.calls.length > 250
      || trip.calls.some((call: unknown) => !call || typeof call !== 'object') || !validStopPaths(trip.calls)
      || !Number.isSafeInteger(trip.position) || !trip.calls.some((call: StopCall) => call.position === trip.position)
      || !Number.isFinite(Date.parse(trip.progress_at)) || !Number.isFinite(Date.parse(trip.expires_at))) throw Error();
  return trip;
}

function TestDriving({trip, request, mutation, close, fullscreen, restoreFullscreen, synchronized, drivingOffline}: {
  trip: Trip; request: Request; mutation: Mutation; close: () => void; fullscreen: () => void;
  restoreFullscreen: boolean; synchronized: (trip: Trip) => void; drivingOffline: boolean;
}) {
  const [now, setNow] = useState(privateNow);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(privateNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const road = usePilotRoad(request);
  const verify = async () => {
    const value = readTrip(await request('/test-trip'));
    if (value?.id !== trip.id || Date.parse(value.expires_at) <= privateNow()) throw Error();
  };
  if (now >= Date.parse(trip.expires_at)) return null;
  return createPortal(<main className="driving-view" aria-label="Kjørevisning for testtur" data-test-trip-id={trip.id}>
    <PositionAssistance authorized driving expiresAt={trip.expires_at} verifyAccess={verify} showSpeed={false}>
      <TestDrivingBody trip={trip} request={request} mutation={mutation} close={close} fullscreen={fullscreen}
        restoreFullscreen={restoreFullscreen} synchronized={synchronized} road={road} drivingOffline={drivingOffline}/>
    </PositionAssistance>
  </main>, document.body);
}

function TestDrivingBody({trip, request, mutation, close, fullscreen, restoreFullscreen, synchronized, road, drivingOffline}: {
  trip: Trip; request: Request; mutation: Mutation; close: () => void; fullscreen: () => void;
  restoreFullscreen: boolean; synchronized: (trip: Trip) => void;
  road: ReturnType<typeof usePilotRoad>; drivingOffline: boolean;
}) {
  const [now, setNow] = useState(privateNow);
  const [saveError, setSaveError] = useState(false);
  const unsaved = useRef<number | null>(null);
  const confirmedAt = useRef(trip.progress_at);
  const confirmedPosition = useRef(trip.position_confirmed === false ? 0 : trip.position);
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    const timer = window.setInterval(() => setNow(privateNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const {entries, offline} = useDriverNotices(trip.id, trip.id, request, '/test-trip/' + trip.id + '/notices');
  async function saveProgress() {
    const progress = unsaved.current;
    if (!progress || busy.current || drivingOffline) return;
    busy.current = true;
    setSaving(true);
    try {
      const value = await mutation('/test-trip/progress', {
        id: trip.id, position: progress, expected_progress_at: confirmedAt.current,
      });
      if (value?.id !== trip.id || value.position < progress || !Number.isFinite(Date.parse(value.progress_at))) throw Error();
      confirmedAt.current = value.progress_at;
      confirmedPosition.current = value.position;
      synchronized({...trip, position: value.position, progress_at: value.progress_at, position_confirmed: true});
      if (unsaved.current === progress) unsaved.current = null;
      setSaveError(false);
    } catch {
      setSaveError(true);
      try {
        const current = readTrip(await request('/test-trip'));
        if (current?.id === trip.id && current.progress_at !== confirmedAt.current) {
          confirmedAt.current = current.progress_at;
          confirmedPosition.current = current.position_confirmed === false ? 0 : current.position;
          if (confirmedPosition.current >= progress) {
            if (unsaved.current !== null && unsaved.current <= confirmedPosition.current) unsaved.current = null;
            setSaveError(false);
            synchronized({...current, calls: trip.calls});
          }
        }
      } catch {}
    } finally { busy.current = false; setSaving(false); }
  }
  const start = trip.position_confirmed !== false ? trip.calls.find(call => call.position === trip.position) : undefined;
  const route = useMemo(() => drivingRoadRoute(trip.calls), [trip.calls]);
  const view = useStopTracking(trip.calls, start && {
    occurrenceId: start.occurrence_id, basis: 'gps', evidenceAt: Date.parse(trip.progress_at),
  }, (_, call) => {
    if (call.position <= Math.max(confirmedPosition.current, unsaved.current ?? 0)) return;
    unsaved.current = call.position;
    void saveProgress();
  });
  useEffect(() => { const timer = window.setInterval(() => void saveProgress(), 3000); return () => window.clearInterval(timer); });
  const ended = view.position === trip.calls.at(-1)?.position;
  return <>
    <div className="driving-topline"><strong>{title}</strong><time dateTime={new Date(now).toISOString()}>{drivingClock.format(now)}</time></div>
    <div className="driving-orientation">
      <div className="driving-route"><span className="driving-line" aria-label={'Linje ' + trip.line_code}>{trip.line_code}</span>
        <div><h1 ref={heading} tabIndex={-1}>{trip.headsign || trip.calls.at(-1)?.name}</h1><p>{direction(trip.direction)}</p></div></div>
      <div className="driver-speed-area"><ActiveRoadLimits {...road} driving route={route}/><DrivingSpeed/></div>
    </div>
    <Stops state={view} notices={entries}/>
    <footer className="driving-footer"><div>
      <strong>{ended ? view.phase === 'remembered' ? 'Siste stopp registrert' : 'Siste stopp nådd' : positionStatus(view)}</strong>
      {ended && <span>{positionStatus(view)}</span>}
      {saveError && <span>Holdeplassprogresjonen er foreløpig bare registrert på skjermen.</span>}
      {drivingOffline ? <span role="status">Ingen forbindelse. Trafikkavvik kan være utdaterte.</span> : offline && <span>Trafikkavvik kan være utdaterte</span>}
    </div><DrivingDeviceStatus/><div className="driving-footer-actions">
      <DrivingFullscreenButton enter={fullscreen} restore={restoreFullscreen}/><button type="button" onClick={close}>Til Dagen din</button>
    </div></footer>
  </>;
}

export function PrivateTestTrip({request, mutation, enabled, suspended, drivingOffline, openingChanged}: {request: Request; mutation: Mutation; enabled: boolean; suspended: boolean; drivingOffline: boolean; openingChanged: (opening: boolean) => void}) {
  const access = useRef({request, mutation});
  access.current = {request, mutation};
  const [trip, setTrip] = useState<Trip | null>(null);
  const [driving, setDriving] = useState(false);
  const [accessReady, setAccessReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [line, setLine] = useState('');
  const [loadedVariants, setLoadedVariants] = useState<Variant[] | null>(null);
  const variants = loadedVariants ?? [];
  const [choice, setChoice] = useState('');
  const selected = variants.find(variant => routeKey(variant) === choice);
  // The catalogue ranks variants by the number of dated departures.
  const variantGroups = [
    { label: 'Hovedtraséer', items: variants.slice(0, 2) },
    { label: 'Alternative traséer', items: variants.slice(2) },
  ];
  const [position, setPosition] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [retryRestore, setRetryRestore] = useState(0);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const [paused, setPaused] = useState(() => {
    try { return sessionStorage.getItem('bussassistent.test-driving-paused') === '1'; } catch { return false; }
  });
  const ongoing = useRef(false);
  const pending = useRef<{key: string; id: string} | null>(null);
  const fullscreen = useDrivingFullscreen();
  const closeDriving = () => {
    active.current++;
    setPaused(true);
    try { sessionStorage.setItem('bussassistent.test-driving-paused', '1'); } catch {}
    fullscreen.leave();
    setDriving(false);
    if (!accessReady) setRetryRestore(value => value + 1);
    else openingChanged(false);
  };
  const active = useRef(0);
  useEffect(() => {
    if (!enabled || suspended) {
      if (!enabled || !drivingOffline) setAccessReady(false);
      if (!enabled) { setDriving(false); fullscreen.leave(); }
      return;
    }
    const version = ++active.current;
    const request = access.current.request;
    let timer: number | undefined;
    const delays = [750, 1500, 3000];
    let attempts = 0;
    setRestoreFailed(false);
    const restore = async () => {
      try {
        const shift = readDrivingResume(await request('/driving-resume'));
        if (version !== active.current) return;
        if (shift.workday_id) {
          setDriving(false);
          setAccessReady(true);
          openingChanged(false);
          return;
        }
        const current = readTrip(await request('/test-trip'));
        if (version !== active.current) return;
        setTrip(previous => {
          if (!current || previous?.id !== current.id) return current;
          if (Date.parse(previous.progress_at) > Date.parse(current.progress_at)) return previous;
          return current;
        });
        const resume = !!current && !paused;
        setDriving(resume);
        openingChanged(resume);
        if (resume) fullscreen.restore();
        setAccessReady(true);
        if (!current) { setDriving(false); fullscreen.leave(); }
      } catch (error: any) {
        if (version !== active.current) return;
        if ([404, 410].includes(error?.status)) {
          setTrip(null);
          setDriving(false);
          setAccessReady(true);
          openingChanged(false);
          return;
        }
        setAccessReady(false);
        const delay = delays[attempts++];
        if (delay === undefined) setRestoreFailed(true);
        else timer = window.setTimeout(() => void restore(), delay);
      }
    };
    void restore();
    return () => { active.current++; window.clearTimeout(timer); };
  }, [enabled, suspended, drivingOffline, fullscreen.leave, fullscreen.restore, retryRestore]);

  useEffect(() => {
    if (!enabled || suspended || !open || trip) return;
    let mounted = true;
    void access.current.request('/test-trip/lines').then(value => {
      if (mounted && Array.isArray(value?.lines)) setLines(value.lines);
    }).catch(() => { if (mounted) setMessage('Feltkatalogen kunne ikke lastes. Åpne valget på nytt.'); });
    return () => { mounted = false; };
  }, [enabled, suspended, open, trip?.id]);

  useEffect(() => {
    if (!enabled || suspended || !open || !line || trip) return;
    let mounted = true;
    void access.current.request('/test-trip/variants?line_code=' + encodeURIComponent(line)).then(value => {
      if (!Array.isArray(value?.variants)) throw Error('Invalid route variants');
      if (mounted) setLoadedVariants(value.variants);
    }).catch(() => {
      if (mounted) {
        setLoadedVariants([]);
        setMessage('Traseene kunne ikke hentes. Velg linjen på nytt.');
      }
    });
    return () => { mounted = false; };
  }, [enabled, suspended, open, line, trip?.id]);

  async function start() {
    if (!selected || ongoing.current) return;
    const key = line + '/' + choice + '/' + position;
    const id = pending.current?.key === key ? pending.current.id : crypto.randomUUID();
    pending.current = {key, id};
    ongoing.current = true; setBusy(true); setMessage('');
    fullscreen.enter();
    try {
      const running = readTrip(await mutation('/test-trip', {
        id, line_code: line, service_date: selected.service_date, journey_id: selected.journey_id,
        source_sha256: selected.source_sha256, position: position || 1, automatic: !position,
      }));
      if (running?.id !== id) throw Error();
      active.current++;
      pending.current = null;
      setPaused(false);
      try { sessionStorage.removeItem('bussassistent.test-driving-paused'); } catch {}
      setTrip(running); setDriving(true); setOpen(false);
      openingChanged(true);
    } catch {
      fullscreen.leave();
      setMessage('Testturen kunne ikke bekreftes. Prøv samme valg igjen.');
      try {
        const running = readTrip(await access.current.request('/test-trip'));
        if (running) setTrip(running);
      } catch {}
    } finally { ongoing.current = false; setBusy(false); }
  }

  async function finish() {
    if (!trip || ongoing.current) return;
    ongoing.current = true; setBusy(true); setMessage('');
    try {
      const current = readTrip(await mutation('/test-trip/finish', {id: trip.id}));
      active.current++;
      setTrip(current);
      if (current) setMessage('En annen testtur er aktiv.');
    } catch { setMessage('Avslutningen kunne ikke bekreftes. Prøv igjen.'); }
    finally { ongoing.current = false; setBusy(false); }
  }

  if (!enabled || suspended && !(drivingOffline && driving && trip && accessReady)) return null;
  if (driving && !accessReady) return createPortal(
    <main className="driving-view" aria-label="Gjenopptar testtur"><div>
      <p role="status">{restoreFailed ? 'Testturen kunne ikke kontrolleres.' : 'Kontrollerer tilgang og gjenopptar testturen …'}</p>
      {restoreFailed && <button type="button" onClick={() => setRetryRestore(value => value + 1)}>Kontroller testturen igjen</button>}
      <button type="button" onClick={closeDriving}>Til Dagen din</button>
    </div></main>,
    document.body);
  return <section className="day-test-trip" aria-label={title}>
    {driving && trip && accessReady && <TestDriving key={trip.id} trip={trip} request={request} drivingOffline={drivingOffline}
      mutation={mutation} close={closeDriving} fullscreen={fullscreen.enter} restoreFullscreen={fullscreen.wanted}
      synchronized={next => setTrip(current => current?.id === next.id ? next : current)}/>}
    {!accessReady && <p role="status">{restoreFailed ? 'Testturen kunne ikke kontrolleres.' : 'Gjenopptar kjøring …'}</p>}
    {restoreFailed && !accessReady && <button type="button" onClick={() => setRetryRestore(value => value + 1)}>Kontroller testturen igjen</button>}
    {restoreFailed && !accessReady && <button type="button" onClick={() => openingChanged(false)}>Åpne arbeidsrommet</button>}
    {accessReady && (trip ? <section hidden={driving} aria-label="Aktiv testtur">
      <h2>Dagen din</h2><p>{title} · linje {trip.line_code} · {trip.headsign}</p>
      <div className="controls">
        <button type="button" disabled={busy} onClick={() => {
          setPaused(false);
          try { sessionStorage.removeItem('bussassistent.test-driving-paused'); } catch {}
          fullscreen.enter(); setDriving(true);
          openingChanged(true);
        }}>Gjenoppta testtur</button>
        <button type="button" disabled={busy} onClick={() => void finish()}>Avslutt testtur</button>
      </div>
    </section> : <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Testtur – uten rutetid</summary>
      {open && <div className="test-trip-picker">
        <label>Linje<select value={line} disabled={busy} onChange={event => {
          setLine(event.target.value); setLoadedVariants(null); setChoice(''); setMessage('');
        }}>
          <option value="">{lines.length ? 'Velg linje' : 'Ingen linjer tilgjengelig ennå'}</option>
          {lines.map(code => <option key={code}>{code}</option>)}
        </select></label>
        {!!line && <label>Retning og trasé<select value={choice} disabled={busy} onChange={event => {
          setChoice(event.target.value); setPosition(0);
        }}>
          <option value="">{loadedVariants === null ? 'Henter traseer …'
            : variants.length ? 'Velg retning og trasé' : 'Ingen traseer tilgjengelig'}</option>
          {variantGroups.map(({ label, items }) => items.length > 0 && <optgroup key={label} label={label}>
            {items.map((variant, index) => <option value={routeKey(variant)} key={routeKey(variant)}>
              {direction(variant.direction)} · {variant.stops[0]} → {variant.stops.at(-1)} · {variant.stops.length} stopp · {variant.destination}
              {label === 'Alternative traséer' && ' · alternativ ' + (index + 1)}
            </option>)}
          </optgroup>)}
        </select></label>}
        {selected && <>
          <label>Startstopp<select value={position} disabled={busy} onChange={event => setPosition(Number(event.target.value))}>
            <option value={0}>Automatisk</option>
            {selected.stops.map((stop, index) => <option value={index + 1} key={index}>{index + 1} · {stop}</option>)}
          </select></label>
          <details><summary>Vis hele stoppfølgen</summary><ol>{selected.stops.map((stop, index) => <li key={index}>{stop}</li>)}</ol></details>
          <button type="button" disabled={busy} onClick={() => void start()}>Start testtur</button>
        </>}
      </div>}
    </details>)}
    {message && <p role="status">{message}</p>}
  </section>;
}
