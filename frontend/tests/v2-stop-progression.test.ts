import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proposeStop, readStopProjection, type SavedStopAnchor, type StopRoute } from '../src/positionAnchorClient.ts';
import { StopProgression, StopRecovery, type StopCall } from '../src/stopProgression.ts';
import type { PositionFix } from '../src/positionSource.ts';
import { X32, X43 } from './field-route-fixture.ts';
import { X43_INBOUND_PATHS } from './field-x43-paths.ts';
import { distanceMetres } from '../src/positionSource.ts';

const base = Date.parse('2026-11-02T23:24:00+01:00');
const point = (latitude: number, longitude: number) => ({
  latitude, longitude, revision: 'synthetic-c1', mapping_revision: 'synthetic-m1', stop_place_version: '1', quay_version: '1',
});
const points = {
  B: point(69.0010, 18.0100), C: point(69.0040, 18.0200), D: point(69.0060, 18.0120),
  E: point(69.0030, 18.0300), F: point(69.0040, 18.0400), G: point(69.0050, 18.0500),
};
type Letter = keyof typeof points;
const call = (trip: string, position: number, letter: Letter): StopCall => ({
  position, occurrence_id: trip + '-o' + position, name: letter, stop_place_id: 'FIX:SP:' + letter,
  quay_id: 'FIX:Q:' + letter, coordinates: points[letter], coordinate_issue: null, arrival: null, departure: null,
});
const tripA = ['B', 'C', 'D', 'B', 'E', 'F', 'G'].map((letter, index) => call('A', index + 2, letter as Letter));
const tripB = ['G', 'D', 'C'].map((letter, index) => call('B', index + 3, letter as Letter));
const fix = (time: number, latitude: number, longitude: number, options?: Partial<PositionFix>): PositionFix => ({
  generation: 1, acquiredAt: base + time, receivedWallMs: base + time + 1000, receivedMonoMs: time + 1000,
  latitude, longitude, accuracyM: 8, speedMps: null, heading: null, ...options,
});
test('recovery requires a fresh unambiguous series and does not retarget a repeated platform or parallel street', () => {
  const recovery = new StopRecovery();
  const at = (letter: Letter, ms: number) => fix(ms, points[letter].latitude, points[letter].longitude);
  assert.equal(recovery.observe(tripA, 2, at('E', 0)), undefined);
  assert.equal(recovery.observe(tripA, 2, at('E', 3000)), undefined);
  assert.equal(recovery.observe(tripA, 2, at('E', 6000))?.name, 'E');
  for (const ms of [9000, 12000, 15000]) {
    assert.equal(recovery.observe(tripA, 2, at('B', ms)), undefined);
    assert.equal(recovery.observe(tripA, 2, fix(ms, points.E.latitude + 0.00044, points.E.longitude)), undefined);
  }
});
function publish(engine: StopProgression, sample: PositionFix) {
  return engine.receive(sample, sample.receivedMonoMs);
}

