import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Plan } from './PrivateConfirmation';
import type { Content } from './PrivateDrafts';
import type { Lifecycle } from './PrivateWorkdayProgress';
import { DrivingPeriodRows, drivingPeriod, canCloseAfter, isDriving, drivingClock, drivingTime, endPlace } from './drivingPeriods';
import { privateNow } from './privateClock';
import { observeOperationalTime, useOperationalNow } from './operationalNotices';
import { ActiveRoadLimits } from './PrivateRoadLimits';
import { DrivingDeviceStatus, DrivingFullscreenButton, DrivingSpeed, PositionAssistance } from './PositionAssistance';
import { usePilotRoad } from './PrivateRoadArea';
import { PrivateDrivingAnchor } from './PrivateDrivingAnchor';
import { referenceDestination, useFrozenRouteReferences } from './PrivateRouteReference';
import type { PositionAnchorContinuity, SavedStopAnchor } from './positionAnchorClient';
import { readDrivingTrip, selectDrivingTrip, type DrivingTripSelection } from './drivingResume';
import { drivingRoadRoute, useDrivingStops, type DrivingStopState } from './drivingStops';
import type { StopCall } from './stopProgression';
import { dayTypeLabels, osloDateTime } from './dayOverview';
import './driving.css';

type Activity = Content['activities'][number];
type Request = (path: string) => Promise<any>;
type Mutation = (path: string, body: object) => Promise<any>;
type Props = { visible: boolean; connectionUnavailable: boolean; plan: Plan; lifecycle: Lifecycle; request: Request; mutation: Mutation; expired: () => void;
  back: () => void; fullscreen: () => void; restoreFullscreen: boolean; closed: () => void; unavailable: () => void;
  anchorContinuity: PositionAnchorContinuity; correction?: SavedStopAnchor; };
type Notice = {id: string; title: string; scope: 'stops' | 'section' | 'area' | 'line' | 'network' | 'uncertain';
  positions: number[]; cancelled: number[]; valid_until: string; urgent: boolean; from?: string; to?: string; area?: string;
  summary?: string | null; description?: string | null; advice?: string | null;
  source?: 'manual' | 'entur'; source_note?: string | null; line?: string | null; valid_from?: string | null};

const emptyStops: DrivingStopState = {calls: [], position: null, phase: 'unknown'};
const timestamp = (value: string | null) => value ? Date.parse(value) : NaN;
export function positionStatus(view: DrivingStopState) {
  return view.phase === 'here' ? 'På holdeplass' : view.phase === 'manual' ? 'Manuelt holdepunkt'
    : (view.phase === 'moving' || view.phase === 'located-between') ? 'Mellom stopp' : 'Posisjonen er uavklart';
}

export function activityAt(activities: Activity[], now: number) {
  // A boundary shared by two activities belongs to the new activity. Keep the
  // first activity reachable when starting before its planned reporting time.
  const first = activities[0];
  if (first && now < timestamp(first.start)) return first;
  for (let index = activities.length - 1; index >= 0; index--) {
    const activity = activities[index];
    if (timestamp(activity.start) <= now && now < timestamp(activity.end)) return activity;
  }
  return null;
}

