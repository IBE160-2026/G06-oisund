import { distanceMetres, fixAge, type PositionFix } from './positionSource.ts';

export const WARNING_METRES = 300;
const WARNING_RESET_METRES = 320;
const FIX_AGE_MS = 5_000;
const AREA_DIRECTION_WINDOW_MS = 3_000;
const EARTH_METRES_PER_DEGREE = 111_195.08;
const ROUTE_ALIGNMENT_M = 6;
const BRANCH_TRACE_M = 80;
const BRANCH_SAMPLE_M = 8;
const MAX_BRANCH_CHECKS = 512;
// The catalogue accepts up to 5 m of uncertainty on each NVDB elevation.
const MIN_LEVEL_SEPARATION_M = 15;

type Point = readonly [longitude: number, latitude: number];
export type RoadRoute = readonly (readonly (readonly [latitude: number, longitude: number])[])[];
type Edge = {
  id: string;
  from: string;
  to: string;
  length: number;
  shape: Point[];
  kmh: number | null;
  successors: string[];
  confirmedTransitions?: string[];
  elevations?: number[];
  splitStart?: true;
  splitEnd?: true;
};
export type RoadManifest = {
  id: string;
  revision: string;
  checkedAt: string;
  retrievedAt: string;
  validFrom?: string;
  validUntil: string;
  situationLeaseUntil?: string;
  registeredFixed?: boolean;
  profile: 'SL-LAB-1' | 'NVDB-AREA-1';
  uncertaintyM: number;
  path: string[];
  packages: { id: string; revision: string; edges: Edge[] }[];
};
type Projection = { offset: number; lateral: number; tangent: number; latitude: number; longitude: number; elevation?: number };
type Match = Projection & { edge: Edge };
type RoadReason = 'waiting' | 'stale' | 'uncertain' | 'source' | 'coverage' | 'unverified';
type AheadReason = RoadReason | 'clear' | 'branch';
export type RoadReading = {
  current: { kmh: number } | { reason: RoadReason };
  next: { kmh: number; metres: number; id: string } | { reason: AheadReason };
};
type RoadWarning = Extract<RoadReading['next'], {id: string}>;
const unknown = (reason: RoadReason): RoadReading => ({ current: { reason }, next: { reason } });
const finite = (value: unknown, minimum: number, maximum: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
const key = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 160;
const timestamp = (value: unknown) => typeof value === 'string' ? Date.parse(value) : NaN;

function validEdge(edge: Edge, area: boolean) {
  return !!edge && key(edge.id) && key(edge.from) && key(edge.to)
    && finite(edge.length, area ? Number.MIN_VALUE : 0.1, 100_000)
    && (edge.kmh === null || finite(edge.kmh, 1, 130) && Number.isInteger(edge.kmh))
    && Array.isArray(edge.shape) && edge.shape.length >= 2 && edge.shape.length <= (area ? 1024 : 256)
    && edge.shape.every(value => Array.isArray(value) && value.length === 2
      && finite(value[0], -180, 180) && finite(value[1], -90, 90))
    && edge.shape.some(value => value[0] !== edge.shape[0][0] || value[1] !== edge.shape[0][1])
    && (edge.elevations === undefined || area && Array.isArray(edge.elevations) && edge.elevations.length === edge.shape.length
      && edge.elevations.every(value => finite(value, -300, 3000)))
    && (edge.splitStart === undefined || area && edge.splitStart === true)
    && (edge.splitEnd === undefined || area && edge.splitEnd === true)
    && Array.isArray(edge.successors) && edge.successors.length <= (area ? 32 : 8)
    && edge.successors.every(key) && new Set(edge.successors).size === edge.successors.length
    && (!area || edge.confirmedTransitions === undefined || Array.isArray(edge.confirmedTransitions)
      && edge.confirmedTransitions.length <= edge.successors.length
      && edge.confirmedTransitions.every(id => edge.successors.includes(id)));
}

export function bindings(manifest: RoadManifest): Map<string, Edge> | null {
  const area = manifest?.profile === 'NVDB-AREA-1';
  const maxEdges = area ? 25_000 : 500;
  if (!manifest || !key(manifest.id) || !key(manifest.revision) || !area && manifest.profile !== 'SL-LAB-1'
      || !finite(manifest.uncertaintyM, 1, 35) || !Array.isArray(manifest.packages) || !manifest.packages.length
      || manifest.packages.length > (area ? 1 : 10) || !Array.isArray(manifest.path) || manifest.path.length > (area ? 0 : 500)
      || ![manifest.checkedAt, manifest.retrievedAt, manifest.validUntil].every(value => Number.isFinite(timestamp(value)))) return null;
  if (area && (!(timestamp(manifest.validFrom) < timestamp(manifest.validUntil))
      || manifest.registeredFixed !== undefined && typeof manifest.registeredFixed !== 'boolean')) return null;
  if (area && manifest.situationLeaseUntil !== undefined && !Number.isFinite(timestamp(manifest.situationLeaseUntil))) return null;
  const result = new Map<string, Edge>();
  const packageIds = new Set<string>();
  let vertices = 0;
  for (const pack of manifest.packages) {
    if (!pack || !key(pack.id) || !key(pack.revision) || !Array.isArray(pack.edges)
        || packageIds.has(pack.id) || pack.edges.length > maxEdges) return null;
    packageIds.add(pack.id);
    for (const edge of pack.edges) {
      if (!validEdge(edge, area)) return null;
      const existing = result.get(edge.id);
      if (existing && (area || JSON.stringify(existing) !== JSON.stringify(edge))) return null;
      result.set(edge.id, edge);
      vertices += edge.shape.length;
      if (result.size > maxEdges || area && vertices > 350_000) return null;
    }
  }
  if (area && !result.size) return null;
  for (const edge of result.values()) {
    if (edge.successors.some(id => result.has(id) && result.get(id)?.from !== edge.to)) return null;
  }
  if (new Set(manifest.path).size !== manifest.path.length
      || manifest.path.some((id, i) => !result.has(id) || i > 0 && !result.get(manifest.path[i - 1])?.successors.includes(id))) return null;
  return result;
}

function project(shape: readonly Point[], fix: Pick<PositionFix, 'latitude' | 'longitude'>, longitudeScale: number, elevations?: readonly number[]) {
  let offset = 0;
  let nearest: Projection | null = null;
  for (let i = 1; i < shape.length; i++) {
    const [ax, ay] = shape[i - 1], [bx, by] = shape[i];
    const x = (ax - fix.longitude) * longitudeScale, y = (ay - fix.latitude) * EARTH_METRES_PER_DEGREE;
    const dx = (bx - ax) * longitudeScale, dy = (by - ay) * EARTH_METRES_PER_DEGREE;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    const fraction = Math.max(0, Math.min(1, -(x * dx + y * dy) / length ** 2));
    const lateral = Math.hypot(x + fraction * dx, y + fraction * dy);
    const rise = elevations ? elevations[i] - elevations[i - 1] : NaN;
    if (!nearest || lateral < nearest.lateral) nearest = {
      lateral, offset: offset + length * fraction, tangent: Math.atan2(dx, dy),
      longitude: ax + (bx - ax) * fraction, latitude: ay + (by - ay) * fraction,
      elevation: elevations && Math.abs(rise) <= Math.max(1, length / 4) ? elevations[i - 1] + rise * fraction : undefined,
    };
    offset += length;
  }
  return nearest && { ...nearest, length: offset };
}

function bearing(from: Pick<PositionFix, 'latitude' | 'longitude'>, to: Pick<PositionFix, 'latitude' | 'longitude'>) {
  return Math.atan2((to.longitude - from.longitude) * Math.cos(to.latitude * Math.PI / 180), to.latitude - from.latitude);
}

function compatibleDirection(actual: number, expected: number) {
  return Math.cos(actual - expected) >= Math.cos(20 * Math.PI / 180);
}

function continuousDirection(samples: PositionFix[], fix: PositionFix, radius: number): PositionFix | undefined {
  // A longer displacement can resolve a slow departure, but a bend or noisy
  // stationary fixes cannot establish a single travel direction this way.
  const start = samples.findIndex(sample =>
    distanceMetres(sample, fix) >= Math.max(radius, sample.accuracyM));
  if (start < 2) return undefined;
  const direction = bearing(samples[start], fix);
  const path = [fix, ...samples.slice(0, start + 1)];
  return path.slice(1).every((sample, index) => {
    const next = path[index];
    return distanceMetres(sample, next) > sample.accuracyM + next.accuracyM
      && compatibleDirection(bearing(sample, next), direction);
  }) ? samples[start] : undefined;
}

type Anchor = { fix: PositionFix; match: Match; safelyInside?: boolean; beyondBoundary?: boolean };
type LocatedRoute = { shape: readonly Point[]; current: Projection & { length: number } };
type RouteSuccessor = (edge: Edge) => string | undefined;
type RouteChain = { successor: RouteSuccessor; predecessor: (edge: Edge) => Edge | undefined };
type Extent = { edge: Edge; west: number; east: number; south: number; north: number };

function extent(edge: Edge): Extent {
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const [lon, lat] of edge.shape) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return { edge, west, east, south, north };
}