test('dated X43 follows the actual bridge and the Planetariet departure, including after reopen', () => {
  const calls: StopCall[] = X43.map(([name, quay_id, stop_place_id, [latitude, longitude]], index) => ({
    position: index + 1, occurrence_id: 'official-' + index, name, stop_place_id, quay_id,
    coordinates: point(latitude, longitude), arrival: null, departure: null, coordinate_issue: null,
    path_from_previous: X43_INBOUND_PATHS[name as keyof typeof X43_INBOUND_PATHS],
  }));
  const finland = calls.findIndex(item => item.name === 'Finland');
  let tracker = new StopProgression(calls);
  tracker.choose(calls[finland].occurrence_id, base, 0);
  tracker.bind(1);
  let time = 30_000;
  const run = (index: number, coldRecovery?: StopRecovery) => {
    const destination = calls[index];
    const from = calls[index - 1].coordinates!, to = destination.coordinates!;
    const path = [[from.latitude, from.longitude], ...destination.path_from_previous!,
      [to.latitude, to.longitude]] as const;
    let firstNear: number | undefined;
    let recoveryTime: number | undefined;
    for (let i = 1; i < path.length; i++) {
      const [latitude, longitude] = path[i - 1];
      const [endLat, endLon] = path[i];
      const length = distanceMetres({latitude, longitude}, {latitude: endLat, longitude: endLon});
      const steps = Math.ceil(length / 11);
      for (let j = 1; j <= steps; j++) {
        const part = j / steps;
        time += 1000;
        const sample = fix(time, latitude + part * (endLat - latitude), longitude + part * (endLon - longitude),
          {accuracyM: 1});
        publish(tracker, sample);
        if (coldRecovery) {
          if (distanceMetres(sample, to) + sample.accuracyM <= 45) firstNear ??= time;
          const match = coldRecovery.locate(calls, calls[index - 1].position, sample);
          if (match?.atStop && match.call === destination) recoveryTime ??= time;
        }
      }
    }
    assert.equal(tracker.read().estimate?.occurrenceId, destination.occurrence_id, destination.name!);
    if (coldRecovery) {
      assert.ok(firstNear !== undefined && recoveryTime !== undefined);
      assert.ok(recoveryTime - firstNear < 6000, 'Recovery must qualify Planetariet on approach, even without a dwell');
    }
  };
  run(finland + 1);
  run(finland + 2);
  run(finland + 3, new StopRecovery());
  const saved = tracker.read().estimate!;
  tracker = new StopProgression(calls);
  tracker.restore(saved, time);
  tracker.bind(1);
  run(finland + 4);
});
function approach(engine: StopProgression, time: number, from: Letter, to: Letter, generation = 1) {
  const segment = [0.68, 0.89, 1];
  return segment.map((part, index) => publish(engine, fix(time + index * 4000,
    points[from].latitude + part * (points[to].latitude - points[from].latitude),
    points[from].longitude + part * (points[to].longitude - points[from].longitude), { generation })));
}

test('X43 recovery at UiT/Planetariet permits normal progression for the next two stops', () => {
  const calls = (['B', 'C', 'E', 'F', 'G'] as const).map((letter, index) => ({
    ...call('X43', index + 1, letter),
    name: ['Kvaløysletta terminal', 'Bo-i-Nord', 'UiT/Planetariet', 'Neste stopp 1', 'Neste stopp 2'][index],
  }));
  const engine = new StopProgression(calls);
  engine.choose('X43-o1', base, 0);
  engine.bind(1);
  engine.interrupt();
  const recovery = new StopRecovery();
  const sample = (ms: number) => fix(ms, points.E.latitude, points.E.longitude, {generation: 2});
  const observations = [21000, 24000, 27000].map(ms => recovery.observe(calls, 1, sample(ms)));
  assert.equal(engine.read().estimate?.occurrenceId, 'X43-o1');
  assert.equal(observations[2]?.name, 'UiT/Planetariet');
  assert.equal(engine.choose(observations[2]!.occurrence_id, base + 27000, 27000), true);
  engine.bind(2);
  assert.equal(approach(engine, 50000, 'E', 'F', 2).at(-1)?.occurrenceId, 'X43-o4');
  assert.equal(approach(engine, 65000, 'F', 'G', 2).at(-1)?.occurrenceId, 'X43-o5');
});

test('start uses the selected occurrence and only coherent departure/approach advances one occurrence', () => {
  const engine = new StopProgression(tripA);
  assert.equal(engine.choose('A-o1', base, 0), false);
  assert.equal(engine.choose('B-o3', base, 0), false);
  assert.equal(engine.choose('A-o2', base, 0), true);
  engine.bind(1);
  assert.equal(publish(engine, fix(1000, points.C.latitude, points.C.longitude)), null);
  assert.deepEqual(approach(engine, 33000, 'B', 'C').map(value => value?.occurrenceId), [undefined, undefined, 'A-o3']);
  assert.equal(engine.read().assertion?.occurrenceId, 'A-o2');
  assert.equal(engine.read().estimate?.basis, 'gps');
  assert.equal(tripA.filter(item => item.quay_id === 'FIX:Q:B').length, 2);
});

test('a steady one-fix-per-second approach retains enough evidence to advance', () => {
  const engine = new StopProgression(tripA);
  engine.restore({occurrenceId: 'A-o2', basis: 'gps', evidenceAt: base}, 0);
  engine.bind(1);
  for (let i = 0; i <= 12; i++) {
    const f = i/12;
    publish(engine, fix((i+1)*1000,
      points.B.latitude + f * (points.C.latitude - points.B.latitude),
      points.B.longitude + f * (points.C.longitude - points.B.longitude)));
  }
  assert.equal(engine.read().estimate?.occurrenceId, 'A-o3');
});

