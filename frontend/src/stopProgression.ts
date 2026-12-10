import { distanceMetres, fixAge, RAW_FIX_GAP_MS, type PositionFix } from './positionSource.ts';

export type StopPoint = {
  latitude: number; longitude: number; revision: string; mapping_revision: string;
  stop_place_version: string; quay_version: string;
};
type PathPoint = readonly [latitude: number, longitude: number];
export type StopCall = {
  position: number; occurrence_id: string; name: string | null;
  stop_place_id: string | null; quay_id: string | null;
  arrival: { utc: string | null; calendar_time: string | null } | null;
  departure: { utc: string | null; calendar_time: string | null } | null;
  coordinates: StopPoint | null; coordinate_issue: string | null;
  path_from_previous?: readonly PathPoint[];
};
type Reason = 'waiting' | 'protecting' | 'tracking' | 'poor' | 'stale' | 'ambiguous' | 'reanchor' | 'range-end' | 'manual';
export type StopAssertion = { occurrenceId: string; basis: 'manual' | 'gps'; evidenceAt: number };
export type StopProgress = {
  assertion: StopAssertion | null; estimate: StopAssertion | null; stale: boolean; reason: Reason;
};

// Conservative trial values. These gates require qualification on the
// supported carriageway/stop layout and device before real GPS use.
export const MANUAL_PROTECTION_MS = 20_000;
const WINDOW_MS = 30_000;
// Keep the full qualification span even with one fix per second.
const MAX_SAMPLES = 64;
const MIN_SPAN_MS = 6_000;
const ACCURACY_LIMIT_M = 30;
const ENTER_RADIUS_M = 45;
const LEAVE_RADIUS_M = 55;
const CORRIDOR_MARGIN_M = 45;
const COMPETITOR_MARGIN_M = 14;
const MAX_SPEED_MPS = 35;
const PATH_MARGIN_M = 35;
const STOP_PATH_MARGIN_M = 8;
const DEVIATION_SPAN_MS = 2_000;
const DEVIATION_FIXES = 3;

export function validStopPaths(calls: readonly StopCall[]) {
  let count = 0;
  return calls.every((call, index) => {
    const path = call.path_from_previous;
    if (path === undefined) return true;
    if (index === 0 || !Array.isArray(path) || path.length < 2 || path.length > 512) return false;
    count += path.length;
    return count <= 8192 && path.every(point => Array.isArray(point) && point.length === 2
      && Number.isFinite(point[0]) && Math.abs(point[0]) <= 90
      && Number.isFinite(point[1]) && Math.abs(point[1]) <= 180);
  });
}

function pathOffset(path: readonly PathPoint[], fix: Pick<PositionFix, 'latitude' | 'longitude'>,
  ordered?: {min: number; max: number}) {
  const scale = 111_195;
  const east = scale * Math.cos(fix.latitude * Math.PI / 180);
  let length = 0;
  let best = {distance: Infinity, offset: 0};
  for (let index = 1; index < path.length; index++) {
    const [fromLat, fromLon] = path[index - 1], [toLat, toLon] = path[index];
    const x = (fromLon - fix.longitude) * east, y = (fromLat - fix.latitude) * scale;
    const dx = (toLon - fromLon) * east, dy = (toLat - fromLat) * scale;
    const square = dx * dx + dy * dy;
    if (!square) continue;
    const part = Math.max(0, Math.min(1, -(x * dx + y * dy) / square));
    const distance = Math.hypot(x + part * dx, y + part * dy);
    const segment = Math.sqrt(square);
    const offset = length + part * segment;
    if ((!ordered || offset >= ordered.min && offset <= ordered.max) && distance < best.distance) best = {distance, offset};
    length += segment;
  }
  return {...best, length};
}

function nearStopPath(call: StopCall, fix: PositionFix) {
  const path = call.path_from_previous;
  if (!path || !call.coordinates) return true;
  const platformOffset = pathOffset(path, call.coordinates).distance;
  const projected = pathOffset(path, fix);
  // Limit the extra lateral allowance so a less precise fix on a nearby
  // parallel road cannot qualify an arrival solely through its error radius.
  const lateralAllowance = Math.max(STOP_PATH_MARGIN_M, platformOffset) + Math.min(fix.accuracyM, STOP_PATH_MARGIN_M);
  return Number.isFinite(platformOffset)
    && projected.length - projected.offset + fix.accuracyM <= ENTER_RADIUS_M
    && projected.distance <= lateralAllowance;
}

