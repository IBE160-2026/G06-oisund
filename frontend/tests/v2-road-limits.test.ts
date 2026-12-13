import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindings, RoadLimits, WARNING_METRES, type RoadManifest } from '../src/roadLimits.ts';
import type { PositionFix } from '../src/positionSource.ts';

const epoch = Date.parse('2026-11-20T12:00:00Z');
const degree = 111_195.08;
const metres = (east: number, north = 0) => [east / degree, north / degree] as const;
type Edge = RoadManifest['packages'][number]['edges'][number];
const edge = (id: string, from: string, to: string, start: number, end: number, kmh: number | null, successors: string[]): Edge =>
  ({ id, from, to, length: end - start, shape: [metres(start), metres(end)], kmh, successors });
const a = edge('A', 'N0', 'N1', 0, 420, 50, ['B']);
const b = edge('B', 'N1', 'N2', 420, 620, 30, ['C']);
const c = edge('C', 'N2', 'N3', 620, 1_100, 70, []);
const snapshot = (edges: Edge[] = [a, b, c], path = edges.map(item => item.id)): RoadManifest => ({
  id: 'synthetic-west', revision: '1', profile: 'SL-LAB-1', uncertaintyM: 8,
  retrievedAt: new Date(epoch - 5_000).toISOString(), checkedAt: new Date(epoch - 1_000).toISOString(),
  validUntil: new Date(epoch + 300_000).toISOString(), path, packages: [{ id: 'whole', revision: '1', edges }],
});
const fix = (east: number, time: number, north = 0, extras: Partial<PositionFix> = {}): PositionFix => ({
  longitude: metres(east, north)[0], latitude: metres(east, north)[1], accuracyM: 8, heading: null, speedMps: null,
  generation: 1, acquiredAt: epoch + time, receivedWallMs: epoch + time, receivedMonoMs: time, ...extras,
});
function path(engine: RoadLimits, positions: number[], start = 0) {
  for (const [i, position] of positions.entries()) engine.receive(fix(position, start + 1_000 * i));
  return engine.read(start + 1_000 * (positions.length - 1), epoch + start + 1_000 * (positions.length - 1));
}

test('current limit waits for motion, three fixes and two seconds', () => {
  assert.equal(WARNING_METRES, 300);
  const still = new RoadLimits(snapshot());
  assert.deepEqual(path(still, [100, 100, 100]).current, { reason: 'waiting' });
  const engine = new RoadLimits(snapshot());
  assert.deepEqual(path(engine, [80, 90]).current, { reason: 'waiting' });
  assert.deepEqual(engine.receive(fix(100, 2_000)).current, { kmh: 50 });
  assert.notEqual(engine.read(2_000, epoch + 2_000).next, null);
});

test('nearest warning is shown only within the whole 300 m interval and on late start', () => {
  const engine = new RoadLimits(snapshot());
  assert.equal('kmh' in path(engine, [98, 110, 122]).next, false);
  assert.deepEqual(engine.receive(fix(134, 3_000)).next, { kmh: 30, metres: 290, id: 'N1:A:B' });
  const late = new RoadLimits(snapshot());
  assert.deepEqual(path(late, [274, 286, 298]).next, { kmh: 30, metres: 120, id: 'N1:A:B' });
  const up = new RoadLimits(snapshot());
  assert.deepEqual(path(up, [472, 484, 496]).next, { kmh: 70, metres: 120, id: 'N2:B:C' });
  const uncertain = new RoadLimits(snapshot());
  uncertain.receive(fix(60, 0, 0, { accuracyM: 25 }));
  uncertain.receive(fix(100, 1_000, 0, { accuracyM: 25 }));
  const nearThreshold = uncertain.receive(fix(135, 2_000, 0, { accuracyM: 25 }));
  assert.deepEqual(nearThreshold.current, { kmh: 50 });
  assert.deepEqual(nearThreshold.next, { reason: 'uncertain' });
});

test('boundary overlap clears the old value and passage requires new evidence', () => {
  const engine = new RoadLimits(snapshot());
  assert.deepEqual(path(engine, [376, 388, 400]).current, { kmh: 50 });
  for (const [i, position] of [410, 418, 429, 441, 453].entries()) {
    assert.equal('kmh' in engine.receive(fix(position, 3_000 + i * 1_000)).current, position === 410);
  }
  const after = engine.receive(fix(465, 8_000));
  assert.deepEqual(after.current, { kmh: 30 });
  assert.deepEqual(after.next, { kmh: 70, metres: 160, id: 'N2:B:C' });
});

test('unsupported onward branch, uncovered data and expired sources are distinct', () => {
  const split = { ...a, successors: ['B', 'T'] };
  const diverted: Edge = { id: 'T', from: 'N1', to: 'N4', kmh: 40, length: 200, successors: [], shape: [metres(420), metres(420, 200)] };
  const unknownBranch = new RoadLimits(snapshot([split, b, c, diverted], ['A']));
  const branch = path(unknownBranch, [150, 165, 180]);
  assert.deepEqual(branch.current, { kmh: 50 });
  assert.deepEqual(branch.next, { reason: 'branch' });
  const directed = new RoadLimits(snapshot([split, b, c, diverted], ['A', 'B', 'C']));
  assert.equal('kmh' in path(directed, [150, 165, 180]).next, true);
  const gap = new RoadLimits(snapshot([a], ['A']));
  assert.deepEqual(path(gap, [150, 165, 180]).next, { reason: 'coverage' });
  const expired = new RoadLimits({ ...snapshot(), validUntil: new Date(epoch + 1_900).toISOString() });
  assert.deepEqual(path(expired, [150, 165, 180]).current, { reason: 'source' });
});