test('the selected leg survives a junction queue and one stray fix, then recovers after a wrong exit', () => {
  const xy = (east: number, north = 0) => [north / 111_195, east / 111_195] as const;
  const from = {...call('junction', 1, 'B'), coordinates: point(...xy(0))};
  const to = {...call('junction', 2, 'C'), coordinates: point(...xy(130, 250)),
    path_from_previous: [xy(0), xy(100), xy(118, 11), xy(130, 32), xy(130, 250)]};
  const calls = [from, to];
  const engine = new StopProgression(calls);
  engine.restore({occurrenceId: from.occurrence_id, basis: 'gps', evidenceAt: base}, 0);
  engine.bind(1);
  const recovery = new StopRecovery();
  let ms = 0;
  const sample = (east: number, north = 0) => {
    const raw = fix(ms += 1_000, ...xy(east, north), {accuracyM: 3});
    assert.equal(publish(engine, raw), null);
    return recovery.locate(calls, from.position, raw);
  };
  for (const east of [40, 55, 70, 85, 100, 100, 100]) sample(east);
  assert.equal(engine.supportsTravel(), true);
  assert.equal(recovery.betweenStops, true);
  for (const [east, north] of [[100, 0], [110, 6], [118, 11], [126, 22], [130, 32], [130, 39]]) {
    assert.deepEqual(sample(east, north), {call: from, atStop: false});
    assert.equal(engine.supportsTravel(), true);
  }
  // This fix still fits the route and the speed envelope, but it cannot
  // establish a new minimum offset unless the next fix corroborates it.
  assert.deepEqual(sample(130, 79), {call: from, atStop: false});
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(sample(130, 39), {call: from, atStop: false});
    assert.equal(engine.supportsTravel(), true);
  }
  assert.deepEqual(sample(88, 39), {call: from, atStop: false});
  assert.deepEqual(sample(130, 39), {call: from, atStop: false});
  for (const [index, east] of [165, 175, 185, 195].entries()) {
    const match = sample(east, 44);
    assert.equal(engine.supportsTravel(), index < 3);
    assert.equal(match?.atStop, index < 3 ? false : undefined);
  }
  assert.equal(engine.read().reason, 'reanchor');
  for (const [east, north] of [[170, 51], [150, 61], [131, 73], [130, 83], [130, 94], [130, 105], [130, 116], [130, 127], [130, 138]]) {
    assert.notEqual(sample(east, north)?.atStop, true);
  }
  assert.equal(recovery.betweenStops, true);
  assert.equal(engine.read().estimate?.occurrenceId, from.occurrence_id);
});

test('motion and a dwell on a parallel street cannot record a stop on the selected route', () => {
  const xy = (east: number, north = 0) => [north / 111_195, east / 111_195] as const;
  const from = {...call('parallel', 1, 'B'), coordinates: point(...xy(0))};
  const to = {...call('parallel', 2, 'C'), coordinates: point(...xy(220)), path_from_previous: [xy(0), xy(220)]};
  const calls = [from, to];
  for (const accuracyM of [3, 15]) {
    const engine = new StopProgression(calls);
    engine.restore({occurrenceId: from.occurrence_id, basis: 'gps', evidenceAt: base}, 0);
    engine.bind(1);
    const recovery = new StopRecovery();
    for (const [index, east] of [115, 135, 155, 175, 195, 215, 220, 220, 220, 220, 220, 220, 220, 220].entries()) {
      const raw = fix((index + 1) * 1_000, ...xy(east, 20), {accuracyM});
      assert.equal(publish(engine, raw), null, `progression with ${accuracyM} m accuracy`);
      assert.notEqual(recovery.locate(calls, from.position, raw)?.atStop, true, `recovery with ${accuracyM} m accuracy`);
    }
    assert.equal(engine.read().estimate?.occurrenceId, from.occurrence_id);
  }
});

const localPoint = (east: number, north = 0) => [north / 111_195, east / 111_195] as const;
const localFix = (time: number, east: number, north = 0) => fix(time, ...localPoint(east, north), {accuracyM: 3});

