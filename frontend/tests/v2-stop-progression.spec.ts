import type { Page } from '@playwright/test';
import type { RoadManifest } from '../src/roadLimits';
import { expect, openedPlan, setup, test } from './private-activity-helpers';

declare global {
  interface Window {
    progressionControl: {
      active: () => number;
      watches: () => number;
      fix: (longitude: number, watch?: number, speed?: number | null) => void;
    };
  }
}

setup();

// The day correction now uses a frozen workday reference, independently of the
// inspection selector. Keep the two repeated stops distinct by occurrence ID.
async function correction(page: Page, id: string, board: { activity_id: string; end_position: number }, calls: {position:number; name:string; occurrence_id:string}[]) {
  const keep = {mode: 'keep'};
  const reference = {
    ...board, start_position: Math.min(calls[0].position, board.end_position - 1),
    selected_at: new Date().toISOString(), line_id: 'TRO:Line:1_20', direction: 'inbound', headsign: 'Synthetic',
    provenance: {provider:'Entur', generation:'test', sha256:'a'.repeat(64), observed_at:new Date().toISOString()},
    field_decisions: {direction:keep,destination:keep,stops:keep},
    calls: Array.from({length:board.end_position}, (_, i) => {
      const item = calls.find(call => call.position === i+1);
      return {position:i+1, name:item?.name ?? 'Origin', occurrence_id:item?.occurrence_id ?? 'start-'+i,
        headsign:'Synthetic',quay_id:null,arrival:null,departure:null};
    }),
  };
  await page.route('**/workdays/' + id + '/route-references', route => route.fulfill({json:{workday_id:id,references:[reference]}}));
  await page.getByText('Korriger tur og stopp', {exact:true}).click();
  await page.getByLabel('Passasjertur', {exact:true}).selectOption(board.activity_id);
  return page.locator('.day-stop-choice');
}

