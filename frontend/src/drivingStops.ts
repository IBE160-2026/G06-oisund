import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePositionAssistance } from './PositionAssistance';
import { distanceMetres } from './positionSource';
import { StopProgression, type StopCall, type StopAssertion } from './stopProgression';
import { readStopProjection, usePositionAnchor, type PositionAnchorContinuity, type StopAuthority, type StopProjection } from './positionAnchorClient';

export type DrivingStopState = { calls: StopCall[]; position: number | null; phase: 'unknown' | 'remembered' | 'manual' | 'here' | 'moving' };
const emptyCalls: StopCall[] = [];

export function useStopTracking(calls: StopCall[], seed: StopAssertion | undefined, save: (estimate: StopAssertion, stop: StopCall) => void) {
  const access = usePositionAssistance();
  const source = access?.source;
  const engine = useRef<StopProgression | null>(null);
  const generation = useRef<number | undefined>(undefined);
  const saving = useRef(save);
  saving.current = save;
  const permission = useRef(access);
  permission.current = access;
  const [view, setView] = useState<DrivingStopState>({calls, position: null, phase: 'unknown'});

  useLayoutEffect(() => {
    engine.current = new StopProgression(calls);
    setView({calls, position: null, phase: 'unknown'});
    return () => { engine.current = null; };
  }, [calls]);

  const occurrence = seed?.occurrenceId;
  const basis = seed?.basis;
  const evidenceAt = seed?.evidenceAt;
  useLayoutEffect(() => {
    const located = calls.find(call => call.occurrence_id === occurrence);
    if (!engine.current || !located || !basis || evidenceAt === undefined || engine.current.read().estimate) return;
    engine.current.restore({occurrenceId: located.occurrence_id, basis, evidenceAt}, performance.now(), Date.now());
    setView({calls, position: located.position, phase: basis === 'manual' ? 'manual' : 'remembered'});
  }, [calls, occurrence, basis, evidenceAt]);

  useEffect(() => {
    if (!source || !calls.length) return;
    let listening = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const resume = () => {
      if (document.visibilityState === 'visible') void permission.current?.start('stops', () => listening);
    };
    const remember = () => setView(previous => previous.position === null || previous.phase === 'remembered'
      ? previous : {...previous, phase: 'remembered'});
    generation.current = undefined;
    const unwatch = source.subscribe('stops', {
      state(live, subscribed) {
        clearTimeout(retry);
        const disrupted = ['invalid', 'timeout', 'gap', 'clock', 'unavailable', 'denied'].includes(live.reason);
        if (disrupted || (!subscribed && generation.current !== undefined)) {
          engine.current?.interrupt();
          generation.current = undefined;
          remember();
        }
        if (!subscribed) {
          if (['gap', 'clock', 'timeout', 'unavailable'].includes(live.reason)) retry = setTimeout(resume, 3000);
          return;
        }
        if (generation.current !== live.generation) {
          generation.current = live.generation;
          engine.current?.bind(live.generation);
        }
      },
      fix(fix) {
        const tracker = engine.current;
        if (!tracker?.read().estimate) return;
        if (fix.accuracyM > 25) { tracker.invalidate('poor'); remember(); return; }
        const estimate = tracker.receive(fix, performance.now());
        const currentState = tracker.read();
        const located = calls.find(call => call.occurrence_id === currentState.estimate?.occurrenceId);
        if (!located?.coordinates) return;
        if (estimate) saving.current(estimate, located);
        const delta = distanceMetres(located.coordinates, fix);
        const unreliable = currentState.stale || ['reanchor', 'ambiguous'].includes(currentState.reason);
        const near = delta + fix.accuracyM <= 45;
        const outside = delta - fix.accuracyM >= 55;
        const phase = unreliable ? 'remembered' : near ? 'here'
          : outside ? ['range-end', 'protecting'].includes(currentState.reason) ? 'remembered' : 'moving' : null;
        setView(previous => ({calls, position: located.position,
          phase: phase ?? (previous.position === located.position ? previous.phase : 'here')}));
      },
    });
    resume();
    document.addEventListener('visibilitychange', resume);
    return () => {
      listening = false;
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', resume);
      unwatch();
      source.deactivate('stops');
    };
  }, [calls, source]);
  return view;
}

export function useDrivingStops(authority: StopAuthority, continuity: PositionAnchorContinuity) {
  const current = useRef(authority);
  current.current = authority;
  const [projection, setProjection] = useState<StopProjection | null>(null);
  const anchor = usePositionAnchor(authority, continuity, () => setProjection(null));
  const recoveryTried = useRef(false);
  useEffect(() => {
    if (!anchor.pending) recoveryTried.current = false;
    else if (!anchor.loading && !anchor.writing && !recoveryTried.current) {
      recoveryTried.current = true;
      void anchor.send(undefined, true);
    }
  }, [anchor.pending, anchor.loading, anchor.writing]);

  useEffect(() => {
    let active = true;
    const auth = current.current;
    void auth.request('/workdays/' + auth.workdayId + '/position-coordinates/' + auth.activityId).then(value => {
      if (!active) return;
      const route = readStopProjection(value, auth);
      if (!route.terminal) setProjection(route);
    }).catch(() => {});
    return () => { active = false; };
  }, [authority.workdayId, authority.activityId]);

  const prior = anchor.view?.anchor;
  const route = projection?.route;
  const seed = prior && route?.compatible && prior.activity_id === authority.activityId && prior.route_basis === route.basis
    ? {occurrenceId: prior.occurrence_id, basis: prior.origin, evidenceAt: Date.parse(prior.evidence_at)} : undefined;
  return useStopTracking(projection?.calls ?? emptyCalls, seed, (estimate, stop) => {
    if (!route || !stop.coordinates) return;
    void anchor.send({activity_id: authority.activityId, route_basis: route.basis,
      occurrence_id: estimate.occurrenceId, coordinate_revision: stop.coordinates.revision,
      origin: 'gps', evidence_at: new Date(estimate.evidenceAt).toISOString(), driving: true});
  });
}