test('an unresolved exit blocks lookahead while the approached road remains qualified', () => {
  const approach = { ...a, successors: ['B', 'exit-med'] };
  const exit: Edge = { id: 'exit-med', from: 'N1', to: 'N4', kmh: null, length: 40,
    successors: [], shape: [metres(420), metres(420, 40)] };
  const reverseExit: Edge = { ...exit, id: 'exit-mot', from: 'N4', to: 'N1', shape: [...exit.shape].reverse(), successors: ['B'] };
  const engine = new RoadLimits(snapshot([approach, b, c, exit, reverseExit], []));
  assert.deepEqual(path(engine, [145, 160, 175]), { current: { kmh: 50 }, next: { reason: 'branch' } });
  assert.deepEqual(path(engine, [220, 260, 300, 340, 380, 402, 418, 436, 453, 470], 3_000), {
    current: { kmh: 30 }, next: { kmh: 70, metres: 150, id: 'N2:B:C' },
  });
  const partial = new RoadLimits(snapshot([approach, b, c], []));
  assert.deepEqual(path(partial, [145, 160, 175]).next, { reason: 'branch' });
});

test('parallel roads stay unknown, stale data clears, and no jump invents a transition', () => {
  const parallel = { ...edge('D', 'P1', 'P2', 0, 420, 20, []), shape: [metres(0, 6), metres(420, 6)] };
  assert.deepEqual(path(new RoadLimits(snapshot([a, b, c, parallel], ['A', 'B', 'C'])), [95, 110, 125]).current, { reason: 'uncertain' });
  const engine = new RoadLimits(snapshot());
  assert.deepEqual(path(engine, [95, 110, 125]).current, { kmh: 50 });
  assert.deepEqual(engine.read(7_001, epoch + 7_001).current, { reason: 'stale' });
  assert.deepEqual(path(engine, [135, 150, 165], 8_000).current, { kmh: 50 });
  assert.deepEqual(engine.receive(fix(500, 11_000)).current, { reason: 'uncertain' });
});

test('package ordering and overlap preserve the physical result; conflicts are rejected', () => {
  const original = snapshot();
  const left = { id: 'left', revision: '1', edges: [a, b] };
  const right = { id: 'right', revision: '1', edges: [b, c] };
  const expected = path(new RoadLimits(original), [220, 230, 240]);
  for (const packs of [[left, right], [right, left]]) {
    assert.deepEqual(path(new RoadLimits({ ...original, packages: packs }), [220, 230, 240]), expected);
  }
  assert.equal(bindings({ ...original, packages: [left, { ...right, edges: [{ ...b, kmh: 40 }, c] }] }), null);
});

test('the area accepts 25 000 directed edges and keeps a separate geometry budget', () => {
  const area = (edges: Edge[]): RoadManifest => ({
    ...snapshot(edges, []), profile: 'NVDB-AREA-1', validFrom: new Date(epoch - 30_000).toISOString(),
  });
  const edges = Array.from({ length: 25_001 }, (_, i): Edge => ({
    ...a, id: 'road-' + i, successors: [],
  }));
  assert.equal(bindings(area(edges.slice(0, 25_000)))?.size, 25_000);
  assert.equal(bindings(area(edges)), null);
  const shape = Array.from({ length: 1_024 }, (_, i) => metres(i));
  const dense = edges.slice(0, 341).map(item => ({ ...item, shape }));
  assert.equal(bindings(area(dense))?.size, 341);
  assert.equal(bindings(area([...dense, { ...edges[341], shape }])), null);
});

test('a second manifest and renamed topology need no matcher or warning changes', () => {
  const name = (item: string) => 'east-' + item;
  const edges = [a, b, c].map(item => ({
    ...item, id: name(item.id), from: name(item.from), to: name(item.to), successors: item.successors.map(name),
  }));
  const engine = new RoadLimits({ ...snapshot(edges), id: 'synthetic-east' });
  const result = path(engine, [145, 160, 175]);
  assert.deepEqual(result.current, { kmh: 50 });
  assert.deepEqual(result.next, { kmh: 30, metres: 250, id: 'east-N1:east-A:east-B' });
});

test('a dated route-neutral area permits preview geometry without leaking stale speed limits', () => {
  const previousWeek = new Date(epoch - 8 * 86_400_000).toISOString();
  const area: RoadManifest = {
    ...snapshot([{ ...a, confirmedTransitions: ['B'] }, b, c], []),
    profile: 'NVDB-AREA-1',
    validFrom: new Date(epoch - 100_000).toISOString(),
    retrievedAt: previousWeek,
  };
  const geometry = {
    ...area,
    checkedAt: previousWeek,
    packages: area.packages.map(pack => ({ ...pack, edges: pack.edges.map(segment => ({ ...segment, kmh: null })) })),
  };
  assert.equal(bindings({ ...area, path: ['A', 'B'] }), null);
  assert.equal(new RoadLimits(geometry).isFresh(epoch - 100_001), false);
  assert.equal(new RoadLimits(geometry).isFresh(epoch + 300_000), false);
  assert.deepEqual(path(new RoadLimits(geometry), [145, 160, 175]).current, { reason: 'unverified' });
  assert.deepEqual(path(new RoadLimits(area), [145, 160, 175]).current, { reason: 'source' });
  const current = { ...area, retrievedAt: snapshot().retrievedAt };
  assert.deepEqual(path(new RoadLimits(current), [145, 160, 175]).next, { kmh: 30, metres: 250, id: 'N1:A:B' });
  const unlocated = { ...current, packages: snapshot([a, b, c], []).packages };
  assert.deepEqual(path(new RoadLimits(unlocated), [145, 160, 175]).next, { reason: 'unverified' });
});