function trackingLeg(end: readonly [number, number], path: readonly (readonly [number, number])[]) {
  const from = {...call('local', 1, 'B'), coordinates: point(...localPoint(0))};
  const to = {...call('local', 2, 'C'), coordinates: point(...localPoint(...end)),
    path_from_previous: path.map(([east, north]) => localPoint(east, north))};
  const calls = [from, to];
  const engine = new StopProgression(calls);
  engine.restore({occurrenceId: from.occurrence_id, basis: 'gps', evidenceAt: base}, 0);
  engine.bind(1);
  return {from, to, calls, engine};
}

test('a nearby forward fold cannot establish the anchored leg at an impossible offset', () => {
  const {engine} = trackingLeg([100, 100], [[0, 0], [400, 0], [400, 8], [120, 8], [100, 100]]);
  publish(engine, localFix(1000, 130));
  publish(engine, localFix(2000, 145));
  publish(engine, localFix(3000, 160, 8));
  assert.equal(engine.supportsTravel(), false);
  for (const [index, east] of [165, 180, 195, 210].entries()) publish(engine, localFix(4000 + index * 1000, east));
  assert.equal(engine.read().reason, 'tracking');
  assert.equal(engine.supportsTravel(), true);
});

test('three contradictory half-second fixes do not confirm a deviation', () => {
  const {engine} = trackingLeg([500, 0], [[0, 0], [500, 0]]);
  for (const ms of [1000, 1500, 2000, 2500]) {
    publish(engine, localFix(ms, 150, 60));
    assert.equal(engine.read().reason, 'tracking');
  }
  publish(engine, localFix(3000, 150, 60));
  assert.equal(engine.read().reason, 'reanchor');
});

test('recovered travel expires at an endpoint if the bus misses the platform', () => {
  const {from, calls} = trackingLeg([220, 60], [[0, 0], [220, 0]]);
  const recovery = new StopRecovery();
  for (const [index, east] of [70, 85, 100, 115, 130, 145, 160].entries()) {
    recovery.locate(calls, from.position, localFix(index * 1000, east));
  }
  assert.equal(recovery.betweenStops, true);
  for (const [index, east] of [175, 190, 205, 220, 235, 250].entries()) {
    assert.notEqual(recovery.locate(calls, from.position, localFix(7000 + index * 1000, east))?.atStop, true);
  }
  assert.equal(recovery.betweenStops, false);
});

test('a cold jump to a platform cannot start its arrival dwell', () => {
  const {from, to, calls} = trackingLeg([220, 0], [[0, 0], [220, 0]]);
  const recovery = new StopRecovery();
  recovery.locate(calls, from.position, localFix(0, 100));
  for (const ms of [1000, 4000, 7000]) assert.equal(recovery.locate(calls, from.position, localFix(ms, 220)), undefined);
  assert.deepEqual(recovery.locate(calls, from.position, localFix(10000, 220)), {call: to, atStop: true});
});

test('arrival requires the destination side of a folded leg and accepts a 15 m offset platform', () => {
  const {from, to, calls, engine} = trackingLeg([175, 20], [[0, 0], [400, 0], [400, 100], [160, 100], [160, 20]]);
  const recovery = new StopRecovery();
  for (const [index, east] of [100, 115, 130, 145, 160, 175, 175, 175, 175, 175, 175, 175, 175].entries()) {
    const raw = localFix((index + 1) * 1000, east);
    assert.equal(publish(engine, raw), null);
    assert.notEqual(recovery.locate(calls, from.position, raw)?.atStop, true);
  }
  const atPlatform = new StopRecovery();
  for (const ms of [0, 3000]) assert.equal(atPlatform.locate(calls, from.position, localFix(ms, 175, 20)), undefined);
  assert.deepEqual(atPlatform.locate(calls, from.position, localFix(6000, 175, 20)), {call: to, atStop: true});
});

