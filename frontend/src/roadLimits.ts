import { distanceMetres, fixAge, type PositionFix } from './positionSource.ts';

export const WARNING_METRES = 300;
const WARNING_RESET_METRES = 320;
const FIX_AGE_MS = 5_000;
const AREA_DIRECTION_WINDOW_MS = 3_000;
const EARTH_METRES_PER_DEGREE = 111_195.08;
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

function bearing(from: PositionFix, to: PositionFix) {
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

type Anchor = { fix: PositionFix; match: Match };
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
  private readonly geometryOnly: boolean;
  private situationLease: number;
  private previous: PositionFix | null = null;
  private recent: PositionFix[] = [];
  private window: Anchor[] = [];
  private consensus: { fix: PositionFix; kmh: number }[] = [];
  private reading: RoadReading = unknown('waiting');
  private establishedLimit: number | null = null;
  private warningId: string | null = null;
  private wentOffPath = false;
  private directed = false;
  private confirmedRoad?: Anchor;
  private weakerRoadFixes = 0;
  private route: readonly (readonly Point[])[] = [];
  private routeDependent = false;

  constructor(private readonly manifest: RoadManifest) {
    this.edges = bindings(manifest);
    this.extents = this.edges ? Array.from(this.edges.values(), extent) : [];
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
    this.wentOffPath = false;
    this.directed = false;
    this.confirmedRoad = undefined;
    this.weakerRoadFixes = 0;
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

  private coherent(prior: Anchor, candidate: Match, budget: number, radius: number) {
    if (prior.match.edge.id === candidate.edge.id) {
      const delta = candidate.offset - prior.match.offset;
      return delta >= -radius && delta <= budget;
    }
    const initial = prior.match.edge;
    const pending = initial.successors.map(id => ({ id, travelled: initial.length - prior.match.offset, depth: 1 }));
    const shortest = new Map<string, number>();
    while (pending.length) {
      const next = pending.shift()!;
      if (next.travelled > budget || next.depth > 8 || (shortest.get(next.id) ?? Infinity) <= next.travelled) continue;
      shortest.set(next.id, next.travelled);
      if (next.id === candidate.edge.id && next.travelled + candidate.offset <= budget) return true;
      const edge = this.edges?.get(next.id);
      edge?.successors.forEach(id => pending.push({ id, travelled: next.travelled + edge.length, depth: next.depth + 1 }));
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

  private observedRoute(radius: number, longitudeScale: number) {
    const [latest, middle, ...earlier] = this.recent;
    const first = earlier.find(fix => latest.acquiredAt - fix.acquiredAt >= 2_000);
    if (!middle || !first) return;
    const fixes = this.recent.slice(0, this.recent.indexOf(first) + 1);
    const observed = this.route.flatMap(shape => {
      const projections = fixes.map(fix => project(shape, fix, longitudeScale));
      if (!projections.every((point, index) => point && point.lateral <= Math.max(radius, fixes[index].accuracyM))) return [];
      const current = projections[0]!, oldest = projections.at(-1)!;
      if (current.offset - oldest.offset <= latest.accuracyM + first.accuracyM
          || projections.some((point, index) => index > 0
            && point!.offset - projections[index - 1]!.offset > fixes[index].accuracyM + fixes[index - 1].accuracyM)) return [];
      return [{shape, current}];
    });
    if (observed.length === 1) return observed[0];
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

  private readArea(fix: PositionFix, plausible: Match[], direction: number | null, radius: number, longitudeScale: number) {
    const mono = fix.receivedMonoMs;
    const confirmed = this.confirmedRoad;
    const directed = this.separateLevels(plausible.filter(candidate => direction === null || compatibleDirection(direction, candidate.tangent)),
      confirmed, fix, radius, direction);
    const nearSplit = ({edge, offset}: Match) => edge.splitStart && offset < radius + 5
      || edge.splitEnd && offset + radius > edge.length;
    const uncertainFallback = directed.some(nearSplit);
    const fallback = uncertainFallback ? unknown('uncertain') : this.areaReading(directed, fix, plausible.length > 0);
    if (uncertainFallback) this.consensus = [];
    const prior = this.window.at(-1);
    const anchor = prior && fixAge(prior.fix, mono) <= FIX_AGE_MS ? prior
      : confirmed && fixAge(confirmed.fix, mono) <= FIX_AGE_MS ? confirmed : undefined;
    const follows = (candidate: Match) => !anchor || this.coherent(anchor, candidate,
      distanceMetres(anchor.fix, fix) + 2 * radius, radius);
    const route = plausible.length > 1 && this.route.length ? this.observedRoute(radius, longitudeScale) : undefined;
    const supported = route ? directed.filter(candidate => {
      const point = project(route.shape, candidate, longitudeScale);
      return point && point.lateral <= Math.min(radius, 6)
        && Math.abs(point.offset - route.current.offset) <= radius
        && !plausible.some(other => other.lateral + Math.min(3, radius / 2) < candidate.lateral)
        && compatibleDirection(route.current.tangent, candidate.tangent);
    }) : [];
    const routeMatch = supported.length === 1 && follows(supported[0]) ? supported[0] : undefined;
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
    this.window = [...this.window.filter(point => fixAge(point.fix, mono) <= FIX_AGE_MS), {fix, match}].slice(-12);
    const inside = match.offset >= radius && match.offset + radius <= match.edge.length;
    const limit = match.edge.kmh;
    const changingLimit = confirmed && limit !== null && confirmed.match.edge.kmh !== limit;
    if (limit === null || !inside || connected.some(nearSplit)) {
      this.warningId = null;
      return changingLimit ? unknown('uncertain') : fallback;
    }
    if (changingLimit) {
      const edgeEvidence = this.window.slice(-3);
      if (edgeEvidence.length < 3 || fix.acquiredAt - edgeEvidence[0].fix.acquiredAt < 2_000
          || edgeEvidence.some(point => point.match.edge.id !== match.edge.id
            || point.match.offset - Math.max(this.manifest.uncertaintyM, point.fix.accuracyM) < 5
            || point.match.offset + Math.max(this.manifest.uncertaintyM, point.fix.accuracyM) > point.match.edge.length)) {
        this.warningId = null;
        return unknown('uncertain');
      }
    }
    if (!routeMatch && !useContinuity
        && (!this.directed || this.window.length < 3 || fix.acquiredAt - this.window[0].fix.acquiredAt < 2_000)) {
      return fallback;
    }
    this.confirmedRoad = {fix, match};
    this.routeDependent ||= Boolean(routeMatch && !qualifiesWithoutRoute);
    const next = this.predict(match, radius);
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
      return (this.reading = this.readArea(fix, plausible, direction, radius, longitudeScale));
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

  private predict(match: Match, radius: number): RoadReading['next'] {
    let edge = match.edge;
    let distance = edge.length - match.offset;
    const visited = new Set<string>([edge.id]);
    while (distance - radius <= WARNING_RESET_METRES) {
      const pathIndex = this.wentOffPath ? -1 : this.manifest.path.indexOf(edge.id);
      const expected = pathIndex < 0 ? undefined : this.manifest.path[pathIndex + 1];
      const chosen = expected ?? (edge.successors.length === 1 ? edge.successors[0] : undefined);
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