test('an area distinguishes both directions during slow motion across several GPS fixes', () => {
  const opposite = { ...a, id: 'reverse-A', from: a.to, to: a.from, shape: [...a.shape].reverse(), successors: [] };
  const area: RoadManifest = {
    ...snapshot([a, opposite, b], []), profile: 'NVDB-AREA-1', uncertaintyM: 10,
    validFrom: new Date(epoch - 30_000).toISOString(),
  };
  assert.deepEqual(path(new RoadLimits(area), [145, 151, 157, 163, 169]).current, { kmh: 50 });
});

test('a slow straight departure distinguishes crossing roads after a continuous fresh trace', () => {
  const main = { ...a, kmh: 60, successors: [] };
  const crossing: Edge = { id: 'crossing', from: 'T1', to: 'T2', length: 100,
    kmh: null, shape: [metres(130, -50), metres(130, 50)], successors: [] };
  const parallel = { ...crossing, id: 'parallel', length: 420, shape: [metres(0, 4), metres(420, 4)] };
  const area = (edges: Edge[]): RoadManifest => ({
    ...snapshot(edges, []), profile: 'NVDB-AREA-1', uncertaintyM: 10,
    validFrom: new Date(epoch - 30_000).toISOString(),
  });
  const follow = (engine: RoadLimits, positions: [number, number][]) =>
    positions.map(([x, y], index) => engine.receive(fix(x, index * 1_000, y, { accuracyM: 1 })).current);
  const straight = Array.from({ length: 13 }, (_, index): [number, number] => [100 + index * 3, 0]);
  assert.deepEqual(follow(new RoadLimits(area([main, crossing])), straight).at(-1), { kmh: 60 });
  assert.deepEqual(follow(new RoadLimits(area([main, parallel])), straight).at(-1), { reason: 'uncertain' });
  const turn: [number, number][] = [...straight.slice(0, 11), [130, 3], [130, 6]];
  assert.deepEqual(follow(new RoadLimits(area([main, crossing])), turn).at(-1), { reason: 'uncertain' });
});

test('stationary area shows a qualified common limit without an upcoming limit', () => {
  const west = {...a, kmh: 30, confirmedTransitions: ['B']};
  const reverse = {...west, id: 'reverse-A', from: west.to, to: west.from,
    shape: [...west.shape].reverse(), successors: [], confirmedTransitions: []};
  const manifest = (edges: Edge[]): RoadManifest => ({
    ...snapshot(edges, []), profile: 'NVDB-AREA-1', validFrom: new Date(epoch - 30_000).toISOString(),
  });
  const same = new RoadLimits(manifest([west, reverse, b, c]));
  assert.equal('kmh' in path(same, [175, 175]).current, false);
  const stationary = path(same, [175, 175, 175], 2_000);
  assert.deepEqual(stationary.current, {kmh: 30});
  assert.equal('kmh' in stationary.next, false);
  const parallel = {...west, id: 'parallel', from: 'P0', to: 'P1', shape: [metres(0, 6), metres(420, 6)],
    successors: [], confirmedTransitions: []};
  assert.deepEqual(path(new RoadLimits(manifest([west, b, c, parallel])), [175, 175, 175]).current, {kmh: 30});
  assert.equal('kmh' in path(new RoadLimits(manifest([west, b, c, {...parallel, kmh: 50}])), [175, 175, 175]).current, false);
  assert.deepEqual(path(new RoadLimits(manifest([west, b, c])), [420, 420, 420]).current, {kmh: 30});
  assert.equal('kmh' in path(new RoadLimits(manifest([west, {...b, kmh: 50}, c])), [420, 420, 420]).current, false);
  assert.equal('kmh' in path(new RoadLimits(manifest([west, {...reverse, kmh: null}, b, c])), [175, 175, 175]).current, false);
  assert.deepEqual(same.read(300_000, epoch + 300_000).current, {reason: 'source'});
});

test('a changed area withholds a transition into a masked road and keeps a distant warning', () => {
  const west = { ...a, confirmedTransitions: ['B'] };
  const east = { ...b, confirmedTransitions: ['C'] };
  const area: RoadManifest = {
    ...snapshot([west, east, c], []), profile: 'NVDB-AREA-1',
    validFrom: new Date(epoch - 30_000).toISOString(),
  };
  assert.equal('kmh' in path(new RoadLimits(area), [145, 160, 175]).next, true);
  const maskedNext = { ...area, packages: [{ ...area.packages[0], edges: [west, { ...east, kmh: null }, c] }] };
  const approach = path(new RoadLimits(maskedNext), [145, 160, 175]);
  assert.deepEqual(approach.current, { kmh: 50 });
  assert.equal('kmh' in approach.next, false);
  const masked = { ...area, packages: [{ ...area.packages[0], edges: [{ ...west, kmh: null }, east, c] }] };
  assert.deepEqual(path(new RoadLimits(masked), [145, 160, 175]), {
    current: { reason: 'unverified' }, next: { reason: 'unverified' },
  });
  assert.deepEqual(path(new RoadLimits(masked), [465, 480, 495]).next, { kmh: 70, metres: 130, id: 'N2:B:C' });
});

test('a registered area expires at its situation lease and can renew the unchanged revision', () => {
  const area: RoadManifest = {
    ...snapshot([a, b, c], []), profile: 'NVDB-AREA-1',
    validFrom: new Date(epoch - 30_000).toISOString(),
    situationLeaseUntil: new Date(epoch + 7_000).toISOString(),
  };
  const expired = new RoadLimits(area);
  assert.deepEqual(path(expired, [145, 160, 175]).current, { kmh: 50 });
  assert.deepEqual(expired.read(7_000, epoch + 7_000).current, { reason: 'source' });
  const renewed = new RoadLimits(area);
  renewed.renewSituationLease(new Date(epoch + 20_000).toISOString(), epoch + 4_000);
  assert.deepEqual(path(renewed, [145, 160, 175], 9_000).current, { kmh: 50 });
});