test('a late callback cannot resume 3→6 and correction resists a contradictory early fix', () => {
  const engine = new StopProgression(tripA);
  engine.choose('A-o3', base, 0);
  engine.bind(1);
  engine.interrupt();
  assert.equal(engine.read().stale, true);
  assert.equal(engine.read().estimate?.occurrenceId, 'A-o3');
  assert.ok(approach(engine, 21000, 'C', 'D').every(result => result === null));
  assert.equal(engine.choose('A-o6', base + 40000, 40000), true);
  engine.bind(2);
  assert.equal(publish(engine, fix(41000, points.F.latitude, points.F.longitude, { generation: 2 })), null);
  assert.equal(engine.read().reason, 'protecting');
  assert.equal(engine.read().estimate?.occurrenceId, 'A-o6');
  assert.equal(publish(engine, fix(61000, points.F.latitude, points.F.longitude)), null);
  assert.deepEqual(approach(engine, 63000, 'E', 'F', 2).map(value => value?.occurrenceId), [undefined, undefined, 'A-o7']);
  assert.equal(engine.read().assertion?.occurrenceId, 'A-o6');
  assert.equal(engine.read().assertion?.evidenceAt, base + 40000);
  engine.interrupt(true);
  assert.equal(engine.read().estimate, null);
});

test('weak, stale, duplicated, implausible and overlapping fixes never advance by age or point alone', () => {
  const engine = new StopProgression(tripA);
  engine.choose('A-o4', base, 0);
  engine.bind(1);
  const raw = fix(21000, points.B.latitude, points.B.longitude, { accuracyM: 31 });
  assert.equal(publish(engine, raw), null);
  assert.equal(engine.read().reason, 'poor');
  assert.equal(publish(engine, raw), null);
  assert.equal(publish(engine, fix(23000, points.B.latitude, points.B.longitude, { receivedWallMs: base + 35_000 })), null);
  assert.equal(engine.read().reason, 'stale');
  assert.ok(approach(engine, 31000, 'D', 'B').every(value => value === null));
  assert.equal(engine.read().reason, 'ambiguous');
  assert.equal(engine.read().estimate?.occurrenceId, 'A-o4');
  assert.equal(publish(engine, fix(40000, points.G.latitude, points.G.longitude)), null);
  assert.equal(engine.read().reason, 'reanchor');
  const missing = new StopProgression([tripA[0], { ...tripA[1], coordinates: null, coordinate_issue: 'validity-unknown' }]);
  assert.equal(missing.canFollow('A-o2'), false);
});

test('a post-protection jump requires an explicit correction before later coherent fixes can advance', () => {
  const engine = new StopProgression(tripA);
  engine.choose('A-o2', base, 0);
  engine.bind(1);
  publish(engine, fix(21_000, points.B.latitude, points.B.longitude));
  assert.equal(publish(engine, fix(22_000, points.F.latitude, points.F.longitude)), null);
  assert.equal(engine.read().reason, 'reanchor');
  engine.invalidate('poor');
  assert.equal(engine.read().reason, 'reanchor');
  assert.ok(approach(engine, 25_000, 'B', 'C').every(value => value === null));
  assert.equal(engine.read().estimate?.occurrenceId, 'A-o2');
  assert.equal(engine.choose('A-o2', base + 40_000, 40_000), true);
  assert.deepEqual(approach(engine, 61_000, 'B', 'C').map(value => value?.occurrenceId),
    [undefined, undefined, 'A-o3']);
});

test('A-o8 maps by exact proven Quay to B-o3 after midnight, preserving original origin and time', () => {
  const anchor: SavedStopAnchor = {
    workday_id: 'W1', activity_id: 'A', service_date: '2026-11-02', journey_id: 'A-journey', pattern_id: 'A-pattern',
    occurrence_id: 'A-o8', revision: 6, route_basis: 'a'.repeat(64), origin: 'gps',
    evidence_at: '2026-11-02T23:48:00+01:00', saved_at: '2026-11-02T23:48:02+01:00', asserted_at: null, carried_from: null,
    quay_id: 'FIX:Q:G', stop_place_id: 'FIX:SP:G', coordinate_revision: 'synthetic-c1', mapping_revision: 'synthetic-m1',
    quay_version: '1', stop_place_version: '1',
  };
  const route: StopRoute = { activity_id: 'B', service_date: '2026-11-03', journey_id: 'B-journey', pattern_id: 'B-pattern',
    decision_revision: 1, start_position: 3, end_position: 5, basis: 'b'.repeat(64), compatible: true, source_version: 'synthetic' };
  const result = proposeStop(anchor, 'W1', route, tripB);
  assert.equal(result?.kind === 'unique' && result.call.occurrence_id, 'B-o3');
  assert.equal(Date.parse('2026-11-03T00:08:00+01:00') - Date.parse(anchor.evidence_at), 20 * 60 * 1000);
  assert.equal(anchor.origin, 'gps');
  assert.equal(proposeStop(anchor, 'W2', route, tripB), null);
  assert.equal(proposeStop(anchor, 'W1', route, tripB.slice(1))?.kind, 'no-match');
  assert.equal(proposeStop(anchor, 'W1', route, [...tripB, call('B', 6, 'G')])?.kind, 'ambiguous');
  assert.equal(proposeStop(anchor, 'W1', route, [{ ...tripB[0], quay_id: 'FIX:Q:G-other' }, ...tripB.slice(1)])?.kind, 'no-match');
  assert.equal(proposeStop(anchor, 'W1', route, [{ ...tripB[0], coordinates: null }, ...tripB.slice(1)])?.kind, 'unverified');
});