export class RoadLimits {
  private readonly edges: Map<string, Edge> | null;
  private readonly extents: Extent[];
  private readonly arrivals = new Map<string, Edge[]>();
  private readonly geometryOnly: boolean;
  private situationLease: number;
  private previous: PositionFix | null = null;
  private recent: PositionFix[] = [];
  private window: Anchor[] = [];
  private consensus: { fix: PositionFix; kmh: number }[] = [];
  private reading: RoadReading = unknown('waiting');
  private establishedLimit: number | null = null;
  private warningId: string | null = null;
  private routeWarning?: RoadWarning;
  private wentOffPath = false;
  private directed = false;
  private confirmedRoad?: Anchor;
  private weakerRoadFixes = 0;
  private route: readonly (readonly Point[])[] = [];
  private selectedRoadRoute?: readonly Point[];
  private diversion: Anchor[] = [];
  private diverted = false;
  private routeDependent = false;

  constructor(private readonly manifest: RoadManifest) {
    this.edges = bindings(manifest);
    this.extents = this.edges ? Array.from(this.edges.values(), extent) : [];
    for (const {edge} of this.extents) {
      const arrivals = this.arrivals.get(edge.to) ?? [];
      arrivals.push(edge);
      this.arrivals.set(edge.to, arrivals);
    }
    this.geometryOnly = manifest?.profile === 'NVDB-AREA-1' && this.extents.every(({ edge }) => edge.kmh === null);
    this.situationLease = manifest?.profile === 'NVDB-AREA-1' && manifest.situationLeaseUntil !== undefined
      ? timestamp(manifest.situationLeaseUntil) : Infinity;
  }