test('area limits survive an ordinary junction and change only when the current candidates agree', () => {
  const area: RoadManifest = {
    ...snapshot([a, b, c], []), profile: 'NVDB-AREA-1', registeredFixed: true,
    validFrom: new Date(epoch - 30_000).toISOString(),
  };
  const engine = new RoadLimits(area);
  assert.deepEqual(path(engine, [365, 380, 395]).current, { kmh: 50 });
  assert.deepEqual(engine.receive(fix(420, 3_000)).current, {reason: 'uncertain'});
  assert.deepEqual(path(engine, [440, 455, 470], 4_000).current, { kmh: 30 });
  assert.deepEqual(path(new RoadLimits(area), [2000, 2010, 2020]).current, {reason: 'coverage'});
});

test('registered fixed areas have a bounded midnight fallback without extending the situation lease', () => {
  const area: RoadManifest = {
    ...snapshot([a, b, c], []), profile: 'NVDB-AREA-1', registeredFixed: true,
    checkedAt: new Date(epoch - 25 * 3_600_000).toISOString(),
    retrievedAt: new Date(epoch - 25 * 3_600_000).toISOString(),
    validFrom: new Date(epoch - 25 * 3_600_000).toISOString(),
    situationLeaseUntil: new Date(epoch + 10_000).toISOString(),
  };
  assert.deepEqual(path(new RoadLimits(area), [145, 160, 175]).current, { kmh: 50 });
  assert.deepEqual(path(new RoadLimits({ ...area, registeredFixed: false }), [145, 160, 175]).current, {reason: 'source'});
  assert.equal(new RoadLimits(area).isFresh(epoch + 10_000), false);
});

const fieldArea = (edges: Edge[]): RoadManifest => ({
  ...snapshot(edges, []), profile: 'NVDB-AREA-1', validFrom: new Date(epoch - 30_000).toISOString(),
});

test('a confirmed directed road survives a weaker parallel link and an isolated closer fix', () => {
  const parallel = {...edge('P', 'P0', 'P1', 220, 420, 30, []), shape: [metres(220, 7), metres(420, 7)]};
  const engine = new RoadLimits(fieldArea([a, b, c, parallel]));
  assert.deepEqual(path(engine, [145, 160, 175]).current, {kmh: 50});
  assert.deepEqual(path(engine, [190, 205, 220, 235], 3000).current, {kmh: 50});
  assert.deepEqual(engine.receive(fix(250, 7000, 5)).current, {kmh: 50});
  assert.deepEqual(engine.receive(fix(265, 8000, 6)).current, {reason: 'uncertain'});
  assert.deepEqual(engine.read(13001, epoch + 13001), {current: {reason: 'stale'}, next: {reason: 'stale'}});
});

test('fresh travel follows a directed exit and takes its validated limit after the boundary', () => {
  const approach = {...a, successors: ['B', 'exit'], confirmedTransitions: ['B']};
  const exit = {...b, id: 'exit', to: 'N4', successors: [], kmh: 40,
    shape: [metres(420), metres(420, 200)]};
  const engine = new RoadLimits(fieldArea([approach, b, c, exit]));
  assert.deepEqual(path(engine, [365, 380, 395]).next, {reason: 'branch'});
  assert.deepEqual(engine.receive(fix(420, 3000)), {current: {reason: 'uncertain'}, next: {reason: 'uncertain'}});
  engine.receive(fix(420, 4000, 10));
  engine.receive(fix(420, 5000, 22));
  assert.equal('kmh' in engine.receive(fix(420, 6000, 34)).current, false);
  assert.deepEqual(engine.receive(fix(420, 7000, 46)).current, {kmh: 40});
});

test('three fixes just inside a changed limit cannot bypass the boundary margin', () => {
  const engine = new RoadLimits({...fieldArea([a, b, c]), uncertaintyM: 1});
  const tight = (east: number, time: number) => fix(east, time, 0, {accuracyM: 1});
  for (const [index, east] of [380, 390, 400].entries()) engine.receive(tight(east, index * 1000));
  assert.deepEqual(engine.read(2000, epoch + 2000).current, {kmh: 50});
  for (const time of [3000, 4000, 5000]) {
    const reading = engine.receive(tight(423, time));
    assert.equal('kmh' in reading.current, false);
    assert.equal('kmh' in reading.next, false);
  }
  for (const [index, east] of [430, 445, 460].entries()) engine.receive(tight(east, 6000 + index * 1000));
  assert.deepEqual(engine.read(8000, epoch + 8000).current, {kmh: 30});
});

test('continuity crosses short directed links with the same validated limit', () => {
  const first = edge('first', 'N0', 'N1', 0, 260, 50, ['link']);
  const link = edge('link', 'N1', 'N2', 260, 268, 50, ['last']);
  const last = edge('last', 'N2', 'N3', 268, 520, 50, []);
  const parallel = {...edge('parallel', 'P0', 'P1', 275, 520, 30, []), shape: [metres(275, 6), metres(520, 6)]};
  const engine = new RoadLimits(fieldArea([first, link, last, parallel]));
  assert.deepEqual(path(engine, [200, 220, 245]).current, {kmh: 50});
  assert.deepEqual(engine.receive(fix(287, 3000)).current, {kmh: 50});
});