test('the official NSR archive projection supplies a manual stop without GPS or a handoff proposal', () => {
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const auth = { workdayId: 'W1', activityId: 'B', expiresAt, request: async () => null, mutation: async () => null };
  const route = { activity_id: 'B', service_date: '2026-11-23', journey_id: 'TRO:ServiceJourney:20_260918101387157_1133',
    pattern_id: 'TRO:JourneyPattern:pilot', decision_revision: 1, start_position: 80, end_position: 80,
    basis: 'b'.repeat(64), compatible: true, status: 'compatible', source_version: 'a'.repeat(64) };
  const pilotCall = { position: 80, occurrence_id: 'pilot-80', name: 'Steinnes snuplass', stop_place_id: 'NSR:StopPlace:54202',
    quay_id: 'NSR:Quay:92496', coordinates: null, coordinate_issue: 'validity-unknown', arrival: null, departure: null };
  const source = { contract: 'nsr-quay-coordinate-v1', revision: 'nsr-line20-2026-11-20-v2', provider: 'Entur NSR',
    source_url: 'https://developer.entur.no/open-data/stops', license_url: 'https://data.norge.no/nlod/en/2.0' };
  const value = { workday_id: 'W1', activity_id: 'B', expires_at: expiresAt, terminal: false, route,
    calls: [pilotCall], reason: null, source };
  const projection = readStopProjection(value, auth);
  assert.deepEqual(projection.calls, [pilotCall]);
  const engine = new StopProgression(projection.calls);
  assert.equal(engine.choose(pilotCall.occurrence_id, base, 0), true);
  assert.equal(engine.canFollow(pilotCall.occurrence_id), false);
  const previous: SavedStopAnchor = { workday_id: 'W1', activity_id: 'A', service_date: '2026-11-23',
    journey_id: 'previous', pattern_id: 'previous-pattern', occurrence_id: 'previous-stop', revision: 1,
    route_basis: 'c'.repeat(64), origin: 'manual', evidence_at: expiresAt, saved_at: expiresAt, asserted_at: expiresAt,
    carried_from: null, quay_id: pilotCall.quay_id, stop_place_id: pilotCall.stop_place_id,
    coordinate_revision: null, mapping_revision: null, quay_version: null, stop_place_version: null };
  assert.equal(proposeStop(previous, 'W1', projection.route, projection.calls)?.kind, 'unverified');
  assert.doesNotThrow(() => readStopProjection({ ...value, source: { ...source, revision: 'nsr-line20-2026-11-20-v1',
    source_url: 'https://developer.entur.org/stop-places-v1-read/' } }, auth));
  assert.throws(() => readStopProjection({ ...value,
    source: { ...source, source_url: 'https://developer.entur.no/open-data/stops?unapproved=1' } }, auth));
});

test('dated city stop projections allow only the published, pinned NSR archives', () => {
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const auth = { workdayId: 'W1', activityId: 'A', expiresAt, request: async () => null, mutation: async () => null };
  const value = { workday_id: 'W1', activity_id: 'A', expires_at: expiresAt, terminal: false,
    route: null, calls: [], reason: null, source: { contract: 'nsr-quay-coordinate-v1',
      provider: 'Entur NSR', revision: 'pinned', license_url: 'https://data.norge.no/nlod/en/2.0', source_url: '' } };
  const prefix = 'https://storage.googleapis.com/marduk-production/tiamat/';
  for (const file of ['55_Troms', 'CurrentAndFuture']) {
    value.source.source_url = prefix + file + '_latest.zip?generation=1795345333303902';
    assert.deepEqual(readStopProjection(value, auth), value);
  }
  for (const url of [prefix + 'CurrentAndFuture_latest.zip', value.source.source_url + '&other=1',
    value.source.source_url.replace('marduk-production', 'other-bucket')]) {
    value.source.source_url = url;
    assert.throws(() => readStopProjection(value, auth));
  }
});