  reset(reason: RoadReason = 'waiting') {
    this.previous = null;
    this.recent = [];
    this.window = [];
    this.consensus = [];
    this.establishedLimit = null;
    this.warningId = null;
    this.routeWarning = undefined;
    this.wentOffPath = false;
    this.directed = false;
    this.confirmedRoad = undefined;
    this.weakerRoadFixes = 0;
    this.selectedRoadRoute = undefined;
    this.diversion = [];
    this.diverted = false;
    this.routeDependent = false;
    return (this.reading = unknown(reason));
  }

  setRoute(legs?: RoadRoute) {
    const shapes: Point[][] = [];
    for (const leg of legs ?? []) {
      const shape = leg.map(([lat, lon]) => [lon, lat] as const);
      const previous = shapes.at(-1);
      const end = previous?.at(-1);
      const start = shape[0];
      if (end && start && end[0] === start[0] && end[1] === start[1]) previous!.push(...shape.slice(1));
      else shapes.push(shape);
    }
    this.route = shapes;
    return this.routeDependent ? this.reset() : this.reading;
  }

  private get checkMaxAge() {
    return this.manifest.profile === 'NVDB-AREA-1' && this.manifest.registeredFixed ? 93_600_000 : 86_400_000;
  }

  isFresh(wall: number) {
    const checked = timestamp(this.manifest.checkedAt), retrieved = timestamp(this.manifest.retrievedAt);
    if (!this.edges || wall >= Math.min(timestamp(this.manifest.validUntil), this.situationLease)
        || wall < checked || wall < retrieved) return false;
    if (this.manifest.profile === 'NVDB-AREA-1' && wall < timestamp(this.manifest.validFrom)) return false;
    return this.geometryOnly || wall - checked <= this.checkMaxAge && wall - retrieved <= 604_800_000;
  }

  expiresAt(): number {
    if (this.geometryOnly) return timestamp(this.manifest.validUntil);
    return Math.min(timestamp(this.manifest.validUntil), this.situationLease, timestamp(this.manifest.checkedAt) + this.checkMaxAge + 1,
      timestamp(this.manifest.retrievedAt) + 604_800_001);
  }

  matchesRevision(revision: unknown): boolean {
    return revision === this.manifest.revision;
  }

  renewSituationLease(value: unknown, wall: number) {
    const observed = timestamp(value);
    if (observed > this.situationLease && wall < observed && observed - wall <= 305_000) this.situationLease = observed;
  }

  read(mono: number, wall: number): RoadReading {
    if (!this.isFresh(wall)) return this.reset('source');
    if (this.previous && fixAge(this.previous, mono) > FIX_AGE_MS) return this.reset('stale');
    return this.reading;
  }

  private coherent(prior: Anchor, candidate: Match, budget: number, radius: number, selected?: RouteSuccessor) {
    if (prior.match.edge.id === candidate.edge.id) {
      const delta = candidate.offset - prior.match.offset;
      return delta >= -radius && delta <= budget;
    }
    const initial = prior.match.edge;
    const successors = (edge: Edge) => {
      if (!selected) return edge.successors;
      const next = selected(edge);
      return next ? [next] : [];
    };
    const pending = successors(initial).map(id => ({ id, travelled: initial.length - prior.match.offset, depth: 1 }));
    const shortest = new Map<string, number>();
    while (pending.length) {
      const next = pending.shift()!;
      if (next.travelled > budget || next.depth > 8 || (shortest.get(next.id) ?? Infinity) <= next.travelled) continue;
      shortest.set(next.id, next.travelled);
      if (next.id === candidate.edge.id && next.travelled + candidate.offset <= budget) return true;
      const edge = this.edges?.get(next.id);
      if (edge) successors(edge).forEach(id => pending.push({ id, travelled: next.travelled + edge.length, depth: next.depth + 1 }));
    }
    return false;
  }

  private areaReading(candidates: Match[], fix: PositionFix, hasCoverage: boolean): RoadReading {
    const limit = candidates[0]?.edge.kmh;
    if (!hasCoverage || limit == null || candidates.some(({ edge }) => edge.kmh !== limit)) {
      this.consensus = [];
      const reason = !hasCoverage ? 'coverage'
        : candidates.length > 0 && candidates.every(({ edge }) => edge.kmh === null) ? 'unverified' : 'uncertain';
      return unknown(reason);
    }
    this.consensus = [...this.consensus.filter(point => point.kmh === limit
      && fixAge(point.fix, fix.receivedMonoMs) <= FIX_AGE_MS), { fix, kmh: limit }].slice(-12);
    if (this.consensus.length < 3 || fix.acquiredAt - this.consensus[0].fix.acquiredAt < 2_000) return unknown('waiting');
    return { current: { kmh: limit }, next: { reason: 'uncertain' } };
  }