function routeMeasure(start: StopPoint, target: StopPoint, path: readonly PathPoint[] | undefined, fix: PositionFix,
  ordered?: {min: number; max: number}) {
  if (path) {
    const projected = pathOffset(path, fix, ordered);
    return {fromStart: projected.offset, toEnd: projected.length - projected.offset,
      within: projected.distance <= PATH_MARGIN_M + fix.accuracyM, length: projected.length};
  }
  const length = distanceMetres(start, target);
  const fromStart = distanceMetres(start, fix), toEnd = distanceMetres(target, fix);
  return {fromStart, toEnd, within: fromStart + toEnd <= length + CORRIDOR_MARGIN_M + fix.accuracyM, length};
}

type SegmentEvidence = {
  fix: PositionFix; furthest: number; pending?: {fix: PositionFix; offset: number};
  deviation?: {since: number; count: number};
};

function contradictSegment(evidence: SegmentEvidence, fix: PositionFix) {
  const since = evidence.deviation?.since ?? fix.acquiredAt;
  const count = (evidence.deviation?.count ?? 0) + 1;
  if (count >= DEVIATION_FIXES && fix.acquiredAt - since >= DEVIATION_SPAN_MS) return;
  return {fix: evidence.fix, furthest: evidence.furthest, deviation: {since, count}};
}

function plausibleStep(previous: PositionFix, fix: PositionFix) {
  return distanceMetres(previous, fix) <= travelBudget(previous, fix);
}

function travelBudget(previous: PositionFix, fix: PositionFix) {
  return (fix.acquiredAt - previous.acquiredAt) / 1_000 * MAX_SPEED_MPS + previous.accuracyM + fix.accuracyM;
}

function interiorMeasure(measure: ReturnType<typeof routeMeasure>, fix: PositionFix) {
  return measure.within && measure.fromStart + fix.accuracyM < measure.length && measure.toEnd + fix.accuracyM < measure.length;
}

function continueSegment(evidence: SegmentEvidence, start: StopPoint, target: StopPoint,
  path: readonly PathPoint[] | undefined, fix: PositionFix, interior = false) {
  const uncertainty = evidence.fix.accuracyM + fix.accuracyM;
  const {pending} = evidence;
  const followsPending = pending && plausibleStep(pending.fix, fix);
  const pendingReach = followsPending ? pending.offset + travelBudget(pending.fix, fix) : 0;
  const measure = routeMeasure(start, target, path, fix, {
    min: evidence.furthest - uncertainty,
    max: Math.max(evidence.furthest + travelBudget(evidence.fix, fix), pendingReach),
  });
  if ((interior ? interiorMeasure(measure, fix) : measure.within) && measure.fromStart >= evidence.furthest - uncertainty) {
    // Confirm progress with the next fix before raising the lower bound. A
    // single fix can project far forward on a nearby turn of the same path.
    const confirmed = followsPending
      && measure.fromStart >= pending.offset - pending.fix.accuracyM - fix.accuracyM ? pending : undefined;
    return {fix: confirmed?.fix ?? evidence.fix, furthest: Math.max(evidence.furthest, confirmed?.offset ?? 0),
      pending: {fix, offset: measure.fromStart}};
  }
  return contradictSegment(evidence, fix);
}

export function recoveryStop(calls: readonly StopCall[], after: number, fix: PositionFix): StopCall | undefined {
  if (fix.accuracyM > 25 || calls.some(call => call.position > after && !call.coordinates)) return;
  const near = calls.filter(call => call.coordinates && distanceMetres(call.coordinates, fix) <= ENTER_RADIUS_M + fix.accuracyM);
  if (near.length !== 1) return;
  const call = near[0];
  if (call.position > after && call.quay_id && call.stop_place_id
      && !calls.some(other => other !== call && other.quay_id === call.quay_id)
      && distanceMetres(call.coordinates!, fix) + fix.accuracyM <= ENTER_RADIUS_M && nearStopPath(call, fix)) return call;
}

