import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePositionAssistance } from './PositionAssistance';
import { distanceMetres, fixAge, RAW_FIX_GAP_MS } from './positionSource';
import { StopProgression, StopRecovery, type StopCall, type StopAssertion } from './stopProgression';
import { readStopProjection, usePositionAnchor, type PositionAnchorContinuity, type StopAuthority, type StopProjection } from './positionAnchorClient';
import type { RoadRoute } from './roadLimits';

export type DrivingStopState = { calls: StopCall[]; position: number | null; phase: 'unknown' | 'remembered' | 'manual' | 'here' | 'moving' | 'located-between' };
const emptyCalls: StopCall[] = [];

export function drivingRoadRoute(calls: readonly StopCall[]): RoadRoute {
  return calls.flatMap(call => call.path_from_previous ? [call.path_from_previous] : []);
}

export function useStopTracking(calls: StopCall[], seed: StopAssertion | undefined, save: (estimate: StopAssertion, stop: StopCall) => void, ready = true) {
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
    if (!engine.current || !located || !basis || evidenceAt === undefined
      || basis === 'gps' && engine.current.read().estimate) return;
    engine.current.restore({occurrenceId: located.occurrence_id, basis, evidenceAt}, performance.now(), Date.now());
    setView({calls, position: located.position, phase: basis === 'manual' ? 'manual' : 'remembered'});
  }, [calls, occurrence, basis, evidenceAt]);

  useEffect(() => {
    if (!ready || !source || !calls.length) return;
    const recovery = new StopRecovery();
    let listening = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const resume = () => {
      if (document.visibilityState === 'visible') void permission.current?.start('stops', () => listening);
    };
    const remember = () => {
      const occurrence = engine.current?.read().estimate?.occurrenceId;
      const position = calls.find(call => call.occurrence_id === occurrence)?.position ?? null;
      setView(previous => previous.position === position && previous.phase === (position === null ? 'unknown' : 'remembered')
        ? previous : {calls, position, phase: position === null ? 'unknown' : 'remembered'});
    };
    generation.current = undefined;
    const unwatch = source.subscribe('stops', {
      state(live, subscribed) {
        clearTimeout(retry);
        const disrupted = ['invalid', 'timeout', 'gap', 'clock', 'unavailable', 'denied'].includes(live.reason);
        if (disrupted || (!subscribed && generation.current !== undefined)) {
          engine.current?.interrupt();
          recovery.clear();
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
        if (!tracker) return;
        const age = fixAge(fix, performance.now());
        if (fix.accuracyM > 25 || age < 0 || age >= RAW_FIX_GAP_MS) {
          tracker.invalidate(fix.accuracyM > 25 ? 'poor' : 'stale');
          recovery.clear();
          remember();
          return;
        }
        const estimate = tracker.receive(fix, performance.now());
        const currentState = tracker.read();
        const located = calls.find(call => call.occurrence_id === currentState.estimate?.occurrenceId);
        if (estimate && located) saving.current(estimate, located);
        const delta = located?.coordinates ? distanceMetres(located.coordinates, fix) : Infinity;
        const unreliable = currentState.stale || ['reanchor', 'ambiguous'].includes(currentState.reason);
        const near = delta + fix.accuracyM <= 45;
        const outside = delta - fix.accuracyM >= 55;
        const travelling = !unreliable && currentState.reason === 'tracking' && tracker.supportsTravel();
        const wasBetweenStops = recovery.betweenStops;
        // Keep the recovery trace warm while the selected leg supplies the
        // display. Its projected position never becomes a stored occurrence.
        const canRecover = !estimate && currentState.reason !== 'protecting';
        const match = canRecover ? recovery.locate(calls, located?.position ?? 0, fix) : undefined;
        if (canRecover && (!located?.coordinates || unreliable || !travelling && (outside || wasBetweenStops))) {
          if (match?.atStop) {
            const recovered: StopAssertion = {occurrenceId: match.call.occurrence_id, basis: 'gps', evidenceAt: fix.acquiredAt};
            tracker.restore(recovered, performance.now());
            recovery.clear();
            if (located?.position !== match.call.position) saving.current(recovered, match.call);
            setView({calls, position: match.call.position, phase: 'here'});
          } else if (match) setView({calls, position: match.call.position, phase: 'located-between'});
          else remember();
          return;
        }
        if (!canRecover) recovery.clear();
        if (!located) return;
        const phase = unreliable ? 'remembered' : travelling && (outside || wasBetweenStops) ? 'moving'
          : near ? 'here' : outside ? 'remembered' : null;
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
  }, [calls, source, access?.retry, ready]);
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
  return useStopTracking(route?.compatible ? projection?.calls ?? emptyCalls : emptyCalls, seed, (estimate, stop) => {
    if (!route?.compatible || !stop.coordinates) return;
    void anchor.send({activity_id: authority.activityId, route_basis: route.basis,
      occurrence_id: estimate.occurrenceId, coordinate_revision: stop.coordinates.revision,
      origin: 'gps', evidence_at: new Date(estimate.evidenceAt).toISOString(), driving: true});
  }, !!anchor.view && !anchor.loading);
}