  private observedRoute(longitudeScale: number): LocatedRoute | undefined {
    const latest = this.recent[0];
    if (this.recent.length < 3) return;
    const observed = this.route.flatMap(shape => {
      const current = project(shape, latest, longitudeScale);
      if (!current || current.lateral > Math.max(this.manifest.uncertaintyM, latest.accuracyM)) return [];
      let next = current;
      for (let index = 1; index < this.recent.length; index++) {
        const fix = this.recent[index];
        const newer = this.recent[index - 1];
        const point = project(shape, fix, longitudeScale);
        const uncertainty = fix.accuracyM + newer.accuracyM;
        // A bend can be longer than its chord. A jump between nearby folds
        // cannot contribute the full intervening path to observed motion.
        const travel = Math.min(60 * (newer.acquiredAt - fix.acquiredAt) / 1_000, 2 * distanceMetres(fix, newer));
        if (!point || point.lateral > Math.max(this.manifest.uncertaintyM, fix.accuracyM)
            || point.offset - next.offset > uncertainty
            || next.offset - point.offset > travel + uncertainty) break;
        if (index >= 2 && latest.acquiredAt - fix.acquiredAt >= 2_000
            && current.offset - point.offset > latest.accuracyM + fix.accuracyM) return [{shape, current}];
        next = point;
      }
      return [];
    });
    if (observed.length === 1) return observed[0];
  }

  private routeChain(route: LocatedRoute, longitudeScale: number): RouteChain {
    const decisions = new Map<string, string | undefined>();
    const locate = ([longitude, latitude]: Point) => project(route.shape, {longitude, latitude}, longitudeScale);
    let remaining = 0;
    let trace = BRANCH_TRACE_M;
    // Match the geometry along each possible exit. Short links can share the
    // approach, so continue through their successors before choosing a branch.
    const fit = (edge: Edge, offset: number, walked: number, depth: number): 'fits' | 'outside' | 'unknown' => {
      if (remaining-- <= 0) return 'unknown';
      for (let i = 1; i < edge.shape.length; i++) {
        const [ax, ay] = edge.shape[i - 1], [bx, by] = edge.shape[i];
        const length = Math.hypot((bx - ax) * longitudeScale, (by - ay) * EARTH_METRES_PER_DEGREE);
        if (!length) continue;
        const tangent = Math.atan2((bx - ax) * longitudeScale, (by - ay) * EARTH_METRES_PER_DEGREE);
        const count = Math.ceil(length / BRANCH_SAMPLE_M);
        const step = length / count;
        for (let sample = 0; sample < count; sample++) {
          if (remaining-- <= 0) return 'unknown';
          if (route.current.length - offset < step / 2) return walked >= BRANCH_SAMPLE_M ? 'fits' : 'unknown';
          const fraction = (sample + .5) / count;
          const point = locate([ax + (bx - ax) * fraction, ay + (by - ay) * fraction]);
          if (!point || point.lateral > ROUTE_ALIGNMENT_M || !compatibleDirection(point.tangent, tangent)
              || Math.abs(point.offset - (offset + step / 2)) > 2 * ROUTE_ALIGNMENT_M) return 'outside';
          walked += step;
          offset = point.offset + step / 2;
          if (walked >= trace) return 'fits';
        }
      }
      if (route.current.length - offset <= ROUTE_ALIGNMENT_M) return walked >= BRANCH_SAMPLE_M ? 'fits' : 'unknown';
      if (depth >= 8 || !edge.successors.length) return 'unknown';
      const following = edge.successors.map(id => {
        const successor = this.edges?.get(id);
        return successor ? fit(successor, offset, walked, depth + 1) : 'unknown';
      });
      return following.includes('fits') ? 'fits' : following.includes('unknown') ? 'unknown' : 'outside';
    };
    const successor: RouteSuccessor = edge => {
      if (decisions.has(edge.id)) return decisions.get(edge.id);
      const end = locate(edge.shape.at(-1)!);
      if (!end || end.lateral > ROUTE_ALIGNMENT_M || end.length - end.offset < BRANCH_SAMPLE_M) {
        decisions.set(edge.id, undefined);
        return;
      }
      remaining = MAX_BRANCH_CHECKS;
      trace = edge.successors.length === 1 ? BRANCH_SAMPLE_M : BRANCH_TRACE_M;
      const exits = edge.successors.map(id => {
        const successor = this.edges?.get(id);
        return {id, support: successor ? fit(successor, end.offset, 0, 1) : 'unknown'};
      });
      const plausible = exits.filter(exit => exit.support !== 'outside');
      const chosen = remaining >= 0 && plausible.length === 1 && plausible[0].support === 'fits'
        ? plausible[0].id : undefined;
      decisions.set(edge.id, chosen);
      return chosen;
    };
    const predecessor = (edge: Edge) => {
      const before = (this.arrivals.get(edge.from) ?? []).filter(candidate => {
        if (successor(candidate) !== edge.id) return false;
        const end = candidate.shape.at(-1)!;
        const junction = locate(end);
        if (!junction) return false;
        let index = candidate.shape.length - 2;
        while (candidate.shape[index][0] === end[0] && candidate.shape[index][1] === end[1]) index--;
        const previous = candidate.shape[index];
        const dx = (end[0] - previous[0]) * longitudeScale;
        const dy = (end[1] - previous[1]) * EARTH_METRES_PER_DEGREE;
        const backed = Math.min(.5, BRANCH_SAMPLE_M / Math.hypot(dx, dy));
        const sample = locate([end[0] + backed * (previous[0] - end[0]), end[1] + backed * (previous[1] - end[1])]);
        return sample && sample.lateral <= ROUTE_ALIGNMENT_M && compatibleDirection(sample.tangent, Math.atan2(dx, dy))
          && sample.offset < junction.offset
          && junction.offset - sample.offset <= backed * Math.hypot(dx, dy) + ROUTE_ALIGNMENT_M;
      });
      return before.length === 1 ? before[0] : undefined;
    };
    return {successor, predecessor};
  }