function approachingSegments(calls: readonly StopCall[], samples: readonly PositionFix[], arriving?: StopCall) {
  return calls.slice(0, -1).filter((call, index) => {
    const destination = calls[index + 1];
    if (arriving && destination !== arriving) return false;
    const start = call.coordinates, end = destination.coordinates;
    if (!start || !end) return false;
    const path = destination.path_from_previous;
    const tail: {fix: PositionFix; fromStart: number; toEnd: number}[] = [];
    for (let i = samples.length - 1; i >= 0; i--) {
      const fix = samples[i];
      const {fromStart, toEnd, within, length} = routeMeasure(start, end, path, fix);
      if (!within || (!arriving && fromStart + fix.accuracyM >= length) || toEnd + fix.accuracyM >= length) break;
      const newer = tail.at(-1);
      if (newer) {
        const uncertainty = fix.accuracyM + newer.fix.accuracyM;
        const along = toEnd - newer.toEnd;
        if (along < -uncertainty || along > travelBudget(fix, newer.fix)) break;
      }
      tail.push({fix, fromStart, toEnd});
    }
    const last = tail[0], first = tail.at(-1);
    if (!first || tail.length < 3 || last.fix.acquiredAt - first.fix.acquiredAt < MIN_SPAN_MS) return false;
    const uncertainty = first.fix.accuracyM + last.fix.accuracyM;
    return last.fromStart - first.fromStart > uncertainty
      && first.toEnd - last.toEnd > uncertainty + COMPETITOR_MARGIN_M;
  });
}

export class StopRecovery {
  private candidate?: StopCall;
  private samples: PositionFix[] = [];
  private movement: PositionFix[] = [];
  private segment?: { call: StopCall; evidence: SegmentEvidence };

  get betweenStops() { return this.segment !== undefined; }

  clear() { this.candidate = undefined; this.samples = []; this.movement = []; this.segment = undefined; }

  locate(calls: readonly StopCall[], after: number, fix: PositionFix) {
    const previous = this.movement.at(-1);
    if (previous && (previous.generation !== fix.generation || fix.acquiredAt <= previous.acquiredAt
        || fix.acquiredAt - previous.acquiredAt >= RAW_FIX_GAP_MS)) {
      this.clear();
    } else if (previous && !plausibleStep(previous, fix) && (!this.segment || !plausibleStep(this.segment.evidence.fix, fix))) {
      const segment = this.segment;
      const evidence = segment && contradictSegment(segment.evidence, fix);
      // An implausible fix cannot start or contribute to an arrival trace.
      this.candidate = undefined;
      this.samples = [];
      if (segment && evidence && segment.call.position >= after) {
        this.segment = {call: segment.call, evidence};
        return {call: segment.call, atStop: false};
      }
      this.clear();
      return;
    }
    const movement = [...this.movement.filter(sample => fix.acquiredAt - sample.acquiredAt <= WINDOW_MS), fix].slice(-MAX_SAMPLES);
    const stop = this.observe(calls, after - 1, fix);
    this.movement = movement;
    const populated = calls.every(call => call.coordinates);
    const arriving = recoveryStop(calls, after - 1, fix);
    // A coherent approach plus a unique nearby platform qualifies a brief
    // arrival, including when the bus does not remain in range for six seconds.
    const arrival = stop ?? (populated && arriving && approachingSegments(calls, movement, arriving)
      .some(call => call.position >= after - 1) ? arriving : undefined);
    if (arrival) {
      this.segment = undefined;
      return {call: arrival, atStop: true};
    }
    const nearby = calls.filter(call => call.coordinates && distanceMetres(call.coordinates, fix) <= ENTER_RADIUS_M + fix.accuracyM);
    const approaches = populated ? approachingSegments(calls, movement) : [];
    const call = approaches.length <= 1 ? approaches[0] ?? this.segment?.call : undefined;
    const target = call && calls[calls.indexOf(call) + 1];
    if (populated && call && call.position >= after && call.coordinates && target?.coordinates
        && (!nearby.length || this.segment?.call === call)
        && nearby.every(stop => stop === call || stop === target)) {
      const same = this.segment?.call === call ? this.segment : undefined;
      const measure = routeMeasure(call.coordinates, target.coordinates, target.path_from_previous, fix);
      const evidence = same ? continueSegment(same.evidence, call.coordinates, target.coordinates, target.path_from_previous, fix, true)
        : interiorMeasure(measure, fix)
          ? {fix, furthest: measure.fromStart} : undefined;
      if (evidence) {
        this.segment = {call, evidence};
        return {call, atStop: false};
      }
    }
    this.segment = undefined;
  }

  observe(calls: readonly StopCall[], after: number, fix: PositionFix) {
    const candidate = recoveryStop(calls, after, fix);
    const previous = this.samples.at(-1);
    const jump = previous && !plausibleStep(previous, fix);
    if (!candidate || candidate !== this.candidate || previous?.generation !== fix.generation
        || previous && (fix.acquiredAt <= previous.acquiredAt || fix.acquiredAt - previous.acquiredAt >= RAW_FIX_GAP_MS || jump)) {
      this.candidate = undefined;
      this.samples = [];
    }
    if (!candidate || jump) return;
    this.candidate = candidate;
    this.samples = [...this.samples.filter(sample => fix.acquiredAt - sample.acquiredAt <= WINDOW_MS), fix].slice(-MAX_SAMPLES);
    return this.samples.length >= 3 && fix.acquiredAt - this.samples[0].acquiredAt >= MIN_SPAN_MS ? candidate : undefined;
  }
}

