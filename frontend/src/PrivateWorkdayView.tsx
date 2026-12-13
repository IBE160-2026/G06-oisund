import { SelectedActivityDetails } from './SelectedActivityDetails';
import { useActivityChoice } from './useActivityChoice';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Plan } from './PrivateConfirmation';
import { PrivateDriving } from './PrivateDriving';
import { useDrivingFullscreen } from './useDrivingFullscreen';
import { PrivateBus } from './PrivateBus';
import { PrivateShiftStart } from './PrivateShiftStart';
import { PrivateDayOverview } from './PrivateDayOverview';
import { PrivateDayTools } from './PrivateDayTools';
import { PrivateTourCorrection } from './PrivateTourCorrection';
import { PrivateWeather } from './PrivateWeather';
import { referenceDestination, useFrozenRouteReferences } from './PrivateRouteReference';
import { OutcomeEditor, ProgressScreens, useWorkdayProgress } from './PrivateWorkdayProgress';
import { osloDateTime } from './dayOverview';
import type { NoticeController } from './PrivateNotices';
import { PrivateNoticeReader } from './PrivateNoticeReader';
import { PrivateAutomaticNotices } from './PrivateAutomaticNotices';
import { createPositionAnchorContinuity, type SavedStopAnchor } from './positionAnchorClient';
import { readDrivingResume, readDrivingTrip } from './drivingResume';
import { activityChoiceLabel } from './activityChoiceLabel';

