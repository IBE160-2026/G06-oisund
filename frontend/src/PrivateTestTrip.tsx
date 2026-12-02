import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDrivingFullscreen } from './useDrivingFullscreen';
import { PositionAssistance, DrivingSpeed, DrivingDeviceStatus, DrivingFullscreenButton } from './PositionAssistance';
import { ActiveRoadLimits } from './PrivateRoadLimits';
import { usePilotRoad } from './PrivateRoadArea';
import { positionStatus, Stops, useDriverNotices } from './PrivateDriving';
import { useStopTracking } from './drivingStops';
import { drivingClock } from './drivingPeriods';
import { privateNow } from './privateClock';
import type { StopCall } from './stopProgression';

type Request = (path: string) => Promise<any>;
type Mutation = (path: string, body: object) => Promise<any>;
type Variant = {
  service_date: string; journey_id: string; source_sha256: string;
  pattern_id: string; direction: 'inbound' | 'outbound'; destination: string; stops: string[];
};
type Trip = {
  id: string; line_code: string; direction: Variant['direction']; headsign: string;
  position: number; progress_at: string; expires_at: string; calls: StopCall[];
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
      || !Number.isSafeInteger(trip.position) || !trip.calls.some((call: StopCall) => call.position === trip.position)
      || !Number.isFinite(Date.parse(trip.progress_at)) || !Number.isFinite(Date.parse(trip.expires_at))) throw Error();
  return trip;
}

function TestDriving({trip, request, mutation, close, fullscreen, restoreFullscreen, synchronized}: {
  trip: Trip; request: Request; mutation: Mutation; close: () => void; fullscreen: () => void;
  restoreFullscreen: boolean; synchronized: (trip: Trip) => void;
}) {
  const road = usePilotRoad(request);
  const verify = async () => {
    const value = readTrip(await request('/test-trip'));
    if (value?.id !== trip.id || Date.parse(value.expires_at) <= privateNow()) throw Error();
  };
  return createPortal(<main className="driving-view" aria-label="Kjørevisning for testtur" data-test-trip-id={trip.id}>
    <PositionAssistance authorized driving expiresAt={trip.expires_at} verifyAccess={verify} showSpeed={false}>
      <TestDrivingBody trip={trip} request={request} mutation={mutation} close={close} fullscreen={fullscreen}
        restoreFullscreen={restoreFullscreen} synchronized={synchronized} road={road}/>
    </PositionAssistance>
  </main>, document.body);
}