export class StopProgression {
  private state: StopProgress = { assertion: null, estimate: null, stale: false, reason: 'waiting' };
  private samples: PositionFix[] = [];
  private generation: number | null = null;
  private assertionMono = 0;
  private lastAcquisition = -Infinity;
  private needsAnchor = false;
  private travel?: SegmentEvidence;

  constructor(private readonly calls: readonly StopCall[]) {}

  read() { return this.state; }

  supportsTravel() { return this.travel !== undefined; }

  private clearEvidence() { this.samples = []; this.travel = undefined; }

  canFollow(occurrenceId: string) {
    const at = this.calls.findIndex(call => call.occurrence_id === occurrenceId);
    return at >= 0 && Boolean(this.calls[at].coordinates && this.calls[at + 1]?.coordinates);
  }

  choose(occurrenceId: string, wall: number, mono: number) {
    if (!this.calls.some(call => call.occurrence_id === occurrenceId)) return false;
    const assertion: StopAssertion = { occurrenceId, evidenceAt: wall, basis: 'manual' };
    this.clearEvidence();
    this.lastAcquisition = wall;
    this.assertionMono = mono;
    this.needsAnchor = false;
    this.state = { assertion, estimate: assertion, reason: 'protecting', stale: false };
    return true;
  }

  restore(assertion: StopAssertion, mono: number, wall = assertion.evidenceAt) {
    if (!this.calls.some(call => call.occurrence_id === assertion.occurrenceId)) return;
    this.assertionMono = assertion.basis === 'manual' ? mono - Math.max(0, wall - assertion.evidenceAt) : -Infinity;
    this.clearEvidence();
    this.lastAcquisition = assertion.evidenceAt;
    this.needsAnchor = false;
    this.state = { assertion, estimate: assertion, reason: 'waiting', stale: false };
  }

  bind(generation: number) {
    this.generation = generation;
    this.clearEvidence();
  }

  interrupt(clear = false) {
    this.generation = null;
    this.clearEvidence();
    this.state = clear
      ? { assertion: null, estimate: null, stale: false, reason: 'waiting' }
      : { ...this.state, stale: Boolean(this.state.estimate), reason: 'stale' };
  }

  invalidate(reason: 'poor' | 'stale') {
    this.clearEvidence();
    this.state = { ...this.state, reason: this.needsAnchor ? 'reanchor' : reason, stale: this.state.estimate?.basis === 'gps' };
  }

  private requireAnchor() {
    this.clearEvidence();
    this.needsAnchor = true;
    this.state = { ...this.state, reason: 'reanchor', stale: this.state.estimate?.basis === 'gps' };
  }