export function useDriverNotices(planId: string, activityId: string | undefined, request: Request, path?: string) {
  const [response, setResponse] = useState<{activity: string; notices: Notice[]; old: boolean}>();
  const [failed, setFailed] = useState(false);
  const access = useRef(request);
  access.current = request;
  const now = useOperationalNow(true);
  useEffect(() => {
    setResponse(undefined); setFailed(false);
    if (!activityId) return;
    let mounted = true, reading = false;
    async function refresh() {
      if (reading) return;
      reading = true;
      try {
        const data = await access.current(path ?? '/workdays/' + planId + '/driving-notices/' + activityId);
        if (!mounted) return;
        if (data?.workday_id !== planId || data.activity_id !== activityId || !Number.isFinite(Date.parse(data.server_now))
          || !Array.isArray(data.notices) || data.notices.length > 1000 || !data.notices.every((item: any) =>
            typeof item?.id === 'string' && typeof item.title === 'string' && Number.isFinite(Date.parse(item.valid_until))
            && [item.summary, item.description, item.advice, item.source_note, item.line].every(value => value == null || typeof value === 'string')
            && (item.valid_from == null || Number.isFinite(Date.parse(item.valid_from)))
            && typeof item.urgent === 'boolean' && ['stops', 'section', 'area', 'line', 'network', 'uncertain'].includes(item.scope)
            && [item.positions, item.cancelled].every(positions => Array.isArray(positions) && positions.every(value => Number.isSafeInteger(value) && value > 0 && value <= 250)))) throw Error();
        observeOperationalTime(data.server_now);
        setResponse({activity: activityId!, notices: data.notices, old: data.old || data.feed !== 'complete'});
        setFailed(false);
      } catch {
        if (mounted) setFailed(true);
      } finally { reading = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 3000);
    return () => { mounted = false; window.clearInterval(timer); };
  }, [planId, activityId, path]);
  return {entries: response?.activity === activityId ? response?.notices.filter(item => Date.parse(item.valid_until) > now) ?? [] : [],
    offline: failed || !!response?.old};
}

function WarningMark() {
  return <svg className="driving-warning-mark" width="26" height="26" viewBox="0 0 32 32" role="img" aria-label="Avvik ved stoppet">
    <path d="M16 2 31 29H1Z" fill="#F5C842" stroke="#171717" strokeWidth="2" strokeLinejoin="round"/>
    <path d="M16 10v10" stroke="#171717" strokeWidth="3" strokeLinecap="round"/><circle cx="16" cy="25" r="1.7" fill="#171717"/>
  </svg>;
}

function NoticeStrip({items}: {items: Notice[]}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = items.find(item => item.id === selectedId);
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const openId = selected?.id;
  useLayoutEffect(() => {
    if (openId) heading.current?.focus({preventScroll: true});
    else trigger.current?.focus({preventScroll: true});
  }, [openId]);
  useEffect(() => {
    if (selectedId && !openId) setSelectedId(null);
  }, [selectedId, openId]);

  if (!items.length) return null;
  return <aside className="driving-alerts" aria-label="Avvik for kjøringen">
    <div className="driving-alert-cards" hidden={!!selected}>
      {items.slice(0, 2).map(item => <button key={item.id} type="button" className="driving-alert"
        onClick={event => { trigger.current = event.currentTarget; setSelectedId(item.id); }}>
        <span className="driving-role"><WarningMark /> {item.scope === 'uncertain' ? 'Strekning uavklart' : item.scope === 'area' ? 'Område · ' + item.area : 'Trafikkavvik'}</span>
        <strong>{item.scope === 'section' ? 'Omkjøring fra ' + item.from + ' til ' + item.to : item.title}</strong>
        {item.scope === 'section' && <span>{item.title}</span>}
      </button>)}
      {items.length > 2 && <span>{items.length - 2} flere avvik i Dagen din</span>}
    </div>
    {selected && <section className="driving-alert-detail" aria-labelledby={headingId} onKeyDown={event => {
      if (event.key === 'Escape') setSelectedId(null);
    }}>
      <div className="driving-alert-detail-header">
        <h2 ref={heading} id={headingId} tabIndex={-1}>Trafikkavvik</h2>
        <button type="button" onClick={() => setSelectedId(null)}>Lukk avvik</button>
      </div>
      <div className="driving-alert-detail-text" tabIndex={0} role="region" aria-label="Avvikstekst">
        <h3>{selected.title}</h3>
        {[...new Set([selected.summary, selected.description, selected.advice])].filter(value => value && value !== selected.title)
          .map(value => <p key={value}>{value}</p>)}
        {selected.scope === 'section' && <p>Strekning {selected.from} → {selected.to}</p>}
        {selected.scope === 'area' && <p>Område {selected.area}</p>}
        {selected.line && <p>Linje på turen {selected.line}</p>}
        {selected.source === 'entur' && <p>Kilde: Entur</p>}
        {selected.source === 'manual' && <p>Kilde: {selected.source_note || 'Manuelt registrert'}</p>}
        {selected.valid_from && <p>Gyldig fra {osloDateTime(selected.valid_from)}</p>}
        <p>Gyldig til {osloDateTime(selected.valid_until)}</p>
      </div>
    </section>}
  </aside>;
}

function stopRows({calls, position, phase}: DrivingStopState) {
  const index = calls.findIndex(call => call.position === position);
  if (index < 0) return [{role:'Deretter', call:calls[1]}, {role:'Første stopp', call:calls[0], focus:true}];
  if (!calls[index + 1]) return [{role:'Siste stopp', call:calls[index], focus:true}];
  if (phase === 'located-between') return [{role:'Deretter', call:calls[index+2]}, {role:'Neste stopp', call:calls[index+1], focus:true}];
  if (phase === 'moving') return [{role:'Deretter', call:calls[index+2]}, {role:'Neste stopp', call:calls[index+1], focus:true},
    {role:'Passert', call:calls[index]}];
  return [{role:'Deretter', call:calls[index+2]}, {role:'Neste stopp', call:calls[index+1]},
    {role:phase === 'here' ? 'Her nå' : phase === 'manual' ? 'Valgt stopp' : 'Sist registrert', call:calls[index], focus:true}];
}

export function Stops({state, notices}: {state: DrivingStopState; notices: Notice[]}) {
  const contains = (notice: Notice, position: number | null) => position !== null && notice.positions.includes(position);
  const index = state.calls.findIndex(call => call.position === state.position);
  const next = state.calls[index + 1]?.position ?? null;
  const displayed = notices.filter(notice => {
    if (!notice.positions.length) return true;
    if (notice.urgent) return notice.positions.some(value => value >= (state.position ?? 0));
    if (notice.scope === 'section') return notice.positions.some(value => value >= (state.position ?? 1));
    return state.phase === 'here' && contains(notice, state.position) || state.phase === 'moving' && contains(notice,next);
  });
  return <div className={'driving-content' + (displayed.length ? ' with-alerts' : '')}>
    <NoticeStrip items={displayed}/>
    <ol className="driving-sequence" aria-label="Holdeplassprogresjon" data-phase={state.phase}>
      {stopRows(state).map(({role,call,focus}) => <StopRow key={role} role={role} call={call} focus={focus} notices={notices}/>)}
    </ol>
  </div>;
}

function StopRow({role, call, focus, notices}: {role: string; call: StopCall | undefined; focus?: boolean; notices: Notice[]}) {
  const affected = call && notices.some(notice => notice.positions.includes(call.position));
  const cancelled = call && notices.some(notice => notice.cancelled.includes(call.position));
  return <li className={'driving-stop' + (focus ? ' focus-stop' : '')} data-stop-position={call?.position}>
    <span className="driving-role">{role}</span>
    <span className="driving-stop-name">{call?.name ?? (call ? 'Ukjent navn' : '—')}{affected && <WarningMark />}</span>
    {cancelled && <strong className="driving-cancelled">Betjenes ikke</strong>}
  </li>;
}

function DrivingTrip({plan, activity, request, mutation, anchorContinuity, notices, changed}: Props & {
 activity: Activity; notices: Notice[]; changed: (value: DrivingStopState) => void;
}) {
  const view = useDrivingStops({workdayId: plan.id, activityId: activity.id, expiresAt: plan.expires_at, request, mutation}, anchorContinuity);
  useEffect(() => { changed(view); }, [view, changed]);
  if (!view.calls.length) return <div className={'driving-content' + (notices.length ? ' with-alerts' : '')}>
    <NoticeStrip items={notices.filter(item => !item.positions.length)}/>
    <div className="driving-task"><span className="driving-role">Neste stopp</span><strong>Holdeplassdata uavklart</strong><p>{activity.from_place ?? 'Ukjent avreisested'} → {activity.to_place ?? 'Ukjent ankomststed'}</p></div>
  </div>;
  return <Stops state={view} notices={notices}/>;
}

export function PrivateDriving(props: Props) {
  const {plan,lifecycle,request,expired,back,visible} = props;
  const [now, setNow] = useState(privateNow);
  const [selection, setSelection] = useState<DrivingTripSelection | null>();
  const [selectionError, setSelectionError] = useState(false);
  const [finishPending, setFinishPending] = useState(false);
  const [finishError, setFinishError] = useState(false);
  const [readyPending, setReadyPending] = useState(false);
  const selectionPath = '/workdays/' + plan.id + '/driving-trip';
  const access = useRef(request);
  access.current = request;
  const readSelection = (value: any): DrivingTripSelection | null => {
    const trip = readDrivingTrip(value, plan.id);
    if (trip && !plan.draft.activities.some(activity => activity.id === trip.activity_id)) throw Error();
    return trip;
  };
  const selectionReader = useRef(readSelection);
  selectionReader.current = readSelection;
  const authoritative = useRef(0);
  const [retrySelection, setRetrySelection] = useState(0);
  useEffect(() => {
    let mounted = true;
    const version = authoritative.current;
    setSelectionError(false);
    void access.current(selectionPath).then(async value => {
      if (!mounted || version !== authoritative.current) return;
      const saved = selectionReader.current(value);
      const clock = privateNow();
      const first = plan.draft.activities.find(item => isDriving(plan, item));
      let result = saved;
      if (saved === null && first && timestamp(first.start) <= clock && clock < timestamp(first.end)) {
        try { result = await selectDrivingTrip(plan.id, first.id, 0, props.mutation); }
        catch (error: any) {
          if (error?.status !== 422) throw error;
        }
      }
      if (mounted && version === authoritative.current) setSelection(result);
    }).catch(() => { if (mounted && version === authoritative.current) setSelectionError(true); });
    return () => { mounted = false; };
  }, [selectionPath, retrySelection, props.correction]);
  const [selecting, setSelecting] = useState(false);
  const selectingRequest = useRef(false);
  const [selectError, setSelectError] = useState(false);
  async function activate(activityId: string) {
    if (selectingRequest.current || finishingRequest.current) return;
    selectingRequest.current = true;
    setSelecting(true);
    setSelectError(false);
    try {
      const trip = await selectDrivingTrip(plan.id, activityId, selection?.selection_revision ?? 0, props.mutation);
      authoritative.current++;
      setSelection(trip);
      setFinishError(false);
    } catch { setSelectError(true); }
    finally { selectingRequest.current = false; setSelecting(false); }
  }
  const finishingRequest = useRef(false);
  async function finishTrip(closeShift = false, nextActivityId?: string) {
    if (!selection?.active || finishingRequest.current || selectingRequest.current || readyPending) return;
    if (closeShift && !window.confirm('Avslutt siste tur og lukk skiftet?' +
      (remainingWork ? '\n' + remainingWork : ''))) return;
    if (nextActivityId && !window.confirm('Fullfør denne kjøringen og åpne neste planlagte kjøring?')) return;
    finishingRequest.current = true;
    setFinishPending(true);
    setFinishError(false);
    try {
      const value = await props.mutation(selectionPath + '/finish', {
        activity_id: selection.activity_id, selection_revision: selection.selection_revision,
        ...(closeShift ? {close_shift: true} : {}),
      });
      const result = readSelection(value);
      if (result?.activity_id !== selection.activity_id || result.active || closeShift && !value.shift_closed) throw Error();
      authoritative.current++;
      setSelection(result);
      if (closeShift) props.closed();
      if (nextActivityId) setSelection(await selectDrivingTrip(plan.id, nextActivityId, result.selection_revision, props.mutation));
    } catch (error: any) {
      setFinishError(true);
      if (error?.status === 409) setRetrySelection(value => value + 1);
    } finally {
      finishingRequest.current = false;
      setFinishPending(false);
    }
  }
  const [last, setLast] = useState<{activity: string; view: DrivingStopState}>();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (visible) title.current?.focus(); }, [visible]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(privateNow()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const activity = selection?.active ? plan.draft.activities.find(item => item.id === selection.activity_id) : undefined;
  const activeId = activity?.id;
  const passenger = !!activity && (plan.classifications[activity.id] ?? activity.type) === 'trip';
  const closingAllowed = !!activity && canCloseAfter(plan, activity.id);
  const remaining = closingAllowed ? plan.draft.activities.slice(plan.draft.activities.indexOf(activity) + 1) : [];
  const durations = remaining.map(item => {
    const minutes = Math.max(0, Math.round((timestamp(item.end) - timestamp(item.start)) / 60_000));
    const hours = Math.floor(minutes / 60);
    const time = [hours && hours + ' t', minutes % 60 && minutes % 60 + ' min'].filter(Boolean).join(' ');
    const kind = plan.classifications[item.id] ?? item.type ?? '';
    return time ? dayTypeLabels[kind] + ' (' + time + ')' : dayTypeLabels[kind];
  });
  const remainingWork = durations.length ? 'Gjenstående planlagt arbeid: ' + durations.join(', ') + '.' : '';
  const period = drivingPeriod(plan, selection?.activity_id);
  const passengerOverview = drivingPeriod(plan, selection?.activity_id, true);
  const overview = passenger ? period : passengerOverview.final && !activity && selection
    ? {...passengerOverview, offset: period.offset, rows: plan.draft.activities.slice(period.offset)}
    : passengerOverview;
  const routes = useFrozenRouteReferences({workdayId: plan.id, serviceDate: plan.draft.service_date,
    expiresAt: plan.expires_at, available: true, request, expired});
  const reference = routes.references.find(ref => ref.activity_id === activeId);
  const destinations = reference && referenceDestination(reference);
  const next = overview.next;
  const upcoming = routes.references.find(ref => ref.activity_id === next?.id);
  const road = usePilotRoad(request);
  const noticeActivity = !passenger && next ? next.id : activeId ?? overview.rows[0]?.id ?? next?.id;
  const {entries, offline} = useDriverNotices(plan.id, noticeActivity, request);
  const view = (last?.activity === activeId ? last?.view : null) ?? emptyStops;
  const route = useMemo(() => passenger ? drivingRoadRoute(view.calls) : undefined, [passenger, view.calls]);
  const changed = useMemo(() => (view: DrivingStopState) => { if (activeId) setLast({activity:activeId,view}); }, [activeId]);
  const region = passenger ? positionStatus(view) : null;
  const lastStop = view.calls.at(-1);
  const atTerminus = view.position !== null && view.position === lastStop?.position;
  const nextLeg = period.next;
  const readyAtDeparture = !passenger && next?.id === nextLeg?.id && upcoming?.status === 'compatible';
  const reloadSelection = () => { authoritative.current++; setRetrySelection(value => value + 1); };
  const openNext = nextLeg && <button type="button" className="ready-button"
    disabled={props.connectionUnavailable || selectionError || finishPending || selecting}
    onClick={() => void (activity ? finishTrip(false, nextLeg.id) : activate(nextLeg.id))}>
    {activity ? 'Fullfør og åpne neste kjøring' : 'Åpne tur'}
  </button>;
  const departure = next && <>
    <strong>{drivingTime(next.start)} · {upcoming?.calls[upcoming.start_position - 1]?.name || next.from_place || 'Ukjent første stopp'}</strong>
    <p>Linje {next.line ?? 'ukjent'} · {upcoming && referenceDestination(upcoming) || next.to_place || 'Ukjent destinasjon'}</p>
    {overview.nextDuty && <p>Vognløp {overview.nextDuty}</p>}
    {readyAtDeparture ? <PrivateDrivingAnchor key={next.id} firstOnly authority={{workdayId: plan.id, activityId: next.id,
      expiresAt: plan.expires_at, request, mutation: props.mutation}} continuity={props.anchorContinuity}
      disabled={props.connectionUnavailable || selectionError || finishPending || selecting} lock={setReadyPending}
      finishDeadhead={selection?.active ? {activity_id: selection.activity_id, selection_revision: selection.selection_revision} : undefined}
      saved={reloadSelection} reloadSelection={reloadSelection} fallback={!activity && openNext}/>
      : null}
  </>;
  const verify = async () => {
    try {
      const live = await request('/workdays/' + plan.id + '/driving-access');
      if (live?.workday_id !== plan.id || live?.state !== 'active' || live?.started_at !== lifecycle.started_at
          || Date.parse(live.expires_at) <= privateNow()) throw Error();
    } catch (error: any) {
      if ([404, 409, 410].includes(error?.status)) props.unavailable();
      throw error;
    }
  };
  return createPortal(<main className="driving-view" aria-label="Kjørevisning" hidden={!visible} data-workday-id={plan.id}
      data-period={passenger ? undefined : overview.title} data-activity-id={activeId} data-journey-id={reference?.journey_id} data-started-at={lifecycle.started_at ?? undefined}>
    <PositionAssistance authorized driving expiresAt={plan.expires_at} verifyAccess={verify} showSpeed={false}>
      <div className="driving-topline"><span>Kjøring</span><time dateTime={new Date(now).toISOString()}>{drivingClock.format(now)}</time></div>
      <div className="driving-orientation">
        <div className="driving-route">
          {passenger && <span className="driving-line" aria-label={'Linje ' + (activity?.line ?? 'ukjent')}>{activity?.line ?? '—'}</span>}
          <div><h1 ref={title} tabIndex={-1}>{passenger ? destinations || activity?.to_place || 'Destinasjon uavklart'
            : overview.title}</h1>
            {passenger && <p>{activity?.direction ?? 'Retning uavklart'}</p>}
            {passenger && (view.phase === 'here' || view.phase === 'manual') && view.position === reference?.start_position && now < timestamp(activity?.start ?? null)
              && <p className="driving-ready-status">Klar ved stoppet · planlagt avgang {drivingTime(activity?.start ?? null)}</p>}</div>
        </div>
        <div className="driving-trip-meta">{passenger ? <><span>Tur {activity?.trip ?? 'ukjent'}</span><span>Passasjertur</span></> : null}</div>
        <div className="driver-speed-area"><ActiveRoadLimits {...road} driving route={route}/><DrivingSpeed/></div>
      </div>
      {selectionError && <p role="status">Turstatus kunne ikke hentes. <button type="button" onClick={() => setRetrySelection(value => value + 1)}>Hent turstatus på nytt</button></p>}
      {selection === undefined ? <p>Henter lagret turstatus …</p>
        : passenger && activity ? <div className={atTerminus ? 'driving-trip-body driving-terminus' : 'driving-trip-body'}>
          <DrivingTrip key={activity.id + ':' + selection?.selection_revision} {...props} activity={activity}
            notices={entries} changed={changed}/>
          {atTerminus && next && <div className="driving-departure" aria-label="Turbytte">
            <span className="driving-role">Neste avgang</span>
            {departure}
            {openNext}
            {selectError && <p role="status">Turen kunne ikke åpnes. Prøv igjen.</p>}
          </div>}
        </div> : <div className="driving-period">
            <DrivingPeriodRows plan={plan} period={overview} now={now} activeId={activeId}/>
            <div className="driving-departure">
              <span className="driving-role">{overview.final ? 'Planlagt skiftslutt' : overview.title === 'Før første tur' ? 'Første avgang' : 'Neste avgang'}</span>
              {departure || <strong>{drivingTime(plan.final_end)}{endPlace(plan) && ' · ' + endPlace(plan)}</strong>}
              {!activity && !readyAtDeparture && openNext}
              {selectError && <p role="status">Turen kunne ikke åpnes. Prøv igjen.</p>}
              <NoticeStrip items={entries.filter(item => !item.positions.length)}/>
            </div>
          </div>}
      <footer className="driving-footer"><div>{atTerminus && <strong>{view.phase === 'remembered' ? 'Siste stopp registrert' : 'Siste stopp nådd'}</strong>}{region && (atTerminus ? <span>{region}</span> : <strong>{region}</strong>)}{props.connectionUnavailable ? <span role="status">Ingen forbindelse. Trafikkavvik kan være utdaterte.</span> : offline && <span>Trafikkavvik kan være utdaterte</span>}</div>
        <DrivingDeviceStatus/>
        {finishError && <span role="status">Avslutningen er uavklart. Hent turstatus eller prøv igjen.</span>}
        <div className="driving-footer-actions">
          <DrivingFullscreenButton enter={props.fullscreen} restore={props.restoreFullscreen}/>
          {activity && <button type="button" disabled={props.connectionUnavailable || finishPending || selecting || readyPending} onClick={() => void finishTrip()}>Avslutt tur</button>}
          {closingAllowed && <button type="button" disabled={props.connectionUnavailable || finishPending || selecting} onClick={() => void finishTrip(true)}>Avslutt siste tur og lukk skiftet</button>}
          <button type="button" onClick={back}>Til Dagen din</button>
        </div>
      </footer>
    </PositionAssistance>
  </main>, document.body);
}