  private observedDiversion(fix: PositionFix, radius: number, direction: number | null, directed: Match[], fitsRoute: boolean) {
    const candidate = directed.length === 1 ? directed[0] : undefined;
    const confirmedLimit = this.confirmedRoad?.match.edge.kmh;
    const fromBoundary = candidate?.edge.splitStart || confirmedLimit != null && candidate?.edge.kmh !== confirmedLimit ? 5 : 0;
    if (fitsRoute || direction === null || candidate?.edge.kmh == null || candidate.offset < radius + fromBoundary
        || candidate.offset + radius > candidate.edge.length) {
      this.diversion = [];
      return;
    }
    const prior = this.diversion.at(-1);
    const travel = prior ? distanceMetres(prior.fix, fix) : 0;
    if (prior && (fixAge(prior.fix, fix.receivedMonoMs) > FIX_AGE_MS
        || travel < Math.max(3, Math.min(prior.fix.accuracyM, fix.accuracyM))
        || prior.match.edge.id === candidate.edge.id && candidate.offset <= prior.match.offset
        || !this.coherent(prior, candidate, travel + 2 * radius, radius))) this.diversion = [];
    if (prior?.match.edge.kmh !== candidate.edge.kmh) this.diversion = [];
    this.diversion = [...this.diversion.filter(point => fixAge(point.fix, fix.receivedMonoMs) <= FIX_AGE_MS),
      {fix, match: candidate}].slice(-12);
    const first = this.diversion[0];
    if (this.diversion.length >= 3
        && fix.acquiredAt - first.fix.acquiredAt >= 2_000
        && distanceMetres(first.fix, fix) > Math.max(radius, first.fix.accuracyM + fix.accuracyM)) return candidate;
  }

  private routeMargin(match: Match, chain: RouteChain, minimum: number, forward: boolean) {
    let edge = match.edge;
    let distance = forward ? edge.length - match.offset : match.offset;
    const visited = new Set([edge.id]);
    while (distance < minimum) {
      const next = forward ? this.edges?.get(chain.successor(edge) ?? '') : chain.predecessor(edge);
      if (!next || visited.has(next.id) || next.kmh !== match.edge.kmh) return false;
      visited.add(next.id);
      distance += next.length;
      edge = next;
    }
    return true;
  }

  private separateLevels(candidates: Match[], confirmed: Anchor | undefined, fix: PositionFix, radius: number, direction: number | null) {
    if (!confirmed || fixAge(confirmed.fix, fix.receivedMonoMs) > FIX_AGE_MS || direction === null) return candidates;
    const travel = distanceMetres(confirmed.fix, fix);
    if (travel < Math.max(3, confirmed.fix.accuracyM, fix.accuracyM)) return candidates;
    const budget = travel + 2 * radius;
    const connected = candidates.filter(candidate => this.coherent(confirmed, candidate, budget, radius));
    const continuation = connected[0];
    if (connected.length !== 1 || !continuation || continuation.edge.kmh === null || continuation.elevation === undefined) return candidates;
    const level = continuation.elevation;
    const nearbyNodes = new Set([continuation.edge.from, continuation.edge.to, confirmed.match.edge.from, confirmed.match.edge.to]);
    return candidates.filter(candidate => candidate === continuation || candidate.elevation === undefined
      || Math.abs(candidate.elevation - level) < MIN_LEVEL_SEPARATION_M
      || nearbyNodes.has(candidate.edge.from) || nearbyNodes.has(candidate.edge.to)
      || this.coherent({fix, match: continuation}, candidate, 3 * radius, radius));
  }

  private crossesRoute(route: LocatedRoute, longitudeScale: number) {
    const [latest, middle, first] = this.recent;
    if (!first || latest.acquiredAt - first.acquiredAt > AREA_DIRECTION_WINDOW_MS
        || distanceMetres(first, latest) <= first.accuracyM + latest.accuracyM
        || distanceMetres(first, middle) < 1 || distanceMetres(middle, latest) < 1) return false;
    const start = project(route.shape, first, longitudeScale), midpoint = project(route.shape, middle, longitudeScale);
    if (!start || !midpoint) return false;
    const heading = bearing(first, latest);
    // Two consistent steps across locally perpendicular geometry distinguish
    // transverse travel from one displaced fix or a turn along the route.
    return Math.cos(heading - bearing(first, middle)) >= .8
      && Math.cos(heading - bearing(middle, latest)) >= .8
      && [start, midpoint, route.current].every(point => Math.abs(Math.cos(heading - point.tangent)) <= .5);
  }