test('directed travel on a surface road excludes only demonstrably separated tunnel candidates', () => {
  const surface = {...a, kmh: 30, elevations: [30, 30]};
  const tunnel = {...edge('tunnel', 'T0', 'T1', 220, 420, null, []),
    shape: [metres(220, 7), metres(420, 7)], elevations: [-8, -8]};
  const engine = new RoadLimits(fieldArea([surface, b, c, tunnel]));
  assert.deepEqual(path(engine, [145, 160, 175]).current, {kmh: 30});
  for (const [index, east] of [220, 233, 246].entries()) {
    assert.deepEqual(engine.receive(fix(east, 3000 + index * 1000, 5)).current, {kmh: 30});
  }
  engine.receive(fix(246, 9000, 5));
  assert.equal('kmh' in engine.receive(fix(246, 10000, 5)).current, false);
  assert.deepEqual(engine.read(16000, epoch + 16000).current, {reason: 'stale'});
  const cold = new RoadLimits(fieldArea([surface, b, c, tunnel]));
  assert.equal('kmh' in path(cold, [240, 255, 270]).current, false);

  for (const competitor of [{...tunnel, elevations: [24, 24]}, {...tunnel, elevations: undefined}]) {
    const uncertain = new RoadLimits(fieldArea([surface, b, c, competitor]));
    assert.deepEqual(path(uncertain, [145, 160, 175]).current, {kmh: 30});
    uncertain.receive(fix(220, 3000, 5));
    assert.equal('kmh' in uncertain.receive(fix(235, 4000, 5)).current, false);
  }
  assert.equal(bindings(fieldArea([{...surface, elevations: [30]}])), null);
  assert.equal(bindings(fieldArea([{...surface, elevations: [30, 5000]}])), null);
});

test('a feasible portal connection keeps the competing road in the vote', () => {
  const entrance = {...a, kmh: 30, elevations: [30, 30], successors: ['B', 'tunnel']};
  const tunnel = {...b, id: 'tunnel', to: 'T1', kmh: null, elevations: [22, 22], successors: [],
    shape: [metres(420, 7), metres(620, 7)]};
  const surface = {...b, kmh: 30, elevations: [30, 30]};
  const engine = new RoadLimits(fieldArea([entrance, surface, c, tunnel]));
  assert.deepEqual(path(engine, [365, 380, 395]).current, {kmh: 30});
  assert.equal('kmh' in engine.receive(fix(432, 3000, 5)).current, false);
});

test('an exact in-link split warns inside 300 m and withholds unqualified new or cold boundary readings', () => {
  const original = {...a, splitEnd: true as const, confirmedTransitions: ['B']};
  const changed = {...b, splitStart: true as const};
  const engine = new RoadLimits(fieldArea([original, changed, c]));
  assert.deepEqual(path(engine, [150, 165, 180]).next, {id: 'N1:A:B', kmh: 30, metres: 240});
  for (const [index, east] of [230, 280, 330, 380].entries()) engine.receive(fix(east, 3000 + index * 1000));
  assert.deepEqual(engine.receive(fix(410, 7000)), {
    current: {kmh: 50}, next: {id: 'N1:A:B', kmh: 30, metres: 10},
  });
  engine.receive(fix(425, 8000));
  engine.receive(fix(430, 9000));
  assert.equal('kmh' in engine.read(9000, epoch + 9000).current, false);
  assert.deepEqual(path(engine, [440, 455, 470], 10000).current, {kmh: 30});
  assert.equal('kmh' in path(new RoadLimits(fieldArea([original, changed, c])), [431, 431, 431]).current, false);
});

test('a short part can warn from the preceding same-limit link and cannot qualify the new limit early', () => {
  const upstream = edge('upstream', 'a', 'b', 0, 300, 50, ['short']);
  const short = {...edge('short', 'b', 'c', 300, 314, 50, ['new']), splitEnd: true as const,
    confirmedTransitions: ['new']};
  const next = {...edge('new', 'c', 'd', 314, 600, 60, []), splitStart: true as const};
  const engine = new RoadLimits(fieldArea([upstream, short, next]));
  assert.deepEqual(path(engine, [210, 225, 240]).next, {id: 'c:short:new', kmh: 60, metres: 70});
  const before = path(engine, [284, 299, 306, 320], 3000).current;
  assert.notEqual('kmh' in before ? before.kmh : undefined, 60);
  assert.deepEqual(path(engine, [337, 352, 367], 7000).current, {kmh: 60});
});

test('a split on a weaker disconnected road does not veto established travel', () => {
  const parallel = {...edge('parallel', 'p', 'q', 220, 520, 30, []), splitStart: true as const,
    shape: [metres(220, 7), metres(520, 7)]};
  const engine = new RoadLimits(fieldArea([a, b, c, parallel]));
  assert.deepEqual(path(engine, [165, 180, 195]).current, {kmh: 50});
  assert.deepEqual(engine.receive(fix(223, 3000)).current, {kmh: 50});
});

test('a dated passenger leg corroborates a directed road only while recent travel fits', () => {
  const branch = {...a, id: 'branch', from: 'junction', to: 'north', shape: [metres(0, 7), metres(420, 7)], kmh: 30, successors: []};
  const engine = new RoadLimits(fieldArea([a, b, c, branch]));
  assert.deepEqual(path(engine, [95, 110, 125]).current, {reason: 'uncertain'});
  engine.setRoute([[[0, 0], [0, metres(420)[0]]]]);
  assert.deepEqual(path(engine, [140, 155, 170], 3000).current, {kmh: 50});
  assert.equal('kmh' in engine.receive(fix(185, 6000, 13)).current, false);
  engine.receive(fix(200, 7000, 13));
  engine.receive(fix(215, 8000, 13));
  assert.deepEqual(engine.receive(fix(230, 9000, 13)).current, {kmh: 30});
  engine.reset();
  for (const [index, east] of [230, 245, 260].entries()) {
    assert.equal('kmh' in engine.receive(fix(east, 10000 + index * 1000, 7)).current, false);
  }
  engine.setRoute();
  assert.deepEqual(path(engine, [275, 290, 305], 13000).current, {reason: 'uncertain'});
});