test('GPS can identify every unique occurrence and preview an approaching segment without claiming an arrival', () => {
  const calls = ['B', 'C', 'D', 'E', 'F', 'G'].map((letter, index) => call('field', index + 1, letter as Letter));
  for (const stop of calls) {
    const recovery = new StopRecovery();
    const at = (ms: number) => fix(ms, stop.coordinates!.latitude, stop.coordinates!.longitude);
    assert.equal(recovery.locate(calls, 0, at(0)), undefined);
    assert.equal(recovery.locate(calls, 0, at(3000)), undefined);
    assert.deepEqual(recovery.locate(calls, 0, at(6000)), {call: stop, atStop: true});
  }

  const recovery = new StopRecovery();
  const from = points.E, to = points.F;
  for (const [index, ratio] of [0.35, 0.5, 0.65].entries()) {
    const reading = recovery.locate(calls, 1, fix(index * 4000,
      from.latitude + ratio * (to.latitude - from.latitude),
      from.longitude + ratio * (to.longitude - from.longitude)));
    assert.deepEqual(reading, index === 2 ? {call: calls[3], atStop: false} : undefined);
  }
  assert.equal(recovery.locate(calls, 5, fix(12000, from.latitude, from.longitude)), undefined);
});

const datedCalls = (code: string, rows: typeof X32 | typeof X43): StopCall[] =>
  rows.map(([name, quay_id, stop_place_id, [latitude, longitude]], index) => ({
    name, quay_id, stop_place_id, position: index + 1, occurrence_id: code + '-' + (index + 1),
    coordinates: point(latitude, longitude), coordinate_issue: null, arrival: null, departure: null,
  }));

test('dated X43 requalifies the Planetariet approach after a detour without recording an arrival', () => {
  const calls = datedCalls('X43', X43).map(call => ({...call, path_from_previous: X43_INBOUND_PATHS[call.name!]}));
  const target = calls.find(call => call.name === 'UiT/Planetariet')!;
  const from = calls[calls.indexOf(target) - 1];
  const lastArrival = calls[calls.indexOf(from) - 1];
  const path = target.path_from_previous;
  const legs = path.slice(1).map(([latitude, longitude], index) => {
    const [fromLat, fromLon] = path[index];
    return {fromLat, fromLon, latitude, longitude, length: distanceMetres({latitude, longitude}, {latitude: fromLat, longitude: fromLon})};
  });
  const leg = legs.reduce((longest, candidate) => candidate.length > longest.length ? candidate : longest);
  const sample = (ms: number, part: number) => fix(ms,
    leg.fromLat + part * (leg.latitude - leg.fromLat), leg.fromLon + part * (leg.longitude - leg.fromLon), {accuracyM: 1});
  const first = sample(4000, .35);
  const recovery = new StopRecovery();
  assert.equal(recovery.locate(calls, lastArrival.position, {...first, acquiredAt: base, latitude: first.latitude + .005}), undefined);
  assert.equal(recovery.locate(calls, lastArrival.position, first), undefined);
  const step = 15 / leg.length;
  assert.equal(recovery.locate(calls, lastArrival.position, sample(7100, .35 + step)), undefined);
  assert.equal(recovery.locate(calls, lastArrival.position, sample(10200, .35 + 2 * step)), undefined);
  const stopped = sample(13300, .35 + 3 * step);
  assert.deepEqual(recovery.locate(calls, lastArrival.position, stopped), {call: from, atStop: false});
  for (let ms = 16400; ms < 50000; ms += 3100) {
    assert.deepEqual(recovery.locate(calls, lastArrival.position, sample(ms, .35 + 3 * step)), {call: from, atStop: false});
  }
  assert.equal(recovery.locate(calls, lastArrival.position, sample(61000, .35 + 2 * step)), undefined);
  assert.equal(recovery.betweenStops, false);
});

