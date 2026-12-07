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

function pathOffset(path: readonly PathPoint[], fix: PositionFix) {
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
    if (distance < best.distance) best = {distance, offset: length + part * segment};
    length += segment;
  }
  return {...best, length};
}

function routeMeasure(start: StopPoint, target: StopPoint, path: readonly PathPoint[] | undefined, fix: PositionFix) {
  if (path) {
    const projected = pathOffset(path, fix);
    return {fromStart: projected.offset, toEnd: projected.length - projected.offset,
      within: projected.distance <= PATH_MARGIN_M + fix.accuracyM, length: projected.length};
  }
  const length = distanceMetres(start, target);
  const fromStart = distanceMetres(start, fix), toEnd = distanceMetres(target, fix);
  return {fromStart, toEnd, within: fromStart + toEnd <= length + CORRIDOR_MARGIN_M + fix.accuracyM, length};
}

export function recoveryStop(calls: readonly StopCall[], after: number, fix: PositionFix): StopCall | undefined {
  if (fix.accuracyM > 25 || calls.some(call => call.position > after && !call.coordinates)) return;
  const near = calls.filter(call => call.coordinates && distanceMetres(call.coordinates, fix) <= ENTER_RADIUS_M + fix.accuracyM);
  if (near.length !== 1) return;
  const call = near[0];
  if (call.position > after && call.quay_id && call.stop_place_id
      && !calls.some(other => other !== call && other.quay_id === call.quay_id)
      && distanceMetres(call.coordinates!, fix) + fix.accuracyM <= ENTER_RADIUS_M) return call;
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
        if (along < -uncertainty || along > (newer.fix.acquiredAt - fix.acquiredAt) / 1000 * MAX_SPEED_MPS + uncertainty) break;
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
  private segment?: { call: StopCall; fix: PositionFix; furthest: number };

  get betweenStops() { return this.segment !== undefined; }

  clear() { this.candidate = undefined; this.samples = []; this.movement = []; this.segment = undefined; }

  locate(calls: readonly StopCall[], after: number, fix: PositionFix) {
    const previous = this.movement.at(-1);
    if (previous && (previous.generation !== fix.generation || fix.acquiredAt <= previous.acquiredAt
        || fix.acquiredAt - previous.acquiredAt >= RAW_FIX_GAP_MS
        || distanceMetres(previous, fix) > (fix.acquiredAt - previous.acquiredAt) / 1000 * MAX_SPEED_MPS + previous.accuracyM + fix.accuracyM)) {
      this.clear();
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
      const measure = routeMeasure(call.coordinates, target.coordinates, target.path_from_previous, fix);
      const same = this.segment?.call === call ? this.segment : undefined;
      if (measure.within && measure.fromStart + fix.accuracyM < measure.length
          && measure.toEnd + fix.accuracyM < measure.length
          && (!same || same.furthest - measure.fromStart <= same.fix.accuracyM + fix.accuracyM)) {
        this.segment = !same || measure.fromStart >= same.furthest ? {call, fix, furthest: measure.fromStart} : same;
        return {call, atStop: false};
      }
    }
    this.segment = undefined;
  }

  observe(calls: readonly StopCall[], after: number, fix: PositionFix) {
    const candidate = recoveryStop(calls, after, fix);
    const previous = this.samples.at(-1);
    if (!candidate || candidate !== this.candidate || previous?.generation !== fix.generation
        || previous && (fix.acquiredAt <= previous.acquiredAt || fix.acquiredAt - previous.acquiredAt >= RAW_FIX_GAP_MS
        || distanceMetres(previous, fix) > (fix.acquiredAt - previous.acquiredAt) / 1000 * MAX_SPEED_MPS + previous.accuracyM + fix.accuracyM)) {
      this.candidate = undefined;
      this.samples = [];
    }
    if (!candidate) return;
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

  constructor(private readonly calls: readonly StopCall[]) {}

  read() { return this.state; }

  supportsTravel() {
    const at = this.calls.findIndex(call => call.occurrence_id === this.state.estimate?.occurrenceId);
    const start = this.calls[at]?.coordinates, end = this.calls[at + 1]?.coordinates;
    const last = this.samples.at(-1);
    if (!start || !end || !last) return false;
    const measure = (fix: PositionFix) => routeMeasure(start, end, this.calls[at + 1].path_from_previous, fix);
    const recent = this.samples.slice(-3);
    const from = recent[0];
    return recent.length === 3 && recent.every(fix => measure(fix).within)
      && measure(from).toEnd - measure(last).toEnd > Math.max(from.accuracyM, last.accuracyM);
  }

  canFollow(occurrenceId: string) {
    const at = this.calls.findIndex(call => call.occurrence_id === occurrenceId);
    return at >= 0 && Boolean(this.calls[at].coordinates && this.calls[at + 1]?.coordinates);
  }

  choose(occurrenceId: string, wall: number, mono: number) {
    if (!this.calls.some(call => call.occurrence_id === occurrenceId)) return false;
    const assertion: StopAssertion = { occurrenceId, evidenceAt: wall, basis: 'manual' };
    this.samples = [];
    this.lastAcquisition = wall;
    this.assertionMono = mono;
    this.needsAnchor = false;
    this.state = { assertion, estimate: assertion, reason: 'protecting', stale: false };
    return true;
  }

  restore(assertion: StopAssertion, mono: number, wall = assertion.evidenceAt) {
    if (!this.calls.some(call => call.occurrence_id === assertion.occurrenceId)) return;
    this.assertionMono = assertion.basis === 'manual' ? mono - Math.max(0, wall - assertion.evidenceAt) : -Infinity;
    this.samples = [];
    this.lastAcquisition = assertion.evidenceAt;
    this.needsAnchor = false;
    this.state = { assertion, estimate: assertion, reason: 'waiting', stale: false };
  }

  bind(generation: number) {
    this.generation = generation;
    this.samples = [];
  }

  interrupt(clear = false) {
    this.generation = null;
    this.samples = [];
    this.state = clear
      ? { assertion: null, estimate: null, stale: false, reason: 'waiting' }
      : { ...this.state, stale: Boolean(this.state.estimate), reason: 'stale' };
  }

  invalidate(reason: 'poor' | 'stale') {
    this.samples = [];
    this.state = { ...this.state, reason: this.needsAnchor ? 'reanchor' : reason, stale: this.state.estimate?.basis === 'gps' };
  }

  private requireAnchor() {
    this.samples = [];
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
      || distanceMetres(previous, fix) > since * MAX_SPEED_MPS + previous.accuracyM + fix.accuracyM)) {
      if (!protectedNow && previous.receivedMonoMs - this.assertionMono >= MANUAL_PROTECTION_MS) {
        this.requireAnchor();
        return null;
      }
      // A discarded pre-protection sample cannot invalidate the manual choice.
      // Qualify a new coherent sequence without it.
      this.samples = [];
    }
    this.samples = [...this.samples.filter(sample => fix.acquiredAt - sample.acquiredAt <= WINDOW_MS), fix].slice(-MAX_SAMPLES);
    if (protectedNow) {
      this.state = { ...this.state, reason: 'protecting' };
      return null;
    }
    const withinCorridor = (sample: PositionFix) => measure(sample).within;
    if (this.samples.length >= 3 && this.samples.slice(-3).every(sample => !withinCorridor(sample))) {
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
    while (lastOutside >= 0 && withinCorridor(this.samples[lastOutside])) lastOutside--;
    const approach = this.samples.slice(lastOutside + 1);
    const first = approach[0], middle = approach.length > 2 ? approach[approach.length - 2] : undefined;
    const approaching = measure(fix).toEnd;
    const supported = first && middle && fix.acquiredAt - first.acquiredAt >= MIN_SPAN_MS
      && distanceMetres(current, fix) - fix.accuracyM >= LEAVE_RADIUS_M
      && near + fix.accuracyM <= ENTER_RADIUS_M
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
    this.samples = [];
    return advanced;
  }
}