test('route corroboration follows shared endpoints, never gaps or an incompatible heading', () => {
  const parallel = {...a, id: 'parallel-leg', from: 'P0', to: 'P1', shape: [metres(0, 7), metres(420, 7)], kmh: 30, successors: []};
  const point = (east: number) => [0, metres(east)[0]] as const;
  const contiguous = [[point(0), point(210)], [point(210), point(420)]];
  const gaps = [[point(0), point(202)], [point(218), point(420)]];
  for (const [legs, expected] of [[contiguous, {kmh: 50}], [gaps, {reason: 'uncertain'}]] as const) {
    const engine = new RoadLimits(fieldArea([a, b, c, parallel]));
    engine.setRoute(legs);
    assert.deepEqual(path(engine, [195, 210, 225]).current, expected);
  }
  const reverse = {...a, id: 'reverse', from: a.to, to: a.from, shape: [...a.shape].reverse(), kmh: 30, successors: []};
  const wrongWay = new RoadLimits(fieldArea([a, b, c, reverse]));
  wrongWay.setRoute(contiguous);
  assert.equal('kmh' in path(wrongWay, [140, 182, 170]).current, false);

  const gps = new RoadLimits(fieldArea([a, b, c]));
  const known = path(gps, [140, 155, 170]);
  gps.setRoute(contiguous);
  assert.deepEqual(gps.read(2000, epoch + 2000), known);
});

const routePoint = (east: number, north = 0) => [north / degree, east / degree] as const;

test('the selected corridor keeps the countdown through closer parallel fixes and qualifies a real diversion', () => {
  const approach = {...a, confirmedTransitions: ['B'], elevations: [0, 0]};
  const parallel = {...a, id: 'parallel', from: 'P0', to: 'P1', shape: [metres(0, 7), metres(420, 7)],
    kmh: 40, successors: [], elevations: [-25, -25]};
  const engine = new RoadLimits(fieldArea([approach, b, c, parallel]));
  engine.setRoute([[routePoint(0), routePoint(420), routePoint(620), routePoint(1100)]]);
  assert.deepEqual(path(engine, [100, 115, 130]).next, {kmh: 30, metres: 290, id: 'N1:A:B'});
  for (const [index, east] of [145, 160, 175, 190].entries()) {
    const reading = engine.receive(fix(east, 3000 + index * 1000, 6));
    assert.deepEqual(reading.current, {kmh: 50});
    assert.deepEqual(reading.next, {kmh: 30, metres: Math.round((420 - east) / 10) * 10, id: 'N1:A:B'});
  }
  for (const [index, east] of [205, 220, 235].entries()) {
    const reading = engine.receive(fix(east, 7000 + index * 1000, 13));
    assert.equal('kmh' in reading.current, false);
    assert.equal('kmh' in reading.next, false);
  }
  assert.deepEqual(engine.receive(fix(250, 10000, 13)), {current: {kmh: 40}, next: {reason: 'coverage'}});
  for (const [index, east] of [265, 280, 295, 310].entries()) engine.receive(fix(east, 11000 + index * 1000));
  assert.deepEqual(engine.receive(fix(325, 15000)), {current: {kmh: 50}, next: {id: 'N1:A:B', kmh: 30, metres: 100}});
});

test('route direction can be established from an older fresh fix when the GPS envelopes are wider', () => {
  const approach = {...a, confirmedTransitions: ['B']};
  const parallel = {...a, id: 'parallel', from: 'P0', to: 'P1', shape: [metres(0, 8), metres(420, 8)],
    kmh: 40, successors: []};
  const engine = new RoadLimits(fieldArea([approach, b, c, parallel]));
  engine.setRoute([[routePoint(0), routePoint(420), routePoint(620), routePoint(1100)]]);
  for (const [index, east] of [132, 141, 150].entries()) {
    assert.equal('kmh' in engine.receive(fix(east, index * 1000, 0, {accuracyM: 12})).current, false);
  }
  assert.deepEqual(engine.receive(fix(159, 3000, 0, {accuracyM: 12})), {
    current: {kmh: 50}, next: {id: 'N1:A:B', kmh: 30, metres: 260},
  });
});