  private readArea(fix: PositionFix, plausible: Match[], direction: number | null, directionFrom: PositionFix | null,
    radius: number, longitudeScale: number): RoadReading {
    const mono = fix.receivedMonoMs;
    const confirmed = this.confirmedRoad;
    if (confirmed && fixAge(confirmed.fix, mono) > FIX_AGE_MS) {
      this.warningId = null;
      this.routeWarning = undefined;
    }
    const directed = this.separateLevels(plausible.filter(candidate => direction === null || compatibleDirection(direction, candidate.tangent)),
      confirmed, fix, radius, direction);
    const nearSplit = ({edge, offset}: Match) => edge.splitStart && offset < radius + 5
      || edge.splitEnd && offset + radius > edge.length;
    const uncertainFallback = directed.some(nearSplit);
    const fallback = uncertainFallback ? unknown('uncertain') : this.areaReading(directed, fix, plausible.length > 0);
    if (uncertainFallback) this.consensus = [];
    const prior = this.window.at(-1);
    const recentAnchor = prior && fixAge(prior.fix, mono) <= FIX_AGE_MS ? prior
      : confirmed && fixAge(confirmed.fix, mono) <= FIX_AGE_MS ? confirmed : undefined;
    const observed = this.route.length ? this.observedRoute(longitudeScale) : undefined;
    const established = this.selectedRoadRoute;
    const newFragment = established && observed && established !== observed.shape;
    // A rejoin can lack a directed catalogue connection from the detour.
    // Fresh ordered route fixes qualify it independently of that old road.
    const rejoining = this.diverted && observed;
    const anchor = newFragment || rejoining ? undefined : recentAnchor;
    const follows = (candidate: Match) => !recentAnchor || this.coherent(recentAnchor, candidate,
      distanceMetres(recentAnchor.fix, fix) + 2 * radius, radius);
    const located = established && project(established, fix, longitudeScale);
    const fitsRoute = Boolean(located && located.lateral <= radius);
    const route = observed ?? (
      located && fitsRoute && confirmed && fixAge(confirmed.fix, mono) <= FIX_AGE_MS
        ? { shape: established!, current: located } : undefined);
    const chain = route && this.routeChain(route, longitudeScale);
    const selected = chain?.successor;
    const start = route && directionFrom && project(route.shape, directionFrom, longitudeScale);
    const establishedStart = established && directionFrom && project(established, directionFrom, longitudeScale);
    const reverse = located && establishedStart && direction !== null && located.offset < establishedStart.offset
      && Math.cos(direction - located.tangent) <= -.5;
    const followsSelected = established && !newFragment;
    const routeDirection = followsSelected ? !reverse : !start || !route || direction === null
      || route.current.offset > start.offset && Math.cos(direction - bearing(start, route.current)) >= .5;
    const routeCandidates = route ? this.separateLevels(plausible, anchor, fix, radius, direction) : directed;
    const supported = route && routeDirection ? routeCandidates.filter(candidate => {
      const point = project(route.shape, candidate, longitudeScale);
      return point && point.lateral <= Math.min(radius, ROUTE_ALIGNMENT_M)
        && Math.abs(point.offset - route.current.offset) <= radius
        && (established && !newFragment || !plausible.some(other => other.lateral + Math.min(3, radius / 2) < candidate.lateral))
        && compatibleDirection(point.tangent, candidate.tangent)
        && (!anchor || this.coherent(anchor, candidate, distanceMetres(anchor.fix, fix) + 2 * radius, radius, selected));
    }) : [];
    let routeMatch = supported.length === 1 ? supported[0] : undefined;
    if (!routeMatch && supported.length > 1 && anchor && selected) {
      const continued = supported.filter(candidate => candidate.edge.id === anchor.match.edge.id
        ? candidate.offset < candidate.edge.length : candidate.offset > 0);
      if (continued.length === 1) routeMatch = continued[0];
      else if (supported.every(candidate => candidate.edge.kmh === supported[0].edge.kmh)) {
        // All projections lie on the same selected chain. At the end of a
        // short link, a projection clamped to that endpoint may also qualify.
        const eligible = continued.length ? continued : supported;
        routeMatch = eligible.reduce((best, candidate) => candidate.lateral < best.lateral ? candidate : best);
      }
    }
    if (routeMatch) this.diversion = [];
    const diversion = established && !routeMatch && this.observedDiversion(fix, radius, direction, directed, fitsRoute && !reverse);
    if (established && !routeMatch && !diversion) {
      return unknown(plausible.length ? 'uncertain' : 'coverage');
    }
    if (diversion) {
      this.selectedRoadRoute = undefined;
      this.diverted = true;
      this.recent = [];
      this.confirmedRoad = {fix, match: diversion};
      this.window = this.diversion;
      this.diversion = [];
      this.warningId = null;
      this.routeWarning = undefined;
      this.directed = true;
      return {current: {kmh: diversion.edge.kmh!}, next: this.predict(diversion, radius)};
    }
    const connected = directed.filter(follows);
    const match = routeMatch ?? (connected.length === 1 ? connected[0] : undefined);
    const onConfirmedRoad = match && confirmed && fixAge(confirmed.fix, mono) <= FIX_AGE_MS
      && match.edge.kmh === confirmed.match.edge.kmh
      && this.coherent(confirmed, match, distanceMetres(confirmed.fix, fix) + 2 * radius, radius);
    const closerCompetitor = match && directed.some(candidate => candidate !== match && match.lateral > candidate.lateral);
    this.weakerRoadFixes = onConfirmedRoad && closerCompetitor ? this.weakerRoadFixes + 1 : 0;
    const useContinuity = onConfirmedRoad && this.weakerRoadFixes < 2;
    // A disconnected road cannot inherit the qualified limit. While a recent
    // road still fits, an equally close or weaker disconnected candidate can
    // be excluded only for continued travel on the already qualified edge.
    const qualifiesWithoutRoute = match && (match === directed[0] && directed.length === 1
      || connected.length === 1 && connected[0] === match && useContinuity);
    const qualified = match && (routeMatch || qualifiesWithoutRoute);
    if (!qualified) {
      this.window = [];
      this.directed = false;
      this.warningId = null;
      if (!anchor || !plausible.some(follows)) this.confirmedRoad = undefined;
      return fallback;
    }
    this.directed ||= direction !== null || Boolean(routeMatch);
    const routeSelection = routeMatch ? chain : undefined;
    if (routeMatch && route) {
      if (newFragment || rejoining) {
        this.window = [];
        this.warningId = null;
      }
      if (newFragment) this.confirmedRoad = undefined;
      this.diverted = false;
      this.selectedRoadRoute = route.shape;
      this.routeDependent = true;
    }
    const safelyInside = routeSelection
      ? this.routeMargin(match, routeSelection, radius + (match.edge.splitStart ? 5 : 0), false)
        && this.routeMargin(match, routeSelection, radius, true)
      : match.offset >= radius && match.offset + radius <= match.edge.length;
    const beyondBoundary = routeSelection
      ? this.routeMargin(match, routeSelection, radius + 5, false)
      : match.offset >= radius + 5;
    this.window = [...this.window.filter(point => fixAge(point.fix, mono) <= FIX_AGE_MS),
      {fix, match, safelyInside, beyondBoundary}].slice(-12);
    const limit = match.edge.kmh;
    const changingLimit = !newFragment && confirmed && limit !== null && confirmed.match.edge.kmh !== limit;
    if (limit === null || !safelyInside || !routeSelection && connected.some(nearSplit)) {
      this.warningId = null;
      return routeSelection ? unknown(limit === null ? 'unverified' : 'uncertain')
        : changingLimit ? unknown('uncertain') : fallback;
    }
    if (changingLimit) {
      const edgeEvidence = this.window.slice(-3);
      if (edgeEvidence.length < 3 || fix.acquiredAt - edgeEvidence[0].fix.acquiredAt < 2_000
          || edgeEvidence.some(point => (routeSelection ? point.match.edge.kmh !== limit : point.match.edge.id !== match.edge.id)
            || !point.beyondBoundary || !point.safelyInside)) {
        this.warningId = null;
        return unknown('uncertain');
      }
    }
    if (!routeMatch && !useContinuity
        && (!this.directed || this.window.length < 3 || fix.acquiredAt - this.window[0].fix.acquiredAt < 2_000)) {
      return fallback;
    }
    if (routeMatch && route && this.crossesRoute(route, longitudeScale)) {
      return {current: {kmh: limit}, next: {reason: 'uncertain'}};
    }
    this.confirmedRoad = {fix, match};
    let next = this.predict(match, radius, routeSelection?.successor);
    if (routeSelection && 'id' in next && this.warningId === next.id && this.routeWarning?.id === next.id) {
      next = {...next, metres: Math.min(next.metres, this.routeWarning.metres)};
    }
    this.routeWarning = routeSelection && 'id' in next ? next : undefined;
    this.warningId = 'id' in next ? next.id : null;
    return {current: {kmh: limit}, next};
  }