test('recovered travel yields to competing ordered motion or an unrelated platform', () => {
  const xy = (east: number, north = 0) => [north / 111195, east / 111195] as const;
  const place = (position: number, east: number, north = 0, path_from_previous?: StopCall['path_from_previous']) => ({
    ...call('ambiguity', position, 'B'), quay_id: `Q-${position}`, stop_place_id: `SP-${position}`,
    coordinates: point(...xy(east, north)), path_from_previous,
  });
  const from = place(1, 0);
  const to = place(2, 1000, 0, [xy(0), xy(1000)]);
  const crossing = place(3, 200, 150);
  const rejoin = place(4, 900, 150, [xy(200, 150), xy(400), xy(700), xy(900, 150)]);
  const sample = (east: number, ms: number) => fix(ms, ...xy(east), {accuracyM: 1});
  const recover = (calls: StopCall[]) => {
    const tracker = new StopRecovery();
    tracker.locate(calls, 1, sample(180, 0));
    tracker.locate(calls, 1, sample(205, 3100));
    assert.deepEqual(tracker.locate(calls, 1, sample(230, 6200)), {call: from, atStop: false});
    return tracker;
  };
  const competing = [from, to, crossing, rejoin];
  const tracker = recover(competing);
  tracker.locate(competing, 1, sample(380, 11200));
  tracker.locate(competing, 1, sample(430, 14300));
  tracker.locate(competing, 1, sample(465, 17400));
  assert.equal(tracker.locate(competing, 1, sample(505, 20500)), undefined);
  assert.equal(tracker.betweenStops, false);

  const platform = [from, to, place(3, 315, 20)];
  const later = recover(platform);
  assert.equal(later.locate(platform, 1, sample(315, 9300)), undefined);
  assert.equal(later.betweenStops, false);
});

test('dated X32 and X43 variants qualify each unambiguous occurrence from a start anywhere', () => {
  for (const [code, rows, ambiguous] of [['X32', X32, [17, 30]], ['X43', X43, []]] as const) {
    const calls = datedCalls(code, rows);
    for (const stop of calls) {
      const recovery = new StopRecovery();
      const samples = [0, 3100, 6200].map(ms =>
        recovery.locate(calls, 0, fix(ms, stop.coordinates!.latitude, stop.coordinates!.longitude, {accuracyM: 1})));
      assert.equal(samples[0], undefined);
      assert.equal(samples[1], undefined);
      assert.equal(samples[2]?.call, (ambiguous as readonly number[]).includes(stop.position) ? undefined : stop);
    }
  }
});

test('dated X43 finds UiT/Planetariet after Bo-i-Nord; X32 finds Grevlingvegen between stops', () => {
  const x43 = datedCalls('X43', X43);
  const planetarium = x43[18].coordinates!;
  const x43Recovery = new StopRecovery();
  const hold = [0, 3100, 6200].map(ms =>
    x43Recovery.locate(x43, 17, fix(ms, planetarium.latitude, planetarium.longitude, {accuracyM: 1})));
  assert.deepEqual(hold[2], {call: x43[18], atStop: true});

  const x32 = datedCalls('X32', X32);
  const x32Recovery = new StopRecovery();
  const from = x32[24].coordinates!, to = x32[25].coordinates!;
  const moving = [0.3, 0.45, 0.6].map((part, i) => x32Recovery.locate(x32, 23, fix(i * 4000,
    from.latitude + part * (to.latitude - from.latitude),
    from.longitude + part * (to.longitude - from.longitude), {accuracyM: 1})));
  assert.deepEqual(moving[2], {call: x32[24], atStop: false});
  assert.equal(x32[moving[2]!.call.position].name, 'Grevlingvegen');

  for (const [calls, start, end] of [[x43, 19, 21], [x32, 26, 28]] as const) {
    const engine = new StopProgression(calls);
    engine.restore({occurrenceId: calls[start - 1].occurrence_id, basis: 'gps', evidenceAt: base}, 0);
    engine.bind(1);
    let time = 0;
    for (let current = start; current < end; current++) {
      const a = calls[current - 1].coordinates!, b = calls[current].coordinates!;
      let last;
      for (const part of [0.52, 0.75, 1]) {
        time += 4000;
        last = publish(engine, fix(time, a.latitude + part * (b.latitude - a.latitude),
          a.longitude + part * (b.longitude - a.longitude), {accuracyM: 1}));
      }
      assert.equal(last?.occurrenceId, calls[current].occurrence_id);
    }
  }
});