test('a bend selects the same graph branch for the countdown and handoff across short links', () => {
  const approach = {...a, successors: ['link', 'other']};
  const link = {...edge('link', 'N1', 'N2', 420, 434, 50, ['new']), confirmedTransitions: ['new']};
  const turn = {...edge('new', 'N2', 'N3', 0, 24, 30, ['after']),
    shape: [metres(434), metres(434, 24)]};
  const after = {...edge('after', 'N3', 'N4', 24, 170, 30, []),
    shape: [metres(434, 24), metres(434, 170)]};
  const other = edge('other', 'N1', 'other-end', 420, 580, 70, []);
  const manifest = fieldArea([approach, link, turn, after, other]);
  const engine = new RoadLimits(manifest);
  const leg = [routePoint(0), routePoint(434), routePoint(434, 170)];
  engine.setRoute([leg]);
  assert.deepEqual(path(engine, [120, 135, 150]).next, {kmh: 30, metres: 280, id: 'N2:link:new'});
  for (const [index, east] of [187, 225, 265, 305, 345, 375, 390, 405, 420, 424].entries()) {
    assert.deepEqual(engine.receive(fix(east, 3000 + index * 1000)).current, {kmh: 50});
  }
  assert.equal('kmh' in engine.receive(fix(434, 13000, 5)).current, false);
  assert.equal('kmh' in engine.receive(fix(434, 14000, 14)).current, false);
  assert.equal('kmh' in engine.receive(fix(434, 15000, 25)).current, false);
  assert.deepEqual(engine.receive(fix(434, 16000, 37)).current, {kmh: 30});

  const gap = new RoadLimits(manifest);
  gap.setRoute([[routePoint(0), routePoint(420)], [routePoint(434, 4), routePoint(434, 170)]]);
  assert.equal('kmh' in path(gap, [120, 135, 150]).next, false);
  const masked = new RoadLimits(fieldArea([approach, link, {...turn, kmh: null}, after, other]));
  masked.setRoute([leg]);
  assert.equal('kmh' in path(masked, [120, 135, 150]).next, false);

  const unresolved = new RoadLimits(fieldArea([{...approach, successors: ['link', 'missing-exit']},
    link, turn, after]));
  unresolved.setRoute([leg]);
  assert.deepEqual(path(unresolved, [120, 135, 150]), {current: {kmh: 50}, next: {reason: 'branch'}});
});

test('repeated directed reverse fixes qualify a U-turn on the same centerline', () => {
  const west = {...a, confirmedTransitions: ['B']};
  const reverse = {...a, id: 'reverse', from: a.to, to: a.from, kmh: 40, shape: [...a.shape].reverse(), successors: []};
  const engine = new RoadLimits(fieldArea([west, b, c, reverse]));
  engine.setRoute([[routePoint(0), routePoint(420), routePoint(620), routePoint(1100)]]);
  assert.equal('kmh' in path(engine, [120, 135, 150]).next, true);
  for (const [index, east] of [135, 120].entries()) {
    assert.equal('kmh' in engine.receive(fix(east, 3000 + index * 1000)).next, false);
  }
  assert.deepEqual(engine.receive(fix(105, 5000)), {current: {kmh: 40}, next: {reason: 'coverage'}});
});

test('a later route fragment qualifies with new fixes without connecting across its geometry gap', () => {
  const shifted = (east: number) => metres(east, 50);
  const start = {...edge('east', 'e0', 'e1', 250, 480, 40, ['far']), shape: [shifted(250), shifted(480)],
    confirmedTransitions: ['far']};
  const far = {...edge('far', 'e1', 'e2', 480, 850, 30, []), shape: [shifted(480), shifted(850)]};
  const engine = new RoadLimits(fieldArea([a, b, start, far]));
  engine.setRoute([[routePoint(0), routePoint(180)], [routePoint(250, 50), routePoint(850, 50)]]);
  assert.deepEqual(path(engine, [120, 135, 150]).current, {kmh: 50});
  for (const [index, [east, north]] of [[180, 0], [200, 20], [230, 50], [250, 50], [265, 50]].entries()) {
    const reading = engine.receive(fix(east, 3000 + index * 1000, north));
    assert.equal('kmh' in reading.next, false);
  }
  assert.deepEqual(engine.receive(fix(280, 8000, 50)), {
    current: {kmh: 40}, next: {kmh: 30, metres: 200, id: 'e1:east:far'},
  });
});

test('diversion samples before an exact split cannot qualify the first fix past it', () => {
  const oldRoad = {...edge('detour40', 'p', 'q', 150, 230, 40, ['detour30']),
    shape: [metres(150, 20), metres(230, 20)], splitEnd: true as const, confirmedTransitions: ['detour30']};
  const newRoad = {...edge('detour30', 'q', 'r', 230, 500, 30, []),
    shape: [metres(230, 20), metres(500, 20)], splitStart: true as const};
  const engine = new RoadLimits({...fieldArea([a, b, oldRoad, newRoad]), uncertaintyM: 10});
  engine.setRoute([[routePoint(0), routePoint(420), routePoint(620)]]);
  assert.deepEqual(path(engine, [100, 115, 130]).current, {kmh: 50});
  for (const [index, east] of [150, 180, 205, 241, 257, 273].entries()) {
    assert.equal('kmh' in engine.receive(fix(east, 3000 + index * 1000, 20)).current, false);
  }
  assert.deepEqual(engine.receive(fix(289, 9000, 20)).current, {kmh: 30});
});

test('a qualified countdown holds its distance through small backwards GPS jitter', () => {
  const engine = new RoadLimits(fieldArea([{...a, confirmedTransitions: ['B']}, b, c]));
  engine.setRoute([[routePoint(0), routePoint(1100)]]);
  assert.deepEqual(path(engine, [145, 160, 175]).next, {id: 'N1:A:B', kmh: 30, metres: 250});
  assert.deepEqual(engine.receive(fix(180, 3000)).next, {id: 'N1:A:B', kmh: 30, metres: 240});
  assert.deepEqual(engine.receive(fix(174, 4000)).next, {id: 'N1:A:B', kmh: 30, metres: 240});
  assert.equal('kmh' in engine.receive(fix(175, 5000, 25)).next, false);
  assert.deepEqual(engine.receive(fix(178, 6000)).next, {id: 'N1:A:B', kmh: 30, metres: 240});
  for (let ms = 7000; ms <= 12000; ms += 1000) engine.receive(fix(135, ms, 25));
  engine.receive(fix(130, 13000));
  engine.receive(fix(140, 14000));
  assert.deepEqual(engine.receive(fix(150, 15000)).next, {id: 'N1:A:B', kmh: 30, metres: 270});
  assert.deepEqual(engine.read(20001, epoch + 20001).next, {reason: 'stale'});
});