  receive(fix: PositionFix, mono: number) {
    const { estimate, assertion } = this.state;
    if (!estimate || !assertion || this.needsAnchor || fix.generation !== this.generation || !Number.isFinite(fix.acquiredAt)
        || fix.acquiredAt <= this.lastAcquisition || fix.acquiredAt > fix.receivedWallMs) return null;
    this.lastAcquisition = fix.acquiredAt;
    const age = fixAge(fix, mono);
    if (!Number.isFinite(age) || age < 0 || age >= RAW_FIX_GAP_MS) { this.invalidate('stale'); return null; }
    if (!Number.isFinite(fix.accuracyM) || fix.accuracyM < 0 || fix.accuracyM > ACCURACY_LIMIT_M) {
      this.invalidate('poor');
      return null;
    }
    const at = this.calls.findIndex(call => call.occurrence_id === estimate.occurrenceId);
    const current = this.calls[at]?.coordinates, next = this.calls[at + 1];
    const target = next?.coordinates;
    if (!next || !current || !target) {
      this.state = { ...this.state, reason: next ? 'manual' : 'range-end' };
      return null;
    }
    const measure = (sample: PositionFix) => routeMeasure(current, target, next.path_from_previous, sample);
    const previous = this.samples.at(-1);
    const since = previous ? (fix.acquiredAt - previous.acquiredAt) / 1000 : 0;
    const protectedNow = mono - this.assertionMono < MANUAL_PROTECTION_MS;
    if (previous && (since >= RAW_FIX_GAP_MS / 1000
        || !plausibleStep(previous, fix) && (!this.travel || !plausibleStep(this.travel.fix, fix)))) {
      if (this.travel && since < RAW_FIX_GAP_MS / 1000) {
        this.travel = contradictSegment(this.travel, fix);
        if (!this.travel) this.requireAnchor();
        return null;
      }
      if (!protectedNow && previous.receivedMonoMs - this.assertionMono >= MANUAL_PROTECTION_MS) {
        this.requireAnchor();
        return null;
      }
      // A discarded pre-protection sample cannot invalidate the manual choice.
      // Qualify a new coherent sequence without it.
      this.clearEvidence();
    }
    this.samples = [...this.samples.filter(sample => fix.acquiredAt - sample.acquiredAt <= WINDOW_MS), fix].slice(-MAX_SAMPLES);
    if (protectedNow) {
      this.state = { ...this.state, reason: 'protecting' };
      return null;
    }
    const withinCorridor = (sample: PositionFix) => measure(sample).within;
    const established = this.travel;
    if (established) this.travel = continueSegment(established, current, target, next.path_from_previous, fix);
    let firstOutside = this.samples.length;
    if (!established) {
      while (firstOutside > 0 && !withinCorridor(this.samples[firstOutside - 1])) firstOutside--;
    }
    if (established && !this.travel || this.samples.length - firstOutside >= DEVIATION_FIXES
        && fix.acquiredAt - this.samples[firstOutside].acquiredAt >= DEVIATION_SPAN_MS) {
      this.requireAnchor();
      return null;
    }
    const near = distanceMetres(target, fix);
    const competing = this.calls.some((call, index) => index !== at + 1 && call.coordinates
      && distanceMetres(call.coordinates, fix) <= near + COMPETITOR_MARGIN_M + 2 * fix.accuracyM);
    if (near + fix.accuracyM <= ENTER_RADIUS_M && competing) {
      this.state = { ...this.state, reason: 'ambiguous' };
      return null;
    }
    // Form a consecutive approach since the last contradictory fix.
    let lastOutside = this.samples.length - 1;
    while (lastOutside >= 0 && withinCorridor(this.samples[lastOutside])) {
      const sample = this.samples[lastOutside], newer = this.samples[lastOutside + 1];
      if (newer) {
        const along = measure(sample).toEnd - measure(newer).toEnd;
        if (along < -sample.accuracyM - newer.accuracyM || along > travelBudget(sample, newer)) break;
      }
      lastOutside--;
    }
    const approach = this.samples.slice(lastOutside + 1);
    const first = approach[0], middle = approach.length > 2 ? approach[approach.length - 2] : undefined;
    const approaching = measure(fix).toEnd;
    if (!established && middle) {
      // Use a contiguous trace to establish departure, including slow travel
      // whose displacement over the last three fixes is smaller than accuracy.
      if (measure(first).toEnd - approaching > Math.max(first.accuracyM, fix.accuracyM)) {
        this.travel = {fix: middle, furthest: measure(middle).fromStart, pending: {fix, offset: measure(fix).fromStart}};
      }
    }
    const supported = first && middle && fix.acquiredAt - first.acquiredAt >= MIN_SPAN_MS
      && !this.travel?.deviation
      && distanceMetres(current, fix) - fix.accuracyM >= LEAVE_RADIUS_M
      && near + fix.accuracyM <= ENTER_RADIUS_M && nearStopPath(next, fix)
      && measure(first).toEnd - approaching > first.accuracyM + fix.accuracyM + COMPETITOR_MARGIN_M
      && measure(middle).toEnd >= approaching - (middle.accuracyM + fix.accuracyM)
      && approach.every((sample, index) => index === 0
        || measure(sample).toEnd <= measure(approach[index - 1]).toEnd + sample.accuracyM);
    if (!supported) {
      const reestablished = approach.length >= 3 && (distanceMetres(current, fix) + fix.accuracyM <= ENTER_RADIUS_M
        || approach.every((sample, index) => index === 0
          || measure(sample).toEnd <= measure(approach[index - 1]).toEnd + sample.accuracyM));
      this.state = { ...this.state, reason: 'tracking', stale: this.state.stale && !reestablished };
      return null;
    }
    const advanced: StopAssertion = { occurrenceId: next.occurrence_id, basis: 'gps', evidenceAt: fix.acquiredAt };
    this.state = { ...this.state, estimate: advanced, stale: false,
      reason: !this.calls[at + 2] ? 'range-end' : this.calls[at + 2].coordinates ? 'tracking' : 'manual' };
    this.clearEvidence();
    return advanced;
  }
}