  receive(fix: PositionFix, wall = fix.receivedWallMs): RoadReading {
    const mono = fix.receivedMonoMs;
    if (!this.isFresh(wall)) return this.reset('source');
    if (fixAge(fix, mono) < 0 || fixAge(fix, mono) > FIX_AGE_MS) return this.reset('stale');
    if (!finite(fix.accuracyM, 0, 25)) return this.reset('uncertain');
    if (this.previous?.generation !== fix.generation || this.previous && fix.acquiredAt - this.previous.acquiredAt > FIX_AGE_MS) this.reset();
    const previous = this.previous;
    if (previous && fix.acquiredAt <= previous.acquiredAt) return this.reading;
    this.previous = fix;
    const travel = previous ? distanceMetres(previous, fix) : 0;
    const elapsed = previous ? (fix.acquiredAt - previous.acquiredAt) / 1_000 : 0;
    // A reported accuracy can widen the calibrated interval. It cannot establish a smaller one.
    const radius = Math.max(this.manifest.uncertaintyM, fix.accuracyM);
    if (previous && travel > 60 * elapsed + 2 * radius) return this.reset('uncertain');
    let directionFrom = previous && travel >= radius ? previous : null;
    if (this.manifest.profile === 'NVDB-AREA-1') {
      this.recent = this.recent.filter(sample =>
        fix.acquiredAt - sample.acquiredAt <= FIX_AGE_MS && fixAge(sample, mono) <= FIX_AGE_MS);
      directionFrom ??= this.recent.find(sample => fix.acquiredAt - sample.acquiredAt <= AREA_DIRECTION_WINDOW_MS
        && distanceMetres(sample, fix) >= Math.max(radius, sample.accuracyM))
        ?? continuousDirection(this.recent, fix, radius) ?? null;
      this.recent = [fix, ...this.recent].slice(0, 12);
    }
    const direction = directionFrom ? bearing(directionFrom, fix) : null;
    const prior = this.window.at(-1);
    const plausible: Match[] = [];
    const candidates: Match[] = [];
    const longitudeScale = EARTH_METRES_PER_DEGREE * Math.cos(fix.latitude * Math.PI / 180);
    const lonRange = radius / longitudeScale;
    const latRange = radius / EARTH_METRES_PER_DEGREE;
    for (const { edge, west, east, south, north } of this.extents) {
      if (west > fix.longitude + lonRange || east < fix.longitude - lonRange
          || south > fix.latitude + latRange || north < fix.latitude - latRange) continue;
      const point = project(edge.shape, fix, longitudeScale, edge.elevations);
      if (!point || point.lateral > radius) continue;
      const candidate = {...point, edge, offset: point.offset * edge.length / point.length};
      plausible.push(candidate);
      if (direction !== null && !compatibleDirection(direction, candidate.tangent)) continue;
      if (prior && !this.coherent(prior, candidate, travel + 2 * radius, radius)) continue;
      candidates.push(candidate);
    }
    if (this.manifest.profile === 'NVDB-AREA-1') {
      return (this.reading = this.readArea(fix, plausible, direction, directionFrom, radius, longitudeScale));
    }
    if (candidates.length !== 1 || direction === null && !prior && previous !== null) {
      this.window = [];
      this.warningId = null;
      this.directed = false;
      return (this.reading = unknown('uncertain'));
    }
    const match = candidates[0];
    if (direction !== null) this.directed = true;
    if (!this.manifest.path.includes(match.edge.id)) this.wentOffPath = true;
    this.window.push({ fix, match });
    this.window = this.window.filter(point => fixAge(point.fix, mono) <= FIX_AGE_MS).slice(-12);
    if (!this.directed || this.window.length < 3 || fix.acquiredAt - this.window[0].fix.acquiredAt < 2_000) {
      return (this.reading = unknown('waiting'));
    }
    if (match.edge.kmh === null || match.offset - radius < 0 || match.offset + radius > match.edge.length) {
      this.warningId = null;
      return (this.reading = unknown('coverage'));
    }
    if (this.establishedLimit !== null && match.edge.kmh !== this.establishedLimit
        && this.window.slice(-3).some(point => {
          const sampleRadius = Math.max(this.manifest.uncertaintyM, point.fix.accuracyM);
          return point.match.edge.kmh !== match.edge.kmh || point.match.offset - sampleRadius < 5
            || point.match.offset + sampleRadius > point.match.edge.length;
        })) {
      this.warningId = null;
      return (this.reading = unknown('uncertain'));
    }
    this.establishedLimit = match.edge.kmh;
    const next = this.predict(match, radius);
    this.warningId = 'id' in next ? next.id : null;
    return (this.reading = { current: { kmh: match.edge.kmh }, next });
  }