test('two consistent perpendicular fixes withhold the forward warning at a crossing', () => {
  const cross = {...a, id: 'cross', from: 'S', to: 'N', shape: [metres(170, -210), metres(170, 210)], kmh: 40, successors: []};
  const engine = new RoadLimits(fieldArea([{...a, confirmedTransitions: ['B']}, b, c, cross]));
  engine.setRoute([[routePoint(0), routePoint(1100)]]);
  path(engine, [140, 155]);
  assert.equal('kmh' in engine.receive(fix(170, 2000, 0, {accuracyM: 2})).next, true);
  assert.equal('kmh' in engine.receive(fix(170, 3000, 3, {accuracyM: 2})).next, true);
  assert.deepEqual(engine.receive(fix(170, 4000, 7, {accuracyM: 2})), {current: {kmh: 50}, next: {reason: 'uncertain'}});
});

test('nearby folds cannot establish a warning from a jump in forward route offset', () => {
  const east = {...edge('east', 'E0', 'E1', 0, 176, 60, []), shape: [metres(0, 6), metres(176, 6)]};
  const west = {...edge('west', 'W1', 'W0', 0, 176, 50, ['slower']), shape: [metres(176), metres(0)],
    confirmedTransitions: ['slower']};
  const slower = {...edge('slower', 'W0', 'W2', -100, 0, 30, []), shape: [metres(0), metres(-100)]};
  const engine = new RoadLimits(fieldArea([east, west, slower]));
  engine.setRoute([[routePoint(0, 6), routePoint(176, 6), routePoint(176), routePoint(0), routePoint(-100)]]);
  engine.receive(fix(130, 0, 6));
  engine.receive(fix(145, 1000, 6));
  assert.equal('kmh' in engine.receive(fix(161, 2000)).next, false);
});

test('the selected roundabout exit retains its warning through a queue and slow turns', () => {
  const {manifest, selected, inRing, outRing} = roundabout();
  const engine = new RoadLimits(manifest);
  engine.setRoute([selected]);
  path(engine, [350, 375, 398, 413]);
  let ms = 3000;
  let prior = Infinity;
  for (const [east, north] of [[418, 0], [418, 0], [418, 0], ...inRing, ...outRing, [420, 62], [420, 70]] as const) {
    const reading = engine.receive(fix(east, ms += 1000, north, {accuracyM: 3}));
    assert.deepEqual(reading.current, {kmh: 50}, `${east}, ${north}`);
    assert.ok('kmh' in reading.next, `${east}, ${north}`);
    assert.equal(reading.next.id, 'exit:selected:slower');
    assert.equal(reading.next.kmh, 30);
    assert.ok(reading.next.metres <= prior);
    prior = reading.next.metres;
  }
});

test('a true wrong roundabout exit replaces its warning and a disconnected return can reacquire it', () => {
  const {manifest, selected, inRing} = roundabout();
  const engine = new RoadLimits(manifest);
  engine.setRoute([selected]);
  path(engine, [350, 375, 398, 413]);
  let ms = 3000;
  const read = ([east, north]: readonly [number, number]) => engine.receive(fix(east, ms += 1000, north, {accuracyM: 3}));
  for (const xy of inRing) read(xy);
  for (const xy of [[463, 34], [482, 42]] as const) assert.equal('kmh' in read(xy).next, false);
  assert.deepEqual(read([501, 50]), {current: {kmh: 40}, next: {reason: 'coverage'}});
  for (const xy of [[520, 60], [545, 72], [559, 79], [560, 104], [560, 129], [536, 135], [512, 141],
    [488, 146], [465, 151], [443, 156], [423, 160], [420, 172]] as const) {
    assert.equal('kmh' in read(xy).next, false, xy.join(', '));
  }
  assert.deepEqual(read([420, 182]), {current: {kmh: 50}, next: {id: 'exit:selected:slower', kmh: 30, metres: 50}});
  read([420, 192]);
  read([420, 202]);
  assert.deepEqual(read([420, 212]), {current: {kmh: 50}, next: {id: 'exit:selected:slower', kmh: 30, metres: 20}});
});

function roundabout() {
  const inRing = [[420, 0], [432, 4], [442, 14], [446, 26]] as const;
  const outRing = [[442, 38], [432, 48], [420, 52]] as const;
  const road = (id: string, from: string, to: string, kmh: number, successors: string[],
    points: readonly (readonly [number, number])[]): Edge => ({id, from, to, kmh, successors,
      length: points.slice(1).reduce((length, [east, north], i) => length + Math.hypot(east - points[i][0], north - points[i][1]), 0),
      shape: points.map(([east, north]) => metres(east, north)),
    });
  const selected = [[0, 0], ...inRing, ...outRing, [420, 400]] as const;
  const manifest = fieldArea([
    {...a, successors: ['ring-in']},
    road('ring-in', 'N1', 'fork', 50, ['ring-out', 'wrong'], inRing),
    road('ring-out', 'fork', 'leave', 50, ['selected'], [inRing[3], ...outRing]),
    road('wrong', 'fork', 'unmapped-return', 40, [], [inRing[3], [501, 50], [560, 80], [560, 130], [495, 145], [423, 160]]),
    {...road('selected', 'leave', 'exit', 50, ['slower'], [outRing[2], [420, 230]]), confirmedTransitions: ['slower']},
    road('slower', 'exit', 'done', 30, [], [[420, 230], [420, 400]]),
  ]);
  return {manifest, selected: selected.map(([east, north]) => routePoint(east, north)), inRing, outRing};
}