test('stop anchors recover and progress beside road matching and speed on one watch', async ({ page, context }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const callbacks: PositionCallback[] = [];
    const active = new Set<number>();
    Object.defineProperty(navigator, 'geolocation', { value: {
      watchPosition(callback: PositionCallback) {
        callbacks.push(callback);
        active.add(callbacks.length);
        return callbacks.length;
      },
      clearWatch(id: number) { active.delete(id); },
    } });
    Object.assign(window, { progressionControl: {
      active: () => active.size,
      watches: () => callbacks.length,
      fix(longitude: number, watch = callbacks.length - 1, speed: number | null = null) {
        callbacks[watch]({
          timestamp: Date.now(), coords: { latitude: 69.012345, longitude, accuracy: 8, speed, heading: null },
        } as GeolocationPosition);
      },
    } });
  });
  const { plan, activities } = await openedPlan(page, context);
  const activityId = activities[0].id;
  const routeBasis = 'b'.repeat(64);
  const revision = 'synthetic-coordinates-1';
  const pins = { revision, mapping_revision: 'synthetic-m1', stop_place_version: '1', quay_version: '1' };
  const calls = [18, 18.008, 18.016, 18, 18.030, 18.038].map((longitude, index) => ({
    position: index + 2, occurrence_id: 'A-o' + (index + 2), name: index === 3 ? 'Synthetic 2' : 'Synthetic ' + (index + 2),
    stop_place_id: 'FIX:SP:' + longitude, quay_id: 'FIX:Q:' + longitude,
    arrival: { utc: '2031-01-02T19:00:00Z', calendar_time: '2031-01-02T20:00:00+01:00' }, departure: null,
    coordinates: { latitude: 69.012345, longitude, ...pins }, coordinate_issue: null,
  }));
  const scope = { workday_id: plan.id, expires_at: plan.expires_at, terminal: false };
  const board = {
    activity_id: activityId, service_date: '2031-01-02', journey_id: 'synthetic-A', pattern_id: 'synthetic-pattern',
    decision_revision: 1, start_position: 2, end_position: 7, compatible: true, status: 'compatible',
    source_version: 'synthetic-snapshot-1', basis: routeBasis,
  };
  const writes: Record<string, any>[] = [];
  const released: string[] = [];
  const lookups: string[] = [];
  let current: Record<string, unknown> | null = null;
  let lastReceipt: Record<string, unknown> | null = null;
  let firstRead = true;
  let answerFirstRead!: () => void;
  const delayedFirstRead = new Promise<void>(resolve => { answerFirstRead = resolve; });
  const cors = { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true' };
  const baseTime = await page.evaluate(() => Date.now());
  const iso = (offset: number) => new Date(baseTime + offset).toISOString();
  const eastScale = 111_195.08 * Math.cos(69.012345 * Math.PI / 180);
  const point = (longitude: number) => [longitude, 69.012345] as const;
  const roadManifest: RoadManifest = {
    id: 'synthetic-shared-road', revision: '1', profile: 'SL-LAB-1', uncertaintyM: 8,
    retrievedAt: iso(-4_000), checkedAt: iso(-4_000), validUntil: iso(120_000), path: ['approach', 'beyond'],
    packages: [{ id: 'synthetic-road-package', revision: '1', edges: [
      { id: 'approach', from: 'west', to: 'change', shape: [point(18), point(18.0115)],
        length: (18.0115 - 18) * eastScale, kmh: 50, successors: ['beyond'], confirmedTransitions: ['beyond'] },
      { id: 'beyond', from: 'change', to: 'east', shape: [point(18.0115), point(18.04)],
        length: (18.04 - 18.0115) * eastScale, kmh: 30, successors: [] },
    ] }],
  };
  await page.route('**/road-areas/pilot', route => route.fulfill({ headers: cors, json: { status: 'qualified', confirmed:2, manifest: {...roadManifest,id:'pilot',profile:'NVDB-AREA-1',path:[],validFrom:roadManifest.retrievedAt} } }));
  page.on('request', request => released.push(request.url() + (request.postData() ?? '')));
  await page.route('**/position-coordinates/**', route => route.fulfill({
    headers: cors, json: { ...scope, activity_id: activityId, route: board, calls, reason: null, source: null },
  }));
  await page.route(/\/position-anchor(?:\/operations\/[^/?]+)?$/, async route => {
    if (route.request().method() === 'POST') {
      const proposed = route.request().postDataJSON();
      writes.push(proposed);
      if (proposed.expected_revision !== (current?.revision ?? 0)) {
        return route.fulfill({ headers: cors, status: 409, json: { detail: 'Holdepunktet er endret.' } });
      }
      const call = calls.find(value => value.occurrence_id === proposed.occurrence_id)!;
      const savedAt = new Date().toISOString();
      current = {
        ...scope, activity_id: activityId, service_date: board.service_date,
        journey_id: board.journey_id, pattern_id: board.pattern_id, occurrence_id: proposed.occurrence_id, route_basis: routeBasis,
        quay_id: call.quay_id, stop_place_id: call.stop_place_id, coordinate_revision: revision,
        ...pins, revision: proposed.expected_revision + 1, origin: proposed.origin, evidence_at: proposed.evidence_at,
        asserted_at: proposed.origin === 'manual' ? proposed.evidence_at : null, saved_at: savedAt, carried_from: null,
      };
      lastReceipt = {
        workday_id: plan.id, operation_id: proposed.operation_id, accepted_revision: proposed.expected_revision + 1,
        accepted_at: savedAt,
      };
      if (writes.length === 1) return route.abort('failed');
      return route.fulfill({ headers: cors, json: lastReceipt });
    }
    if (route.request().url().includes('/operations/')) {
      const operationId = route.request().url().split('/').at(-1)!;
      lookups.push(operationId);
      if (lastReceipt?.operation_id !== operationId) {
        return route.fulfill({ headers: cors, status: 404, json: { detail: 'Lagringsforsøket finnes ikke.' } });
      }
      return route.fulfill({ headers: cors, json: lastReceipt });
    }
    if (firstRead) {
      firstRead = false;
      await delayedFirstRead;
      return route.fulfill({ headers: cors, status: 503, json: { detail: 'Tjenesten er utilgjengelig.' } });
    }
    return route.fulfill({ headers: cors, json: { ...scope, revision: current?.revision ?? 0, anchor: current } });
  });
  const panel = await correction(page, plan.id, board, calls);
  const options = panel.getByLabel('Holdeplass', {exact:true});
  const manual = panel.getByRole('button', { name: 'Bruk valgt stopp' });
  const controls = () => page.evaluate(() => [window.progressionControl.active(),window.progressionControl.watches()]);
  await expect(options.locator('option')).toHaveCount(7);
  expect(await controls()).toEqual([0,0]);
  await options.selectOption('A-o2');
  await expect(panel).toContainText('Henter lagret holdepunkt');
  await expect(manual).toBeDisabled();
  answerFirstRead();
  await expect(panel).toContainText('Lagret holdepunkt er utilgjengelig.');
  await expect(manual).toBeDisabled();
  expect(writes).toHaveLength(0);
  const trip = page.getByLabel('Passasjertur', {exact:true});
  await trip.selectOption('');
  await trip.selectOption(activityId);
  await options.selectOption('A-o2');
  await manual.click();
  await expect(panel).toContainText('Lagringen er uavklart');
  await expect(trip).toBeDisabled();
  await expect.poll(controls).toEqual([0,0]);
  await manual.click();
  await expect(panel).toContainText('Holdepunktet er lagret.');
  expect(writes).toHaveLength(1);
  expect(lookups).toEqual([writes[0].operation_id]);
  await page.route('**/workdays/*/driving-trip', route => route.fulfill({headers:cors,json:{workday_id:plan.id,trip:{activity_id:activityId,active:true,selection_revision:1}}}));
  await page.getByLabel('Fysisk buss', {exact:true}).and(page.getByRole('textbox')).fill('1270');
  await page.getByRole('button',{name:'Lagre fysisk buss',exact:true}).click();
  await page.getByRole('button',{name:'Start skift',exact:true}).click();
  await page.getByRole('button',{name:'Bekreft skiftstart',exact:true}).click();
  const drive = page.getByRole('main',{name:'Kjørevisning'});
  await expect(drive).toHaveAttribute('data-activity-id',activityId);
  await expect.poll(controls).toEqual([1,1]);
  await expect(drive.locator('.focus-stop')).toContainText('Synthetic 2');
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1_000)));
  async function emitFix(longitude: number, nativeSpeed: number, elapsed = 2_050, watch?: number) {
    await page.clock.fastForward(elapsed);
    await page.evaluate(({ longitude, nativeSpeed, watch }) => window.progressionControl.fix(longitude, watch, nativeSpeed),
      { longitude, nativeSpeed, watch });
  }
  // Keep the original stop approach points and cadence, with intermediate fixes
  // to meet the shorter speed and road evidence windows.
  const [firstPoint, secondPoint, ...approach] = [18, 18.0015, 18.0030, 18.0051, 18.0072, 18.008];
  await emitFix(firstPoint, 15, 4_100);
  await emitFix((firstPoint + secondPoint) / 2, 15);
  await emitFix(secondPoint, 15);
  let previous = secondPoint;
  for (const longitude of approach) {
    await emitFix((previous + longitude) / 2, 15);
    await emitFix(longitude, 15);
    previous = longitude;
  }
  await expect(drive.locator('.focus-stop')).toContainText('Synthetic 3');
  await expect.poll(() => writes.some(w => w.occurrence_id === 'A-o3' && w.origin === 'gps')).toBe(true);
  await expect(drive.getByLabel('Egen GPS-fart')).toContainText('54 km/t');
  await expect(drive.getByLabel('50 km/t',{exact:true})).toBeVisible();
  await expect(drive.locator('.driving-limit-warning')).toContainText('30 km/t');
  await expect(drive.locator('.driving-limit-warning')).toContainText('140 m');
  expect(await controls()).toEqual([1,1]);
  for(let step=1;step<=13;step++) await emitFix(18.008+0.008*step/13,12.5);
  await expect(drive.locator('.focus-stop')).toContainText('Synthetic 4');
  await expect.poll(() => writes.some(w => w.occurrence_id === 'A-o4' && w.origin === 'gps')).toBe(true);
  await expect(drive.getByLabel('Egen GPS-fart')).toContainText('45 km/t');
  await page.clock.fastForward(12_000);
  await expect(drive.getByLabel('Egen GPS-fart')).toHaveCount(0);
  await expect(drive.locator('.focus-stop')).toContainText('Sist registrert');
  await drive.getByRole('button',{name:'Til Dagen din'}).click();
  await expect.poll(controls).toEqual([0,1]);
  await page.getByRole('button',{name:'Gjenoppta kjøring'}).click();
  await expect.poll(controls).toEqual([1,2]);
  await emitFix(18.0304,10,2050,0);
  await expect(drive.getByLabel('Egen GPS-fart')).toHaveCount(0);
  await expect(drive.locator('.focus-stop')).toContainText('Synthetic 4');
  await drive.getByRole('button',{name:'Til Dagen din'}).click();
  await expect.poll(controls).toEqual([0,2]);
  const rawCoordinates = ['69.012345', '18.0152'];
  expect(released.some(value => rawCoordinates.some(coordinate => value.includes(coordinate)) || /"(?:latitude|longitude)"/.test(value))).toBe(false);
  const browserStorage = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }));
  for (const coordinate of rawCoordinates) expect(browserStorage).not.toContain(coordinate);
});