  private predict(match: Match, radius: number, selected?: RouteSuccessor): RoadReading['next'] {
    let edge = match.edge;
    let distance = edge.length - match.offset;
    const visited = new Set<string>([edge.id]);
    while (distance - radius <= WARNING_RESET_METRES) {
      const pathIndex = this.wentOffPath ? -1 : this.manifest.path.indexOf(edge.id);
      const expected = pathIndex < 0 ? undefined : this.manifest.path[pathIndex + 1];
      const chosen = selected ? selected(edge) : expected ?? (edge.successors.length === 1 ? edge.successors[0] : undefined);
      if (!chosen) return { reason: edge.successors.length > 1 ? 'branch' : 'coverage' };
      const successor = this.edges?.get(chosen);
      if (!successor || visited.has(chosen) || successor.kmh === null) return { reason: 'coverage' };
      if (successor.kmh !== match.edge.kmh) {
        if (this.manifest.profile === 'NVDB-AREA-1' && !edge.confirmedTransitions?.includes(chosen)) {
          return { reason: 'unverified' };
        }
        const id = edge.to + ':' + edge.id + ':' + successor.id;
        const boundary = this.warningId === id ? WARNING_RESET_METRES : WARNING_METRES;
        if (distance - radius > 0 && distance + radius <= boundary) {
          // Stabilize decimal ties from the geometry projection before rounding to tens.
          const metres = Math.round(distance * 1000) / 1000;
          return { id, kmh: successor.kmh, metres: Math.max(10, Math.round(metres / 10) * 10) };
        }
        return { reason: distance - radius > WARNING_METRES ? 'clear' : 'uncertain' };
      }
      visited.add(chosen);
      edge = successor;
      distance += edge.length;
    }
    return { reason: 'clear' };
  }
}