type Props = {
  guardActivity: (value: boolean) => void; activityAvailability: (value: boolean) => void;
  plan: Plan; hidden: boolean; restored: boolean; activitiesOpen: boolean; toggleActivities: () => void;
  request: (path: string) => Promise<any>; mutation: (path: string, body: object) => Promise<any>;
  busy: boolean; suspended: boolean; drivingOffline: boolean; expired: () => void; planAvailable: boolean; busLocked: boolean;
  guardBus: (value: boolean) => void; guardSelection: (value: boolean) => void; guardStart: (value: boolean) => void; guardOutcome: (value: boolean) => void;
  notices: NoticeController; readerChanged: (value: boolean) => void;
  busAvailability: (value: boolean) => void; startAvailability: (value: boolean) => void;
  remove: () => void; closeView: () => void; showPreparation: () => void; shorten: (value: string) => void;
  validPlan: (value: any) => boolean; historicalDetails: ReactNode;
};
export function PrivateWorkdayView(props: Props) {
  const { plan } = props;
  const anchorContinuity = useMemo(createPositionAnchorContinuity, [plan.id]);
  const [readerOpen, setReaderOpen] = useState(false);
  const [automaticOpen, setAutomaticOpen] = useState(false);
  useEffect(() => { props.readerChanged(readerOpen || automaticOpen); return () => props.readerChanged(false); }, [readerOpen, automaticOpen]);
  const readerEntry = useRef<HTMLButtonElement>(null);
  const automaticEntry = useRef<HTMLButtonElement>(null);
  const [progressLocked, setProgressLocked] = useState(false);
  const [startReview, setStartReview] = useState(false);
  const [driving, setDriving] = useState(props.restored);
  const [resumeBusy, setResumeBusy] = useState(false);
  const [drivingMessage, setDrivingMessage] = useState('');
  const [returnUnconfirmed, setReturnUnconfirmed] = useState(false);
  const resumeGeneration = useRef(0);
  const opening = useRef(false);
  const openingWrite = useRef<Promise<void> | undefined>(undefined);
  const leaving = useRef<Promise<void> | undefined>(undefined);
  const navigation = useRef({ request: props.request, mutation: props.mutation });
  navigation.current = { request: props.request, mutation: props.mutation };
  const fullscreen = useDrivingFullscreen();
  const [correction, setCorrection] = useState<SavedStopAnchor>();

  const lockProgress = useCallback((value: boolean) => { setProgressLocked(value); props.guardOutcome(value); }, [props.guardOutcome]);

  const progress = useWorkdayProgress({ id: plan.id, content: plan.draft, expiresAt: plan.expires_at, validPlan: props.validPlan, request: props.request, mutation: props.mutation, expired: props.expired, suspended: props.suspended, driving, lock: lockProgress, shorten: props.shorten });
  const loadProgress = useRef(progress.load);
  loadProgress.current = progress.load;
  useEffect(() => { if (startReview && progress.terminal) { setStartReview(false); progress.setScreen('recap'); } }, [startReview, progress.terminal]);
  const refresh = () => { void progress.load(); };
  const request = props.request;
  const mutation = async (path: string, body: object) => {
    try { const value = await props.mutation(path, body); refresh(); return value; }
    catch (error) { refresh(); throw error; }
  };
  const lifecycle = progress.snapshot?.lifecycle;
  const bus = progress.snapshot?.bus;
  const busKnown = !!bus?.physical_bus;
  const visible = props.planAvailable && !!progress.snapshot;
  const choice = useActivityChoice({
    id: plan.id, expiresAt: plan.expires_at, request, suspended: props.suspended,
    mutation: async (path, body) => {
      try { return await props.mutation(path, body); }
      catch (error: any) {
        if (error?.apiDetail === 'Skiftet er avsluttet. Planen er skrivebeskyttet.') refresh();
        throw error;
      }
    },
    expired: props.expired, lock: props.guardActivity, availability: props.activityAvailability, shorten: props.shorten,
  }, plan, progress.terminal, progress.pending?.kind === 'close' || props.busLocked && !progressLocked);
  const { viewedActivityId, choose } = choice;
  const [activeActivityId, setActiveActivityId] = useState<string>();
  const viewedIndex = plan.draft.activities.findIndex(activity => activity.id === viewedActivityId);
  const viewedActivity = plan.draft.activities[viewedIndex];
  const readingActivities = visible && props.activitiesOpen && !props.hidden && !props.suspended && !driving;
  useEffect(() => {
    setActiveActivityId(undefined);
    if (!readingActivities || lifecycle?.state !== 'active') return;
    let current = true;
    void navigation.current.request('/workdays/' + plan.id + '/driving-trip').then(value => {
      const trip = readDrivingTrip(value, plan.id);
      if (current && trip?.active) setActiveActivityId(trip.activity_id);
    }).catch(() => {});
    return () => { current = false; };
  }, [plan.id, readingActivities, lifecycle?.state]);
  const driveMounted = driving && busKnown && visible && !props.hidden && (!props.suspended || props.drivingOffline) && lifecycle?.state === 'active';
  async function setPointer(workdayId: string | null) {
    const { request, mutation } = navigation.current;
    const pointer = readDrivingResume(await request('/driving-resume'));
    if (workdayId === null && pointer.workday_id !== plan.id) return;
    const written = readDrivingResume(await mutation('/driving-resume', {workday_id: workdayId, revision: pointer.revision}));
    if (written.workday_id !== workdayId || written.revision !== pointer.revision + 1) throw Error();
  }
  const closeDriving = useCallback(() => {
    resumeGeneration.current++;
    fullscreen.leave();
    setDriving(false);
    setResumeBusy(false);
    void loadProgress.current(true);
    if (!leaving.current) leaving.current = Promise.resolve(openingWrite.current).catch(() => {}).then(() => setPointer(null)).then(() => {
      setDrivingMessage('');
      setReturnUnconfirmed(false);
    }).catch(() => {
      setDrivingMessage('Returen kunne ikke bekreftes. Prøv å lagre «Dagen din» igjen.');
      setReturnUnconfirmed(true);
    }).finally(() => { leaving.current = undefined; });
    window.setTimeout(() => dayTitle.current?.focus(), 0);
  }, [fullscreen.leave, plan.id]);
  function drivingHistory() {
    // Give Android Back an in-app target without putting plan data in the URL.
    if (!history.state?.bussassistentDriving) history.pushState({ ...history.state, bussassistentDriving: true }, '');
  }
  async function openDriving() {
    if (!busKnown || props.suspended || props.hidden || opening.current) return;
    opening.current = true;
    const generation = ++resumeGeneration.current;
    setDrivingMessage('');
    setResumeBusy(true);
    try {
      await leaving.current;
      if (generation !== resumeGeneration.current) return;
      openingWrite.current = setPointer(plan.id);
      await openingWrite.current;
      if (generation !== resumeGeneration.current) return;
      drivingHistory();
      setDriving(true);
      setReturnUnconfirmed(false);
    } catch {
      if (generation === resumeGeneration.current) {
        fullscreen.leave();
        setDrivingMessage('Kjøring kunne ikke åpnes. Kontroller tilgang og internnummer og prøv igjen.');
        refresh();
      }
    } finally {
      opening.current = false;
      openingWrite.current = undefined;
      if (generation === resumeGeneration.current) setResumeBusy(false);
    }
  }
  function backToDay() {
    if (history.state?.bussassistentDriving) history.back();
    else closeDriving();
  }
  useEffect(() => {
    if (!driving && !resumeBusy) return;
    window.addEventListener('popstate', closeDriving);
    return () => window.removeEventListener('popstate', closeDriving);
  }, [driving, resumeBusy, closeDriving]);
  useEffect(() => { if (driveMounted) { drivingHistory(); fullscreen.restore(); } }, [driveMounted, fullscreen.restore]);
  useEffect(() => {
    if (!props.hidden && !props.suspended) return;
    resumeGeneration.current++;
    setResumeBusy(false);
  }, [props.hidden, props.suspended]);
  useEffect(() => () => { resumeGeneration.current++; }, []);
  useEffect(() => {
    if (progress.terminal || bus && !busKnown) setDriving(false);
    if (progress.terminal || bus && !busKnown) fullscreen.leave();
  }, [progress.terminal, props.hidden, props.suspended, visible, busKnown, bus, fullscreen.leave]);
  const notices = props.notices;
  const special = readerOpen || automaticOpen || progress.screen !== 'day' || startReview || notices.screen !== 'day';
  const startChanged = useCallback(() => { void progress.load(); }, [plan.id]);
  const startEntry = useRef<HTMLButtonElement>(null);
  const dayTitle = useRef<HTMLHeadingElement>(null);
  const busSection = useRef<HTMLDivElement>(null);
  const focusBus = () => busSection.current?.querySelector('input')?.focus();
  const [focusStart, setFocusStart] = useState(false);
  // The parent releases the bus edit lock after the save receipt. A single
  // animation frame can still find a disabled button on a busy device.
  useEffect(() => {
    if (!focusStart) return;
    if (props.hidden || props.suspended || special || !startEntry.current) { setFocusStart(false); return; }
    if (startEntry.current.disabled) return;
    startEntry.current.focus();
    setFocusStart(false);
  }, [focusStart, props.busLocked, props.busy, progressLocked, progress.busy, props.hidden, props.suspended, special]);
  function readyToStart() {
    if (lifecycle?.state !== 'confirmed' || !startEntry.current) return false;
    setFocusStart(true);
    return true;
  }
  useEffect(() => { if (!driving && !props.hidden && progress.screen === 'day') dayTitle.current?.focus(); }, [driving, props.hidden, progress.screen]);
  const routes = useFrozenRouteReferences({workdayId:plan.id, serviceDate:plan.draft.service_date, expiresAt:plan.expires_at,
    request, expired:props.expired, available:visible && !props.hidden && props.activitiesOpen});
  const destinations = new Map(routes.references.map(reference => [reference.activity_id, referenceDestination(reference)]));
  const busForm = <PrivateBus id={plan.id} expiresAt={plan.expires_at} request={request} mutation={mutation} readOnly={progress.terminal} suspended={props.suspended} expired={props.expired} lock={props.guardBus} availability={props.busAvailability} factsAvailable={visible} afterSave={readyToStart} shorten={props.shorten} />;
  return <section hidden={props.hidden} aria-label="Bekreftet plan">
    {driveMounted && lifecycle && <PrivateDriving visible={driving} connectionUnavailable={props.drivingOffline} plan={plan} lifecycle={lifecycle} request={request} mutation={props.mutation}
      expired={props.expired} anchorContinuity={anchorContinuity} correction={correction}
      fullscreen={fullscreen.enter} restoreFullscreen={fullscreen.wanted}
      closed={backToDay} unavailable={backToDay} back={backToDay} />}
    {driving && !driveMounted && !props.suspended && <div role="status">
      {!progress.busy && !progress.snapshot && progress.message ? <>
        {progress.message} <button type="button" onClick={refresh}>Prøv igjen</button>
        <button type="button" onClick={closeDriving}>Til Dagen din</button>
      </> : 'Gjenopptar kjøring …'}
    </div>}
    <div hidden={driving || resumeBusy}>
    <PrivateNoticeReader id={plan.id} expiresAt={plan.expires_at} open={readerOpen && !props.hidden} available={visible} suspended={props.suspended} request={props.request} expired={props.expired} shorten={props.shorten} back={() => { setReaderOpen(false); notices.navigate('day'); progress.setScreen('day'); window.setTimeout(() => readerEntry.current?.focus(), 0); }} maintenance={() => { setReaderOpen(false); if (notices.screen === 'day') notices.open(); else window.setTimeout(() => notices.title.current?.focus(), 0); }} />
    <PrivateAutomaticNotices plan={plan} open={automaticOpen && !props.hidden} available={visible} suspended={props.suspended} request={props.request} mutation={props.mutation} expired={props.expired} shorten={props.shorten} back={() => { setAutomaticOpen(false); if (notices.screen === 'day') window.setTimeout(() => automaticEntry.current?.focus(), 0); }} />
    <div hidden={readerOpen || automaticOpen || startReview || notices.screen !== 'day'}><ProgressScreens progress={progress} content={plan.draft} classifications={plan.classifications} suspended={props.suspended} showPreparation={props.showPreparation} showDay={() => { progress.setScreen('day'); }} leaveLocked={props.busy || props.busLocked || progressLocked} factsAvailable={visible} compact={progress.screen === 'day' && !props.activitiesOpen} /></div>
    <div hidden={special}>
      <header className="workday-heading"><div><h2 ref={dayTitle} tabIndex={-1}>Dagen din</h2>
        {visible ? <p>Bekreftet plan · {plan.draft.service_date} · versjon {plan.source_revision}</p> : <p>Kontrollerer plantilgang …</p>}
        </div><PrivateWeather request={request} open={!special && !props.hidden && !props.suspended}/></header>
    </div>
    <div hidden={readerOpen || automaticOpen || notices.screen !== 'day' || progress.screen !== 'day' || progress.terminal && !props.busLocked}><PrivateShiftStart id={plan.id} expiresAt={plan.expires_at} blocked={props.busy || props.busLocked || progressLocked || progress.busy} reviewing={startReview} review={setStartReview} startEntry={startEntry} plannedStart={plan.draft.activities[0].start!} request={request} mutation={mutation} readOnly={progress.terminal} suspended={props.suspended} expired={props.expired} lock={props.guardStart} availability={props.startAvailability} factsAvailable={visible} bus={bus} busForm={startReview && !busKnown ? busForm : undefined} changed={startChanged} started={openDriving} enterFullscreen={fullscreen.enter} leaveFullscreen={fullscreen.leave} shorten={props.shorten} /></div>
    <div hidden={special}>
      <div>
        {lifecycle?.state === 'active' && <div className="controls" aria-label="Aktivt skift">
          {!busKnown && <p role="status">Buss ikke registrert. <button onClick={focusBus}>Registrer internnummer</button></p>}
          <button disabled={!busKnown || resumeBusy || props.suspended || props.busLocked || progressLocked}
            onClick={() => { fullscreen.enter(); void openDriving(); }}>Gjenoppta kjøring</button>
          <PrivateTourCorrection plan={plan} request={request} mutation={props.mutation} expired={props.expired} continuity={anchorContinuity}
            available={visible && busKnown && !resumeBusy && !props.suspended} guard={props.guardSelection}
            saved={setCorrection} selected={() => { void openDriving(); }} />
          <button disabled={!visible || progress.snapshot?.lifecycle.state !== 'active' || props.busLocked || progressLocked || progress.busy || props.suspended} onClick={e => void progress.beginClose('ended', e.currentTarget)}>Avslutt skift</button>
          <button disabled={!visible || progress.snapshot?.lifecycle.state !== 'active' || props.busLocked || progressLocked || progress.busy || props.suspended} onClick={e => void progress.beginClose('aborted', e.currentTarget)}>Avbryt skift</button>
        </div>}

        {progress.terminal && visible && <><p>Skiftet er {progress.snapshot!.lifecycle.state === 'ended' ? 'avsluttet' : 'avbrutt'}. Dagen er skrivebeskyttet.</p><p>Fysisk buss: {progress.snapshot!.bus.physical_bus ?? 'Ukjent'}</p><button onClick={() => progress.setScreen('recap')}>Åpne oppsummering</button></>}
      </div>
      {drivingMessage && <p role="status">{drivingMessage} {returnUnconfirmed && <button onClick={closeDriving}>Lagre Dagen din</button>}</p>}
      <section className="workday-tools" aria-label="Førerverktøy">
        <div className="controls">
          <button ref={readerEntry} disabled={props.suspended || !visible} onClick={() => setReaderOpen(true)}>Les avvik for linjer og datoer</button>
          <button ref={automaticEntry} disabled={props.suspended || !visible} onClick={() => setAutomaticOpen(true)}>Automatiske avvik</button>
          <button id="notice-entry-day" ref={notices.entry} disabled={props.suspended} onClick={notices.open}>Manuelt vedlikeholdte avvik</button>
        </div>
        {(notices.dirty || notices.pending) && <p>Åpne avvik for å fortsette med det lagrede forslaget eller forsøket.</p>}
        <PrivateDayTools request={request} expiresAt={plan.expires_at} available={visible && !props.hidden && !special && !props.suspended}/>
        {lifecycle?.state === 'confirmed' && <PrivateTourCorrection preparing plan={plan} request={request} mutation={props.mutation}
          expired={props.expired} continuity={anchorContinuity} available={visible && !props.suspended}
          guard={props.guardSelection} saved={setCorrection}/>}
      </section>
      <div ref={busSection} hidden={progress.terminal && !props.busLocked}>{(!startReview || busKnown) && busForm}</div>
      {(!choice.available || visible && (props.activitiesOpen || choice.unsettled)) && choice.actions}
      {visible && <>
        <button type="button" className="day-list-toggle" aria-expanded={props.activitiesOpen} aria-controls={'planned-' + plan.id}
          onClick={props.toggleActivities}>{props.activitiesOpen ? 'Skjul planlagte aktiviteter' : 'Vis planlagte aktiviteter (' + plan.draft.activities.length + ')'}</button>
        <div id={'planned-' + plan.id} hidden={!props.activitiesOpen}>
          {props.activitiesOpen && <>
            <div className="private-activity-selection">
            <label>Åpne aktivitet<select disabled={choice.disabled} value={viewedActivityId ?? ''} onChange={event => choose(event.target.value)}>
              <option disabled value="">Velg aktivitet</option>
              {plan.draft.activities.map((activity, index) => <option value={activity.id} key={activity.id}>
                {index + 1}. {activityChoiceLabel(activity, plan.classifications[activity.id])}
              </option>)}
            </select></label>
            {lifecycle?.state === 'active' && <p>Aktiv kjøring: {activeActivityId
              ? activityChoiceLabel(plan.draft.activities.find(activity => activity.id === activeActivityId), plan.classifications[activeActivityId])
              : 'Ingen bekreftet aktiv kjøring'}</p>}
            {viewedActivity && <section className="selected-activity" aria-label="Åpnet aktivitet" data-selected-activity-id={viewedActivity.id}>
              <SelectedActivityDetails content={plan.draft} classifications={plan.classifications} activityId={viewedActivity.id}
                readOnly={progress.terminal} preview={!progress.terminal && viewedActivity.id !== choice.savedId} />
              <div className="controls">
                <button type="button" disabled={choice.disabled || viewedIndex === 0} onClick={() => choose(plan.draft.activities[viewedIndex - 1].id)}>Forrige aktivitet</button>
                <button type="button" disabled={choice.disabled || viewedIndex === plan.draft.activities.length - 1} onClick={() => choose(plan.draft.activities[viewedIndex + 1].id)}>Neste aktivitet</button>
              </div>
              <OutcomeEditor key={viewedActivity.id} progress={progress} activityId={viewedActivity.id} suspended={props.suspended || choice.unsettled} />
            </section>}
            </div>
            <PrivateDayOverview readOnly={progress.terminal} selectedId={progress.terminal ? viewedActivityId : choice.savedId} destinations={destinations} content={plan.draft} classifications={plan.classifications}
            finalEnd={plan.final_end} expiresAt={plan.expires_at} outcomes={progress.snapshot?.outcomes.outcomes}/>
          </>}
        </div>
        <details className="day-confirmed-details"><summary>Bekreftede detaljer og historisk kilde</summary>{props.historicalDetails}</details>
        <details><summary>Godtatte ukjente fakta</summary><ul>{plan.unknowns.map(item => <li key={item.id}>{item.label}</li>)}</ul></details>
        <p>Bekreftet {osloDateTime(plan.confirmed_at)}. Planen utløper {osloDateTime(plan.expires_at)}.</p>
      </>}
      <div className="controls">
        <button disabled={!visible || props.busLocked || progressLocked || props.suspended} onClick={props.remove}>Slett bekreftet plan</button>
        <button disabled={props.busy || props.suspended || props.busLocked || progressLocked} onClick={props.closeView}>Lukk planen</button>
      </div>
    </div>
    </div>
  </section>;
}