function TestDrivingBody({trip, request, mutation, close, fullscreen, restoreFullscreen, synchronized, road}: {
  trip: Trip; request: Request; mutation: Mutation; close: () => void; fullscreen: () => void;
  restoreFullscreen: boolean; synchronized: (trip: Trip) => void;
  road: ReturnType<typeof usePilotRoad>;
}) {
  const [now, setNow] = useState(privateNow);
  const [saveError, setSaveError] = useState(false);
  const unsaved = useRef<number | null>(null);
  const confirmedAt = useRef(trip.progress_at);
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [selectedStop, setSelectedStop] = useState<string>();
  const choosing = useRef(false);
  choosing.current = selectedStop !== undefined;
  const [correctionMessage, setCorrectionMessage] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    const timer = window.setInterval(() => setNow(privateNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const {entries, offline} = useDriverNotices(trip.id, trip.id, request, '/test-trip/' + trip.id + '/notices');
  async function saveProgress() {
    const progress = unsaved.current;
    if (!progress || busy.current || choosing.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const value = await mutation('/test-trip/progress', {
        id: trip.id, position: progress, expected_progress_at: confirmedAt.current,
      });
      if (value?.id !== trip.id || value.position < progress || !Number.isFinite(Date.parse(value.progress_at))) throw Error();
      confirmedAt.current = value.progress_at;
      if (unsaved.current === progress) unsaved.current = null;
      setSaveError(false);
    } catch {
      setSaveError(true);
      try {
        const current = readTrip(await request('/test-trip'));
        if (current?.id === trip.id && current.progress_at !== confirmedAt.current) synchronized(current);
      } catch {}
    } finally { busy.current = false; setSaving(false); }
  }
  const start = trip.calls[trip.position - 1];
  const view = useStopTracking(trip.calls, start && {
    occurrenceId: start.occurrence_id, basis: 'manual', evidenceAt: Date.parse(trip.progress_at),
  }, (_, call) => {
    unsaved.current = call.position;
    void saveProgress();
  });
  useEffect(() => { const timer = window.setInterval(() => void saveProgress(), 3000); return () => window.clearInterval(timer); });
  async function confirmStop() {
    const call = trip.calls.find(item => item.occurrence_id === selectedStop);
    if (busy.current || !call?.quay_id || !call.stop_place_id) return;
    busy.current = true;
    setSaving(true);
    setCorrectionMessage('');
    const expected = confirmedAt.current;
    try {
      const current = readTrip(await mutation('/test-trip/reanchor', {
        id: trip.id, occurrence_id: call.occurrence_id, expected_progress_at: expected,
      }));
      if (current?.id !== trip.id || current.position !== call.position || current.progress_at === expected) throw Error();
      unsaved.current = null;
      synchronized(current);
    } catch {
      try {
        const current = readTrip(await request('/test-trip'));
        if (current?.id === trip.id && current.progress_at !== expected) {
          unsaved.current = null;
          synchronized(current);
          return;
        }
      } catch {}
      setCorrectionMessage('Holdeplassen kunne ikke bekreftes. Kontroller valget og prøv igjen.');
    } finally { busy.current = false; setSaving(false); }
  }
  const ended = view.position === trip.calls.at(-1)?.position;
  const suggestion = view.recovery?.suggestion;
  return <>
    <div className="driving-topline"><strong>{title}</strong><time dateTime={new Date(now).toISOString()}>{drivingClock.format(now)}</time></div>
    <div className="driving-orientation">
      <div className="driving-route"><span className="driving-line" aria-label={'Linje ' + trip.line_code}>{trip.line_code}</span>
        <div><h1 ref={heading} tabIndex={-1}>{trip.headsign || trip.calls.at(-1)?.name}</h1><p>{direction(trip.direction)}</p></div></div>
      <div className="driver-speed-area"><ActiveRoadLimits {...road} driving/><DrivingSpeed/></div>
    </div>
    <div className="driving-trip-recovery">
    <Stops state={view} notices={entries}/>
    {selectedStop === undefined && (view.recovery || view.phase === 'remembered') && <div>
      {suggestion && <button type="button" disabled={saving}
        onClick={() => setSelectedStop(suggestion.occurrence_id)}>
        Bekreft stopp · {suggestion.name}
      </button>}
      <button type="button" disabled={saving} onClick={() => setSelectedStop('')}>Velg holdeplass</button>
    </div>}
    {selectedStop !== undefined && <div className="driving-trip-recovery">
      <label>Holdeplass<select aria-label="Holdeplass" value={selectedStop} disabled={saving} onChange={event => setSelectedStop(event.target.value)}>
        <option value="">Velg hvor du er</option>
        {trip.calls.map(call => <option key={call.occurrence_id} value={call.occurrence_id} disabled={!call.quay_id || !call.stop_place_id}>
          Stopp {call.position} · {call.name ?? 'Ukjent'}
        </option>)}
      </select></label>
      <button type="button" disabled={!selectedStop || saving} onClick={() => void confirmStop()}>Bruk valgt stopp</button>
      <button type="button" disabled={saving} onClick={() => { setSelectedStop(undefined); setCorrectionMessage(''); }}>Avbryt</button>
      {correctionMessage && <p role="status">{correctionMessage}</p>}
    </div>}
    </div>
    <footer className="driving-footer"><div>
      <strong>{ended ? view.phase === 'remembered' ? 'Siste stopp registrert' : 'Siste stopp nådd' : positionStatus(view)}</strong>
      {ended && <span>{positionStatus(view)}</span>}
      {saveError && <span>Holdeplassprogresjonen er foreløpig bare registrert på skjermen.</span>}
      {offline && <span>Trafikkavvik kan være utdaterte</span>}
    </div><DrivingDeviceStatus/><div className="driving-footer-actions">
      <DrivingFullscreenButton enter={fullscreen} restore={restoreFullscreen}/><button type="button" onClick={close}>Til Dagen din</button>
    </div></footer>
  </>;
}

export function PrivateTestTrip({request, mutation, enabled, suspended}: {request: Request; mutation: Mutation; enabled: boolean; suspended: boolean}) {
  const access = useRef({request, mutation});
  access.current = {request, mutation};
  const [trip, setTrip] = useState<Trip | null>(null);
  const [driving, setDriving] = useState(false);
  const [accessReady, setAccessReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [line, setLine] = useState('');
  const [variants, setVariants] = useState<Variant[]>([]);
  const [choice, setChoice] = useState('');
  const selected = variants.find(variant => routeKey(variant) === choice);
  // The catalogue ranks variants by the number of dated departures.
  const variantGroups = [
    { label: 'Hovedtraséer', items: variants.slice(0, 2) },
    { label: 'Alternative traséer', items: variants.slice(2) },
  ];
  const [position, setPosition] = useState(1);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const ongoing = useRef(false);
  const pending = useRef<{key: string; id: string} | null>(null);
  const fullscreen = useDrivingFullscreen();
  const closeDriving = () => { active.current++; fullscreen.leave(); setDriving(false); };
  const active = useRef(0);
  useEffect(() => {
    if (!enabled || suspended) {
      setAccessReady(false);
      if (!enabled) { setDriving(false); fullscreen.leave(); }
      return;
    }
    const version = ++active.current;
    void access.current.request('/test-trip').then(value => {
      if (version === active.current) {
        const current = readTrip(value);
        setTrip(current);
        setAccessReady(true);
        if (!current) { setDriving(false); fullscreen.leave(); }
      }
    }).catch(() => {
      if (version === active.current) {
        setDriving(false);
        fullscreen.leave();
        setMessage('Testturen kunne ikke kontrolleres. Åpne Dagen din igjen for å prøve på nytt.');
      }
    });
    return () => { active.current++; };
  }, [enabled, suspended, fullscreen.leave]);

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
      if (mounted && Array.isArray(value?.variants)) setVariants(value.variants);
    }).catch(() => { if (mounted) setMessage('Traseene kunne ikke hentes. Velg linjen på nytt.'); });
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
        source_sha256: selected.source_sha256, position,
      }));
      if (running?.id !== id) throw Error();
      active.current++;
      pending.current = null;
      setTrip(running); setDriving(true); setOpen(false);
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

  if (!enabled) return null;
  if (driving && (suspended || !accessReady)) return createPortal(
    <main className="driving-view" aria-label="Gjenopptar testtur"><div>
      <p role="status">Kontrollerer tilgang og gjenopptar testturen …</p>
      <button type="button" onClick={closeDriving}>Til Dagen din</button>
    </div></main>,
    document.body);
  if (suspended) return null;
  return <section className="day-test-trip" aria-label={title}>
    {driving && trip && accessReady && <TestDriving key={trip.id + trip.progress_at} trip={trip} request={request}
      mutation={mutation} close={closeDriving} fullscreen={fullscreen.enter} restoreFullscreen={fullscreen.wanted}
      synchronized={next => setTrip(current => current?.id === next.id ? next : current)}/>}
    {trip ? <section aria-label="Aktiv testtur">
      <h2>Dagen din</h2><p>{title} · linje {trip.line_code} · {trip.headsign}</p>
      <div className="controls">
        <button type="button" disabled={busy} onClick={() => { fullscreen.enter(); setDriving(true); }}>Gjenoppta testtur</button>
        <button type="button" disabled={busy} onClick={() => void finish()}>Avslutt testtur</button>
      </div>
    </section> : <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Testtur – uten rutetid</summary>
      {open && <div className="test-trip-picker">
        <label>Linje<select value={line} disabled={busy} onChange={event => {
          setLine(event.target.value); setVariants([]); setChoice(''); setMessage('');
        }}>
          <option value="">{lines.length ? 'Velg linje' : 'Ingen linjer tilgjengelig ennå'}</option>
          {lines.map(code => <option key={code}>{code}</option>)}
        </select></label>
        {!!line && <label>Retning og trasé<select value={choice} disabled={busy} onChange={event => {
          setChoice(event.target.value); setPosition(1);
        }}>
          <option value="">{variants.length ? 'Velg retning og trasé' : 'Henter traseer …'}</option>
          {variantGroups.map(({ label, items }) => items.length > 0 && <optgroup key={label} label={label}>
            {items.map((variant, index) => <option value={routeKey(variant)} key={routeKey(variant)}>
              {direction(variant.direction)} · {variant.stops[0]} → {variant.stops.at(-1)} · {variant.stops.length} stopp · {variant.destination}
              {label === 'Alternative traséer' && ' · alternativ ' + (index + 1)}
            </option>)}
          </optgroup>)}
        </select></label>}
        {selected && <>
          <label>Startstopp<select value={position} disabled={busy} onChange={event => setPosition(Number(event.target.value))}>
            {selected.stops.map((stop, index) => <option value={index + 1} key={index}>{index + 1} · {stop}</option>)}
          </select></label>
          <details><summary>Vis hele stoppfølgen</summary><ol>{selected.stops.map((stop, index) => <li key={index}>{stop}</li>)}</ol></details>
          <button type="button" disabled={busy} onClick={() => void start()}>Start testtur</button>
        </>}
      </div>}
    </details>}
    {message && <p role="status">{message}</p>}
  </section>;
}