test('the official v2 mapping saves an explicit manual stop without starting geolocation', async ({ page, context }) => {
  await page.addInitScript(() => {
    let watches = 0;
    Object.defineProperty(navigator, 'geolocation', { value: {
      watchPosition: () => ++watches,
      clearWatch: () => undefined,
    } });
    Object.assign(window, { stopWatches: () => watches });
  });
  const { plan, activities } = await openedPlan(page, context, true);
  const activityId = activities[0].id;
  const scope = { workday_id: plan.id, expires_at: plan.expires_at, terminal: false };
  const board = {
    activity_id: activityId, service_date: '2031-01-02', journey_id: 'synthetic-pilot', pattern_id: 'synthetic-pattern',
    decision_revision: 1, start_position: 80, end_position: 80, compatible: true, status: 'compatible',
    source_version: '03662d51c1438514d1695e632c598a7ea589d5384a19804658212fc4af0af8b9', basis: 'b'.repeat(64),
  };
  const call = {
    position: 80, occurrence_id: 'pilot-o80', name: 'Steinnes snuplass',
    stop_place_id: 'NSR:StopPlace:54202', quay_id: 'NSR:Quay:92496',
    arrival: null, departure: null, coordinates: null, coordinate_issue: 'validity-unknown',
  };
  const source = {
    contract: 'nsr-quay-coordinate-v1', revision: 'nsr-line20-2026-11-20-v2', provider: 'Entur NSR',
    source_url: 'https://developer.entur.no/open-data/stops', license_url: 'https://data.norge.no/nlod/en/2.0',
  };
  const cors = { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Credentials': 'true' };
  await page.route('**/position-coordinates/**', route => route.fulfill({
    headers: cors, json: { ...scope, activity_id: activityId, route: board, calls: [call], reason: null, source },
  }));
  const writes: Record<string, any>[] = [];
  let anchor: Record<string, unknown> | null = null;
  await page.route('**/position-anchor', async route => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ headers: cors, json: { ...scope, revision: anchor ? 1 : 0, anchor } });
    }
    const command = route.request().postDataJSON();
    writes.push(command);
    const acceptedAt = new Date().toISOString();
    anchor = {
      ...scope, activity_id: activityId, service_date: board.service_date, journey_id: board.journey_id,
      pattern_id: board.pattern_id, occurrence_id: call.occurrence_id, route_basis: board.basis, revision: 1,
      quay_id: call.quay_id, stop_place_id: call.stop_place_id, coordinate_revision: null, mapping_revision: null,
      quay_version: null, stop_place_version: null, origin: 'manual', evidence_at: command.evidence_at,
      asserted_at: command.evidence_at, saved_at: acceptedAt, carried_from: null,
    };
    return route.fulfill({ headers: cors, json: {
      workday_id: plan.id, operation_id: command.operation_id, accepted_revision: 1, accepted_at: acceptedAt,
    } });
  });
  const panel = await correction(page, plan.id, board, [call]);
  const manual = panel.getByRole('button', { name: 'Bruk valgt stopp' });
  await expect(manual).toBeDisabled();
  expect(writes).toHaveLength(0);
  await panel.getByLabel('Holdeplass', {exact:true}).selectOption(call.occurrence_id);
  await expect(panel).toContainText('Steinnes snuplass');
  expect(writes).toHaveLength(0);
  await manual.click();
  await expect(panel).toContainText('Holdepunktet er lagret.');
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    activity_id: activityId, occurrence_id: call.occurrence_id, coordinate_revision: null, origin: 'manual',
  });
  expect(writes[0].driving).toBe(true);
  expect(await page.evaluate(() => (window as any).stopWatches())).toBe(0);
});
