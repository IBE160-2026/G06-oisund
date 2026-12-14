import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { X43 } from './field-route-fixture';
import { X43_INBOUND_PATHS } from './field-x43-paths';
import { distanceMetres } from '../src/positionSource';

const project = process.env.COMPOSE_PROJECT_NAME ?? '';
const origin = process.env.V2_FIELD_UI ?? 'http://127.0.0.1:21651';
const privateApi = process.env.V2_FIELD_API ?? 'http://127.0.0.1:21653';
const sensor = project === 'ibe160-sensor-fart-demo' && origin === 'http://127.0.0.1:19741'
  && privateApi === 'http://127.0.0.1:19743';
test.skip(!sensor && !['ibe160-field-fixes', 'ibe160-feltretting-02', 'ibe160-felt-1203', 'ibe160-field-1207', 'ibe160-ready-field-1211'].includes(project), 'Requires the disposable field-fixes stack');
test.use({baseURL: origin});

for (const mode of ['passenger', 'test trip'] as const) {
  test(`${mode} keeps the selected road and counts down on its branch`, async ({page}) => {
    test.setTimeout(75_000);
    const account = 'synthetic-field-' + randomBytes(8).toString('hex');
    const password = randomBytes(24).toString('hex');
    const setup = `
import httpx, json
from app.auth import provision, require_synthetic_accounts
from app.private_storage import database
from test_private_access import URL, login
from test_private_workdays import prepare, confirm
with database() as conn:
    require_synthetic_accounts(conn)
name, password = ${JSON.stringify(account)}, ${JSON.stringify(password)}
owner = provision(name, password)
if ${mode === 'passenger' ? 'True' : 'False'}:
    with httpx.Client(base_url=URL) as client:
        assert login(client, ([name], [owner], password)).status_code == 200
        draft, _, decisions = prepare(client)
        result = confirm(client, draft, decisions)
        assert result.status_code == 200
        saved = result.json()
        print(json.dumps([saved['id'], saved['draft']['activities'][0]['id']]))
`;
    const setupResult = execFileSync('docker', ['exec', '-i', '-e', 'PYTHONPATH=/app:/app/tests',
      project + '-private-api-1', 'python', '-'], {input: setup, encoding: 'utf8'});
    const [workday, activity] = mode === 'passenger' ? JSON.parse(setupResult) as string[] : [null, null];
    const progressEndpoint = workday ? '/workdays/' + workday + '/position-anchor' : '/test-trip/progress';
    let arrivalWrites = 0;
    page.on('request', request => {
      if (request.method() === 'POST' && request.url() === privateApi + progressEndpoint) {
        arrivalWrites++;
      }
    });
    await page.addInitScript(() => {
      let watch: PositionCallback | undefined;
      Object.defineProperty(navigator.geolocation, 'watchPosition', {value: (next: PositionCallback) => {watch = next; return 1;}});
      Object.defineProperty(navigator.geolocation, 'clearWatch', {value: () => {watch = undefined;}});
      Object.assign(window, {warningWatch: () => !!watch, warningFix: (latitude: number, longitude: number, speed: number) => watch?.({
        timestamp: Date.now(), coords: {latitude, longitude, accuracy: 3, speed, heading: null, altitude: null,
          altitudeAccuracy: null, toJSON: () => ({})}, toJSON: () => ({}),
      })});
    });
    const degree = 111_195.08, latitude = 69.65;
    const roadPoint = (east: number, north = 0) =>
      [18.95 + east / (degree * Math.cos(latitude * Math.PI / 180)), latitude + north / degree] as const;
    const callPositions = [[0, 0], [795, 0]] as const;
    const passengerPath = callPositions.map(point => [...roadPoint(point[0], point[1])].reverse());
    const calls = callPositions.map((point, index) => {
      const [longitude, latitude] = roadPoint(point[0], point[1]);
      return {
        name: index ? 'Neste feltstopp' : 'Første feltstopp', position: index + 1, occurrence_id: 'warning-' + index,
        quay_id: 'NSR:Quay:' + (90 + index), stop_place_id: 'NSR:StopPlace:' + (90 + index),
        coordinates: {longitude, latitude, revision: 'r1', mapping_revision: 'm1', quay_version: '1', stop_place_version: '1'},
        path_from_previous: index ? passengerPath : undefined, arrival: null, departure: null, coordinate_issue: null,
      };
    });
    const stamp = new Date(Date.now() - 60_000).toISOString();
    const expires = new Date(Date.now() + 15 * 60_000).toISOString();
    const roadRevision = 'synthetic-warning';
    const graph = [
      {id:'approach', from:'a', to:'b', length:400, shape:[roadPoint(0), roadPoint(400)],
        kmh:50, successors:['main', 'branch'], confirmedTransitions:['main', 'branch']},
      {id:'main', from:'b', to:'c', length:200, shape:[roadPoint(400), roadPoint(600)], kmh:30, successors:['route-end', 'detour']},
      {id:'route-end', from:'c', to:'g', length:200, shape:[roadPoint(600), roadPoint(800)], kmh:30, successors:[]},
      {id:'detour', from:'c', to:'h', length:200, shape:[roadPoint(600), roadPoint(600, 200)], kmh:40, successors:[]},
      {id:'branch', from:'b', to:'d', length:400, shape:[roadPoint(400), roadPoint(400, 400)], kmh:60, successors:[]},
      {id:'parallel', from:'e', to:'f', length:300, shape:[roadPoint(160, 8), roadPoint(460, 8)], kmh:80, successors:[]},
    ];
    await page.route(privateApi + '/road-areas/pilot', route => route.fulfill({json:{
      status:'qualified', confirmed:graph.length, manifest:{id:'pilot', profile:'NVDB-AREA-1', revision:roadRevision,
        retrievedAt:stamp, checkedAt:stamp, validFrom:stamp, validUntil:expires, uncertaintyM:10, path:[],
        packages:[{id:'pilot', revision:roadRevision, edges:graph}]},
    }}));
    await page.route(privateApi + '/road-areas/pilot/revision', route => route.fulfill({json:{revision:roadRevision}}));
    if (workday) {
      await page.route(privateApi + '/workdays/' + workday + '/driving-trip', route => route.fulfill({json:{
        workday_id:workday, trip:{activity_id:activity, active:true, selection_revision:1},
      }}));
      await page.route(privateApi + '/workdays/' + workday + '/position-coordinates/' + activity, route => route.fulfill({json:{
        workday_id:workday, activity_id:activity, expires_at:expires, calls, reason:null, terminal:false, source:null,
        route:{activity_id:activity, status:'compatible', compatible:true, basis:'1'.repeat(64), start_position:1,
          end_position:2, service_date:'2031-01-02', journey_id:'fixture-journey', pattern_id:'fixture-pattern',
          source_version:'1', decision_revision:1},
      }}));
    } else {
      const trip = {id:'warning-field-trip', line_code:'413', direction:'inbound', headsign:'Tromsø',
        position:1, position_confirmed:false, progress_at:stamp, expires_at:expires, calls};
      await page.route(privateApi + '/test-trip', route => route.fulfill({json:{trip}}));
    }
    await page.goto(origin + '/private');
    await page.getByLabel('Brukernavn').fill(account);
    await page.getByLabel('Passord', {exact:true}).fill(password);
    await page.getByRole('button', {name:'Logg inn', exact:true}).click();
    const driving = page.getByRole('main', {name:workday ? 'Kjørevisning' : 'Kjørevisning for testtur', exact:true});
    if (workday) {
      await page.getByRole('combobox', { name: 'Side i arbeidsrommet' }).selectOption('plan');
      await page.getByRole('button', {name:'Åpne plan 2031-01-02 · versjon 1'}).click();
      await page.getByRole('button', {name:'Start skift', exact:true}).click();
      const dialog = page.getByRole('dialog', {name:'Bekreft skiftstart'});
      await dialog.getByRole('button', {name:'Buss ikke tildelt ennå'}).click();
      await page.getByRole('button', {name:'Registrer internnummer'}).click();
      await page.getByRole('textbox', {name:'Fysisk buss'}).fill('4210');
      await page.getByRole('button', {name:'Lagre fysisk buss'}).click();
      await page.getByRole('button', {name:'Gjenoppta kjøring'}).click();
      await expect(driving).toHaveAttribute('data-activity-id', activity!);
      await expect(driving.getByRole('list', {name:'Holdeplassprogresjon'})).toContainText('Første feltstopp');
    }
    await expect(driving).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).warningWatch())).toBe(true);
    const sign = driving.getByRole('region', {name:'Fartsgrense'});
    const sequence = driving.getByRole('list', {name:'Holdeplassprogresjon'});
    async function fix(east: number, north = 0, speed = 20) {
      await page.waitForTimeout(1050);
      const [longitude, latitude] = roadPoint(east, north);
      await page.evaluate(([longitude, latitude, speed]) => (window as any).warningFix(latitude, longitude, speed),
        [longitude, latitude, speed]);
    }
    for (const east of [38, 61, 84]) await fix(east);
    await expect(sign.getByLabel('50 km/t', {exact:true})).toBeVisible();
    await expect(sign.locator('.driving-limit-warning')).toHaveCount(0);
    await fix(112);
    await expect(sign.getByText('30 km/t om 290 m', {exact:true})).toBeVisible();
    if (sensor) console.log('Observert 50 km/t og forvarsel om 30 km/t om 290 m.');
    await fix(130);
    const warning = sign.getByText('30 km/t om 270 m', {exact:true});
    await page.evaluate(async () => {
      if (document.fullscreenElement) await document.exitFullscreen();
    });
    for (const [width, height] of [[390, 844], [740, 360], [800, 1085], [1085, 800]]) {
      await page.setViewportSize({width, height});
      await expect(warning).toBeVisible();
      if (width === 740) {
        const summary = page.locator('.driving-position-diagnostics > summary');
        await expect(summary).toBeVisible();
        expect(await summary.evaluate(element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const bounds = range.getBoundingClientRect();
          return range.getClientRects().length === 1 && bounds.left >= 0 && bounds.right <= innerWidth;
        })).toBe(true);
      }
      expect(await warning.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const parent = element.parentElement!.getBoundingClientRect();
        return parseFloat(getComputedStyle(element).fontSize) >= 15
          && bounds.width + 1 >= element.scrollWidth && bounds.left >= Math.max(0, parent.left - 1)
          && bounds.right <= Math.min(window.innerWidth, parent.right + 1)
          && bounds.bottom <= window.innerHeight;
      })).toBe(true);
    }
    await fix(153);
    await fix(176, 5);
    await expect(sign.getByLabel('50 km/t', {exact:true})).toBeVisible();
    await expect(sign.getByText('30 km/t om 220 m', {exact:true})).toBeVisible();
    for (const east of [199, 222, 245, 268, 291, 314, 337, 360, 383, 400]) await fix(east);
    await expect(sequence).toHaveAttribute('data-phase', /^(moving|located-between)$/);
    for (let sample = 0; sample < 3; sample++) {
      await fix(400, 0, 0);
      await expect(sequence).toHaveAttribute('data-phase', /^(moving|located-between)$/);
    }
    for (const east of [423, 446, 475]) await fix(east);
    await expect(sequence).toHaveAttribute('data-phase', /^(moving|located-between)$/);
    await expect(sign.getByLabel('30 km/t', {exact:true})).toBeVisible();
    await expect(sign.locator('.driving-limit-warning')).toHaveCount(0);
    for (const east of [498, 521, 544, 567, 590]) await fix(east);
    await fix(600, 18);
    await expect(sign.getByLabel('40 km/t', {exact:true})).toHaveCount(0);
    for (const north of [33, 48, 63, 78]) await fix(600, north);
    await expect(sign.getByLabel('40 km/t', {exact:true})).toBeVisible();
    await expect(sequence).toHaveAttribute('data-phase', /^(unknown|remembered)$/);
    for (const north of [63, 48, 33, 18, 0]) await fix(600, north);
    for (const east of [615, 630, 645, 660, 675, 690, 705]) await fix(east);
    await expect(sign.getByLabel('30 km/t', {exact:true})).toBeVisible();
    await expect(sequence).toHaveAttribute('data-phase', /^(moving|located-between)$/);
    expect(arrivalWrites).toBe(0);
    if (sensor) console.log('Observert 30 km/t på hovedveien, 40 på sideveien og 30 tilbake. Ingen ankomst lagret.');
  });
}

test('unassigned bus gates driving and the same browser session can resume', async ({page, browser}) => {
  const account = 'synthetic-field-' + randomBytes(8).toString('hex');
  const password = randomBytes(24).toString('hex');
  const setup = `
import httpx
from app.auth import provision, require_synthetic_accounts
from app.private_storage import database
from test_private_access import URL, login
from test_private_workdays import prepare, confirm

with database() as conn:
    require_synthetic_accounts(conn)
name, password = ${JSON.stringify(account)}, ${JSON.stringify(password)}
owner = provision(name, password)
with httpx.Client(base_url=URL) as client:
    assert login(client, ([name], [owner], password)).status_code == 200
    draft, _, decisions = prepare(client)
    reply = confirm(client, draft, decisions)
    assert reply.status_code == 200
    print(reply.json()['id'])
`;
  const workdayId = execFileSync('docker', ['exec', '-i', '-e', 'PYTHONPATH=/app:/app/tests',
    project + '-private-api-1', 'python', '-'], {input: setup, encoding: 'utf8'}).trim();
  await page.addInitScript(() => {
    const events: string[] = [];
    Object.assign(window, {wakeLockEvents: events});
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => {
      events.push('request');
      const sentinel = new EventTarget();
      return Object.assign(sentinel, {released: false, release: async () => { events.push('release'); }});
    } } });
  });
  async function signIn(target: typeof page) {
    await target.goto(origin + '/private');
    await target.getByLabel('Brukernavn').fill(account);
    await target.getByLabel('Passord', {exact: true}).fill(password);
    await target.getByRole('button', {name: 'Logg inn', exact: true}).click();
    await expect(target.getByText('Du er logget inn.')).toBeVisible();
  }
  await signIn(page);
  await page.getByRole('combobox', { name: 'Side i arbeidsrommet' }).selectOption('plan');
  await page.getByRole('button', {name: 'Åpne plan 2031-01-02 · versjon 1'}).click();
  await page.getByRole('button', {name: 'Start skift', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Bekreft skiftstart'});
  await expect(dialog.getByRole('textbox', {name: 'Fysisk buss'})).toBeVisible();
  await dialog.getByRole('button', {name: 'Buss ikke tildelt ennå'}).click();
  await expect(page.getByText('Buss ikke registrert.')).toBeVisible();
  await expect(page.getByRole('button', {name: 'Gjenoppta kjøring'})).toBeDisabled();
  await page.getByRole('button', {name: 'Registrer internnummer'}).click();
  await page.getByRole('textbox', {name: 'Fysisk buss'}).fill('4210');
  await page.getByRole('button', {name: 'Lagre fysisk buss'}).click();
  await expect(page.getByText('Buss ikke registrert.')).toHaveCount(0);
  await page.getByRole('button', {name: 'Gjenoppta kjøring'}).click();
  const driving = page.getByRole('main', {name: 'Kjørevisning'});
  await expect(driving).toHaveAttribute('data-workday-id', workdayId);
  const wakeEvents = () => page.evaluate(() => (window as Window & {wakeLockEvents?: string[]}).wakeLockEvents);
  await expect.poll(wakeEvents).toContain('request');
  let sessionUnavailable = true;
  let failedChecks = 0;
  const sessionRoute = privateApi + '/auth/session';
  await page.route(sessionRoute, route => {
    if (!sessionUnavailable) return route.continue();
    failedChecks++;
    return route.fulfill({status: 503, json: {detail: 'Service temporarily unavailable'}});
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => failedChecks).toBeGreaterThan(0);
  await expect(driving).toHaveAttribute('data-workday-id', workdayId);
  await expect(driving.getByRole('status').filter({hasText:'Ingen forbindelse'})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Mine utkast'})).toHaveCount(0);
  await expect.poll(() => failedChecks).toBeGreaterThan(1);
  sessionUnavailable = false;
  await expect(driving.getByRole('status').filter({hasText:'Ingen forbindelse'})).toHaveCount(0);
  await page.unroute(sessionRoute);
  const changeVisibility = (visibility: 'hidden' | 'visible') => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, visibility);
  await changeVisibility('hidden');
  await expect(driving).toHaveCount(0);
  await expect.poll(wakeEvents).toContain('release');
  await changeVisibility('visible');
  await expect(driving).toHaveAttribute('data-workday-id', workdayId);
  await expect.poll(async () => (await wakeEvents())?.filter(event => event === 'request').length).toBeGreaterThan(1);
  let releasePointer!: () => void;
  const waitForPointer = new Promise<void>(resolve => { releasePointer = resolve; });
  const pointerRoute = privateApi + '/driving-resume';
  await page.route(pointerRoute, async route => { await waitForPointer; await route.continue(); });
  await page.reload();
  await expect(page.getByText('Kontrollerer om kjøring skal gjenopptas …')).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Mine utkast'})).toHaveCount(0);
  releasePointer();
  await expect(driving).toHaveAttribute('data-workday-id', workdayId);
  await page.unroute(pointerRoute);
  await expect.poll(wakeEvents).toContain('request');
  const otherContext = await browser.newContext();
  try {
    const other = await otherContext.newPage();
    await signIn(other);
    await expect(other.getByRole('main', {name: 'Kjørevisning'})).toHaveCount(0);
  } finally { await otherContext.close(); }
  await page.goBack();
  await expect(driving).toHaveCount(0);
  await expect.poll(wakeEvents).toContain('release');
  await expect.poll(async () => (await page.request.get(privateApi + '/driving-resume')).json())
    .toMatchObject({workday_id: null});
  await page.reload();
  await expect(page.getByText('Du er logget inn.')).toBeVisible();
  await expect(driving).toHaveCount(0);
});

test('an untimed trip restores in landscape and finds a later stop without a stop picker', async ({ page }) => {
  const account = 'synthetic-field-' + randomBytes(8).toString('hex');
  const password = randomBytes(24).toString('hex');
  execFileSync('docker', ['exec', '-i', project + '-private-api-1', 'python', '-'], {
    input: 'from app.auth import provision\nprovision(' + JSON.stringify(account) + ', ' + JSON.stringify(password) + ')',
  });
  await page.setViewportSize({width: 740, height: 360});
  await page.addInitScript(() => {
    let callback: PositionCallback | undefined;
    const wakeEvents: string[] = [];
    Object.defineProperty(navigator, 'wakeLock', {value: {request: async () => {
      wakeEvents.push('request');
      return Object.assign(new EventTarget(), {released: false, release: async () => { wakeEvents.push('release'); }});
    }}});
    Object.defineProperty(navigator.geolocation, 'watchPosition', { value: (next: PositionCallback) => {
      callback = next;
      return 1;
    }});
    Object.defineProperty(navigator.geolocation, 'clearWatch', { value: () => { callback = undefined; } });
    Object.assign(window, {
      fieldWakeEvents: wakeEvents,
      hasFieldWatch: () => Boolean(callback),
      emitFieldFix: (latitude: number, speed = 0) => callback?.({
        timestamp: Date.now(),
        coords: {latitude, longitude: 18.95, accuracy: 3, speed, heading: null,
          altitude: null, altitudeAccuracy: null, toJSON: () => ({})},
        toJSON: () => ({}),
      }),
    });
  });
  const names = ['Bo-i-Nord', 'UiT/Planetariet', 'Neste holdeplass med langt navn', 'Deretter enda et langt holdeplassnavn'];
  const calls = names.map((name, index) => ({
    name, position: index + 1, occurrence_id: 'x43-' + index, quay_id: 'NSR:Quay:' + (100 + index),
    stop_place_id: 'NSR:StopPlace:' + (100 + index),
    coordinates: {latitude: 69.68 + index * 0.0025, longitude: 18.95, revision: 'r1',
      mapping_revision: 'm1', stop_place_version: '1', quay_version: '1'},
    coordinate_issue: null, arrival: null, departure: null,
  }));
  const trip = {id: 'fictive-x43', line_code: 'X43', direction: 'inbound', headsign: 'Sentrum',
    position: 1, position_confirmed: false, progress_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 3_600_000).toISOString(), calls};
  let permitTrip!: () => void;
  let heldTrip: Promise<void> | undefined = new Promise(resolve => { permitTrip = resolve; });
  let tripUnavailable = false;
  let failedTripReads = 0;
  await page.route(privateApi + '/test-trip', async route => {
    const held = heldTrip;
    heldTrip = undefined;
    await held;
    if (tripUnavailable) {
      failedTripReads++;
      return route.fulfill({status: 503, json: {detail: 'Test trip temporarily unavailable'}});
    }
    return route.fulfill({json: {trip}});
  });
  await page.route(privateApi + '/test-trip/progress', route => {
    trip.position = route.request().postDataJSON().position;
    trip.position_confirmed = true;
    trip.progress_at = new Date().toISOString();
    return route.fulfill({json: {id: trip.id, position: trip.position, progress_at: trip.progress_at}});
  });
  await page.route(privateApi + '/test-trip/*/notices', route => route.fulfill({json: {
    workday_id: trip.id, activity_id: trip.id, server_now: new Date().toISOString(), feed: 'complete',
    notices: [{id: 'field-notice', title: 'Midlertidig stengning ved neste holdeplass', scope: 'line',
      positions: [], cancelled: [], urgent: true, valid_until: trip.expires_at}],
  }}));
  let hasLimit = true;
  await page.route(privateApi + '/road-areas/pilot', route => route.fulfill({json: {
    status: 'qualified', confirmed: Number(hasLimit),
    manifest: {id: 'pilot', profile: 'NVDB-AREA-1', revision: 'field-road', uncertaintyM: 10,
      path: [], retrievedAt: trip.progress_at, checkedAt: trip.progress_at,
      validFrom: new Date(Date.now() - 60_000).toISOString(), validUntil: trip.expires_at,
      packages: [{id: 'pilot', revision: 'field-road', edges: [
        {id: 'road-edge', from: 'north', to: 'south', shape: [[18.95, 69.687], [18.95, 69.678]],
          length: 1000, kmh: hasLimit ? 50 : null, successors: []},
      ]}],
    },
  }}));
  await page.goto(origin + '/private');
  await page.getByLabel('Brukernavn').fill(account);
  await page.getByLabel('Passord', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Logg inn', exact: true}).click();
  const driving = page.getByRole('main', {name: 'Kjørevisning for testtur'});
  await expect(page.getByText('Gjenopptar kjøring …', {exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Mine utkast'})).toHaveCount(0);
  permitTrip();
  await expect(driving).toHaveAttribute('data-test-trip-id', trip.id);
  const watch = () => page.evaluate(() => (window as any).hasFieldWatch());
  await expect.poll(watch).toBe(true);
  // Qualify the directed road with an approach before dwelling at the platform.
  for (const [index, metres] of [75, 55, 35, 15, 0, 0, 0, 0, 0].entries()) {
    if (index) await page.waitForTimeout(1250);
    await page.evaluate(({latitude, speed}) => (window as any).emitFieldFix(latitude, speed),
      {latitude: calls[1].coordinates.latitude + metres / 111_195, speed: metres ? 16 : 0});
  }
  await expect(driving.getByRole('listitem').filter({hasText: 'Her nå'})).toContainText(names[1]);
  await expect.poll(() => trip.position).toBe(2);
  await expect(driving.getByLabel('50 km/t', {exact: true})).toBeVisible();
  await expect(driving.getByText('Midlertidig stengning ved neste holdeplass')).toBeVisible();
  await expect(driving.getByRole('button', {name: /Velg holdeplass|Bekreft stopp/})).toHaveCount(0);
  const sequence = driving.getByRole('list', {name: 'Holdeplassprogresjon'});
  await expect(sequence).toContainText(names[2]);
  await expect(sequence).toContainText(names[3]);
  await page.context().setOffline(true);
  try {
    await expect(driving.getByRole('status').filter({hasText:'Ingen forbindelse'})).toBeVisible();
    await expect(driving).toHaveAttribute('data-test-trip-id', trip.id);
    await expect(driving.getByRole('listitem').filter({hasText: 'Neste stopp'})).toContainText(names[2]);
    await expect(driving.getByText('Midlertidig stengning ved neste holdeplass')).toBeVisible();
  } finally {
    await page.context().setOffline(false);
  }
  await expect(driving.getByRole('status').filter({hasText:'Ingen forbindelse'})).toHaveCount(0);
  await expect(driving.getByRole('listitem').filter({hasText: 'Neste stopp'})).toContainText(names[2]);
  expect(await sequence.evaluate(element => {
    const footer = document.querySelector('.driving-footer')!.getBoundingClientRect();
    return [...element.querySelectorAll('.driving-stop-name')].every(name => {
      const box = name.getBoundingClientRect();
      return box.height > 0 && box.bottom <= footer.top && box.left >= 0 && box.right <= innerWidth;
    });
  })).toBe(true);
  hasLimit = false;
  await page.evaluate(() => localStorage.setItem('bussassistent.driving-fullscreen', '1'));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userActivation', {value: {isActive: false}});
  });
  await page.reload();
  await expect(driving).toHaveAttribute('data-test-trip-id', trip.id);
  await expect(driving.getByRole('region', {name: 'Fartsgrense'}).getByText('Ukjent')).toBeVisible();
  await expect(driving.getByRole('listitem').filter({hasText: 'Neste stopp'})).toContainText(names[2]);
  const restoreFullscreen = driving.getByRole('button', {name: 'Gjenopprett fullskjerm'});
  await expect(restoreFullscreen).toBeVisible();
  await restoreFullscreen.click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  const visibility = (state: DocumentVisibilityState) => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, value});
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  const wakeEvents = () => page.evaluate(() => (window as Window & {fieldWakeEvents?: string[]}).fieldWakeEvents);
  await expect.poll(wakeEvents).toContain('request');
  await visibility('hidden');
  const resuming = page.getByRole('main', {name: 'Gjenopptar testtur'});
  await expect(resuming).toHaveCount(0);
  await expect.poll(wakeEvents).toContain('release');
  tripUnavailable = true;
  await visibility('visible');
  await expect.poll(() => failedTripReads).toBeGreaterThan(0);
  await expect(page.getByRole('status', {name: 'Tilgangsstatus'})).toContainText('Tilgangen kan ikke bekreftes');
  await expect(page.getByRole('button', {name: 'Kontroller tilgang igjen'})).toBeVisible();
  await expect(driving).toHaveCount(0);
  expect((await page.request.get(privateApi + '/auth/session')).status()).toBe(200);
  tripUnavailable = false;
  await expect(driving).toHaveAttribute('data-test-trip-id', trip.id);
  await expect(page.getByRole('heading', {name: 'Dagen din', exact: true})).toHaveCount(0);
  await expect.poll(async () => (await wakeEvents())?.filter(event => event === 'request').length).toBeGreaterThan(1);
  await visibility('hidden');
  await expect(driving).toHaveCount(0);
  heldTrip = new Promise(resolve => { permitTrip = resolve; });
  await visibility('visible');
  await expect(resuming).toBeVisible();
  await resuming.getByRole('button', {name: 'Til Dagen din'}).click();
  permitTrip();
  await expect(page.getByRole('button', {name: 'Gjenoppta testtur'})).toBeVisible();
  await expect(driving).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', {name: 'Gjenoppta testtur'})).toBeVisible();
  await expect(driving).toHaveCount(0);
  await page.getByRole('button', {name: 'Gjenoppta testtur'}).click();
  await expect(driving).toBeVisible();
  await page.route('**/auth/session', route => route.fulfill({status: 401, json: {detail: 'Innlogging kreves.'}}));
  await visibility('hidden');
  await expect(driving).toHaveCount(0);
  await visibility('visible');
  await expect(page.getByRole('heading', {name: 'Logg inn'})).toBeVisible();
  await expect(driving).toHaveCount(0);
  await expect(resuming).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Kontroller tilgang igjen'})).toHaveCount(0);
  await page.unroute('**/auth/session');
  await page.getByLabel('Brukernavn').fill(account);
  await page.getByLabel('Passord', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Logg inn', exact: true}).click();
  await expect(driving).toHaveAttribute('data-test-trip-id', trip.id);
  let denied = 0;
  await page.route('**/auth/session', route => {
    denied++;
    return route.fulfill({status: 403, json: {detail: 'Tilgang avvist.'}});
  });
  await visibility('hidden');
  await visibility('visible');
  await expect(page.getByRole('heading', {name: 'Logg inn'})).toBeVisible();
  await expect(driving).toHaveCount(0);
  await expect(page.getByRole('heading', {name: 'Mine utkast'})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Kontroller tilgang igjen'})).toHaveCount(0);
  expect(denied).toBeGreaterThan(0);
  const denialsAtSignOut = denied;
  // Revalidation and a driving read can both be in flight before access closes.
  // A terminal response must not schedule a new check after sign-out.
  await page.waitForTimeout(1000);
  expect(denied).toBe(denialsAtSignOut);
});

test('all three driving periods preserve the shift and the retryable first-stop transition', async ({page}, testInfo) => {
  const account = 'synthetic-field-' + randomBytes(8).toString('hex');
  const password = randomBytes(24).toString('hex');
  const setup = `
import httpx, json
from datetime import datetime, timezone
from uuid import uuid4
from psycopg.types.json import Jsonb
from app.auth import provision, require_synthetic_accounts
from app.private_storage import database
from app.quay_catalogue import source_metadata, SOURCE_URL
from test_private_access import URL, login
from test_private_workdays import prepare, confirm, facts
from test_v2_position_anchor import frozen, synthetic_sidecar

with database() as conn:
    require_synthetic_accounts(conn)
name, password = ${JSON.stringify(account)}, ${JSON.stringify(password)}
owner = provision(name, password)
value = facts()
value['physical_bus'] = '4210'
trip = dict(value['activities'][0], line='413', trip='1002', direction='Inngående',
            from_place='Olavsvern', to_place='Skipper Arnesens veg',
            start='2031-01-02T07:40+01:00', end='2031-01-02T08:13+01:00')
deadhead = dict(trip, id=str(uuid4()), type='deadhead', line=None, trip='80478', from_place='Garasje Gimle',
                to_place='Olavsvern', start='2031-01-02T06:59+01:00', end='2031-01-02T07:38+01:00')
sign_on = dict(deadhead, id=str(uuid4()), type='Sign-on', trip=None, to_place=None,
               start='2031-01-02T06:51+01:00', end='2031-01-02T06:54+01:00')
def leg(kind, number, start, end, origin, destination, line=None):
    return dict(trip, id=str(uuid4()), type=kind, trip=number, line=line,
                start='2031-01-02T' + start + '+01:00', end='2031-01-02T' + end + '+01:00',
                from_place=origin, to_place=destination)

pause = leg('MealBreak', None, '08:13', '08:33', 'Skipper Arnesens veg', None)
transfer = leg('deadhead', '80479', '08:33', '09:05', 'Skipper Arnesens veg', 'Olavsvern')
second = leg('trip', '1004', '12:00', '13:00', 'Olavsvern', 'Skipper Arnesens veg', '413')
return_leg = leg('deadhead', '80480', '13:00', '13:20', 'Skipper Arnesens veg', 'Garasje Gimle')
sign_off = leg('Sign-off', None, '13:20', '13:25', None, 'Garasje Gimle')
value['activities'] = [sign_on, deadhead, trip, pause, transfer, second, return_leg, sign_off]
with httpx.Client(base_url=URL) as client:
    assert login(client, ([name], [owner], password)).status_code == 200
    draft, _, decisions = prepare(client, value)
    reply = confirm(client, draft, decisions)
    assert reply.status_code == 200, reply.text
    plan = reply.json()

stamp = datetime.now(timezone.utc)
checksum = '5' * 64
revision = 'nsr-troms-1211-' + checksum
source = source_metadata(revision, '1211', checksum, stamp, None, SOURCE_URL)
ref = frozen(trip['id'], 'ready', value['service_date'], [1, 2, 3], [0, 1, 2])
ref.update(line_id='TRO:Line:1_413', direction='inbound', headsign='Tromstun via Reinen skole', selected_at=stamp.isoformat(),
           position_coordinate_revision=revision, field_decisions={key: {'mode': 'source'} for key in ('direction','destination','stops')})
ref['provenance'].update(provider='synthetic', generation='1', sha256=checksum, nsr_revision=revision, observed_at=stamp.isoformat())
with database() as conn:
    for call, record, stop in zip(ref['calls'], synthetic_sidecar()['stops'], ('Olavsvern', 'Sandvika Nyrud', 'Skipper Arnesens veg')):
        call.update(name=stop, headsign=ref['headsign'], departure=None, stop_place_id=record['stop_place_id'])
        call['arrival'].update(raw_time='20:00:00', day_offset=0)
        validity = {'valid_from': '2031-01-01T00:00:00+01:00', 'valid_until': '2031-01-03T00:00:00+01:00'}
        record.update(quay_validity=validity, stop_place_validity=validity)
        conn.execute('INSERT INTO public_quay_versions VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING',
                     (revision, record['quay_id'], Jsonb(source), Jsonb(record)))
    for activity in (trip, second):
        conn.execute('INSERT INTO workday_route_references(workday_id,activity_id,reference) VALUES(%s,%s,%s)',
                     (plan['id'], activity['id'], Jsonb(dict(ref, activity_id=activity['id']))))
print(json.dumps([plan['id'], [row['id'] for row in value['activities']]]))
`;
  const [workday, activities] = JSON.parse(execFileSync('docker', ['exec', '-i', '-e',
    'PYTHONPATH=/app:/app/tests', project + '-private-api-1', 'python', '-'], {input:setup, encoding:'utf8'})) as [string,string[]];
  const [,deadhead,trip,,transfer,second,returnLeg,signOff] = activities;
  await page.setViewportSize({width:873,height:393});
  await page.goto('/private');
  await page.getByLabel('Brukernavn').fill(account);
  await page.getByLabel('Passord', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Logg inn', exact:true}).click();
  await page.getByRole('combobox', {name:'Side i arbeidsrommet'}).selectOption('plan');
  await page.getByRole('button', {name:'Åpne plan 2031-01-02 · versjon 1'}).click();
  await page.getByRole('button', {name:'Start skift', exact:true}).click();
  await page.getByRole('button', {name:'Bekreft skiftstart', exact:true}).click();
  const drive = page.getByRole('main', {name:'Kjørevisning'});
  await drive.getByRole('button', {name:'Åpne tur', exact:true}).click();
  await expect(drive).toHaveAttribute('data-activity-id', deadhead);
  await expect(drive.getByRole('heading', {name:'Før første tur'})).toBeVisible();
  const work = drive.getByRole('list', {name:'Planlagt arbeid'});
  const kinds = () => work.getByRole('listitem').evaluateAll(rows => rows.map(row => row.getAttribute('data-period-activity')));
  const periodFits = () => drive.locator('.driving-period').evaluate(period => {
    const footer = period.parentElement!.querySelector('.driving-footer')!.getBoundingClientRect();
    const panels = [...period.querySelectorAll<HTMLElement>('.driving-period-list, .driving-departure')];
    return panels.every(panel => panel.scrollHeight <= panel.clientHeight + 1
      && panel.getBoundingClientRect().bottom <= footer.top + 1);
  });
  expect(await kinds()).toEqual(['Sign-on','deadhead']);
  await expect(work).toContainText('Garasje Gimle');
  await expect(work.locator('[aria-current="step"]')).toContainText('Tomkjøring');
  await expect(drive.getByText('07:40 · Olavsvern')).toBeVisible();
  await expect(drive.getByText('Linje 413 · Tromstun via Reinen skole')).toBeVisible();
  const ready = drive.getByRole('button', {name:'Klar på første stopp'});
  await expect(ready).toBeEnabled();
  await expect(drive.getByRole('button', {name:'Åpne tur', exact:true})).toHaveCount(0);
  await expect.poll(periodFits).toBe(true);
  await page.screenshot({path:testInfo.outputPath('foer-foerste-tur.png')});
  const path = privateApi + '/workdays/' + workday;
  let saved = false;
  await page.route(path + '/position-anchor', async route => {
    if (route.request().method() !== 'POST' || saved) return route.continue();
    const command = route.request().postDataJSON();
    expect(command.finish_deadhead.activity_id).toBe(deadhead);
    const wrongStop = await route.fetch({postData:{...command, occurrence_id:'ready-o2'}});
    expect(wrongStop.status()).toBe(422);
    const before = await (await page.request.get(path + '/recap')).json();
    expect(before.outcomes.revision).toBe(0);
    const accepted = await route.fetch();
    expect(accepted.status()).toBe(200);
    saved = true;
    await route.abort();
  });
  await ready.click();
  await expect(drive.getByText(/Lagringen er uavklart/)).toBeVisible();
  await ready.click();
  await expect(drive).toHaveAttribute('data-activity-id', trip);
  await expect(drive.getByRole('list', {name:'Holdeplassprogresjon'})).toContainText('Sandvika Nyrud');
  const anchor = await (await page.request.get(path + '/position-anchor')).json();
  expect(anchor.anchor).toMatchObject({activity_id:trip, occurrence_id:'ready-o1', origin:'manual'});
  const recap = await (await page.request.get(path + '/recap')).json();
  expect(recap.outcomes.revision).toBe(1);
  expect(recap.outcomes.outcomes).toContainEqual({activity_id:deadhead, outcome:'completed'});
  const finish = drive.getByRole('button', {name:'Avslutt tur', exact:true});
  const open = drive.getByRole('button', {name:'Åpne tur', exact:true});
  await page.context().setOffline(true);
  try {
    await expect(drive.getByRole('status').filter({hasText:'Ingen forbindelse'})).toBeVisible();
    await expect(drive).toHaveAttribute('data-activity-id', trip);
    await expect(drive.getByRole('list', {name:'Holdeplassprogresjon'})).toContainText('Sandvika Nyrud');
    await expect(finish).toBeDisabled();
  } finally {
    await page.context().setOffline(false);
  }
  await expect(finish).toBeEnabled();
  await finish.click();
  await expect(drive.getByRole('heading', {name:'Mellom turer'})).toBeVisible();
  expect(await kinds()).toEqual(['MealBreak','deadhead']);
  await open.click();
  await expect(drive).toHaveAttribute('data-activity-id', transfer);
  expect(await kinds()).toEqual(['MealBreak','deadhead']);
  await expect(work.locator('[aria-current="step"]')).toContainText('Tomkjøring');
  await expect(drive.getByText('12:00 · Olavsvern')).toBeVisible();
  await expect.poll(periodFits).toBe(true);
  await page.screenshot({path:testInfo.outputPath('mellom-turer.png')});
  await ready.click();
  await expect(drive).toHaveAttribute('data-activity-id', second);
  await finish.click();
  await expect(drive.getByRole('heading', {name:'Etter siste tur'})).toBeVisible();
  expect(await kinds()).toEqual(['deadhead','Sign-off']);
  await open.click();
  await expect(drive).toHaveAttribute('data-activity-id', returnLeg);
  expect(await kinds()).toEqual(['deadhead','Sign-off']);
  await expect(drive.getByText('13:25 · Garasje Gimle')).toBeVisible();
  await expect.poll(periodFits).toBe(true);
  await page.screenshot({path:testInfo.outputPath('etter-siste-tur.png')});
  await finish.click();
  await expect(drive).not.toHaveAttribute('data-activity-id', returnLeg);
  expect(await kinds()).toEqual(['Sign-off']);
  await drive.getByRole('button', {name:'Til Dagen din'}).click();
  await page.getByRole('button', {name:'Vis planlagte aktiviteter (8)'}).click();
  const select = page.getByRole('combobox', {name:/^Åpne aktivitet/});
  await expect(select.locator('option')).toHaveCount(9);
  expect(await select.locator('option').evaluateAll(options => options.slice(1).map(option => (option as HTMLOptionElement).value))).toEqual(activities);
  await select.selectOption(returnLeg);
  await expect(page.getByRole('region', {name:'Åpnet aktivitet'})).toHaveAttribute('data-selected-activity-id', returnLeg);
  await expect(page.getByRole('region', {name:'Registrert aktivitetsstatus'})).toContainText('Lagret: Fullført manuelt');
  await page.screenshot({path:testInfo.outputPath('dagen-din.png')});
  const final = await (await page.request.get(path + '/recap')).json();
  expect(final.outcomes.revision).toBe(5);
  expect(final.outcomes.outcomes).toEqual(expect.arrayContaining(
    [deadhead,trip,transfer,second,returnLeg].map(activity_id => ({activity_id,outcome:'completed'}))));
  expect(final.outcomes.outcomes).toContainEqual({activity_id:signOff, outcome:'unregistered'});
  await page.getByRole('button', {name:'Avslutt skift', exact:true}).click();
  await page.getByRole('button', {name:'Bekreft avslutning', exact:true}).click();
  await expect(page.getByRole('region', {name:'Oppsummering av skift'})).toBeVisible();
  await page.getByRole('button', {name:'Til forberedelse og planlisten'}).click();
  await page.getByRole('button', {name:'Åpne 2031-01-02 · versjon 1', exact:true}).click();
  const editor = page.locator('.draft-form');
  await expect(editor.locator('fieldset[id^="activity-"]')).toHaveCount(8);
  for (const id of activities) await expect(editor.locator('#activity-' + id)).toBeVisible();
});

for (const ending of ['instructor', 'another trip', 'deadhead and sign-off', 'deadhead and instructor']) {
test('final drive, replay and history with ' + ending, async ({page}) => {
  const account = 'synthetic-field-' + randomBytes(8).toString('hex');
  const password = randomBytes(24).toString('hex');
  const setup = `
import httpx, json
from uuid import uuid4
from app.auth import provision, require_synthetic_accounts
from app.private_storage import database
from test_private_access import URL, login
from test_private_workdays import prepare, confirm, facts
with database() as conn:
    require_synthetic_accounts(conn)
name, password = ${JSON.stringify(account)}, ${JSON.stringify(password)}
owner = provision(name, password)
value = facts()
value['physical_bus'] = '4210'
first = value['activities'][0]
deadhead = {**first, 'id': str(uuid4()), 'type': 'deadhead',
            'start': '2031-01-02T11:00+01:00', 'end': '2031-01-02T12:00+01:00'}
instructor = {**first, 'id': str(uuid4()), 'type': 'Instruktør',
              'start': '2031-01-02T12:00+01:00', 'end': '2031-01-02T18:00+01:00'}
scenario = ${JSON.stringify(ending)}
if scenario == 'deadhead and sign-off':
    deadhead['to_place'] = 'Garasje Gimle'
    instructor.update(type='Sign-off', end='2031-01-02T12:10+01:00')
if scenario == 'another trip':
    deadhead.update(type='trip', start='2031-01-02T18:00+01:00', end='2031-01-02T19:00+01:00')
    value['activities'].extend([instructor, deadhead])
else:
    if scenario != 'instructor':
        value['activities'].append(deadhead)
    value['activities'].append(instructor)
with httpx.Client(base_url=URL) as client:
    assert login(client, ([name], [owner], password)).status_code == 200
    draft, _, decisions = prepare(client, value)
    saved = confirm(client, draft, decisions)
    assert saved.status_code == 200
    print(json.dumps([saved.json()['id'], first['id'], deadhead['id'], instructor['id']]))
`;
  const [workday, first, deadhead, instructor] = JSON.parse(execFileSync('docker', ['exec', '-i', '-e',
    'PYTHONPATH=/app:/app/tests', project + '-private-api-1', 'python', '-'], {input: setup, encoding:'utf8'})) as string[];
  await page.goto('/private');
  await page.getByLabel('Brukernavn').fill(account);
  await page.getByLabel('Passord', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Logg inn', exact:true}).click();
  const workspace = page.getByRole('combobox', {name:'Side i arbeidsrommet'});
  await workspace.selectOption('plan');
  const openPlan = page.getByRole('button', {name:'Åpne plan 2031-01-02 · versjon 1'});
  await openPlan.click();
  await page.getByRole('button', {name:'Start skift', exact:true}).click();
  await page.getByRole('button', {name:'Bekreft skiftstart', exact:true}).click();
  const drive = page.getByRole('main', {name:'Kjørevisning'});
  const openTrip = drive.getByRole('button', {name:'Åpne tur', exact:true});
  await openTrip.click();
  const close = drive.getByRole('button', {name:'Avslutt siste tur og lukk skiftet'});
  const path = privateApi + '/workdays/' + workday;
  const drives = ending === 'instructor' ? [first] : [first, deadhead];
  const snapshot = async () => (await (await page.request.get(path + '/recap')).json());
  if (drives.length === 2) {
    await expect(close).toHaveCount(0);
    await drive.getByRole('button', {name:'Avslutt tur', exact:true}).click();
    await openTrip.click();
    await expect(drive).toHaveAttribute('data-activity-id', deadhead);
    const afterFirst = await snapshot();
    expect(afterFirst.lifecycle.state).toBe('active');
    expect(afterFirst.outcomes.revision).toBe(1);
    expect(afterFirst.outcomes.outcomes).toContainEqual({activity_id: instructor, outcome: 'unregistered'});
  }
  await expect(close).toBeVisible();
  page.once('dialog', dialog => dialog.dismiss());
  await close.click();
  expect((await (await page.request.get(path + '/recap')).json()).lifecycle.state).toBe('active');
  let dropped = false, attempts = 0;
  await page.route(path + '/driving-trip/finish', async route => {
    attempts++;
    if (dropped) return route.continue();
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    dropped = true;
    await route.abort();
  });
  page.once('dialog', dialog => dialog.accept());
  await close.dblclick();
  await expect.poll(() => dropped).toBe(true);
  await expect(drive.getByText(/Avslutningen er uavklart/)).toBeVisible();
  expect(attempts).toBe(1);
  page.once('dialog', dialog => dialog.accept());
  await close.click();
  await expect(drive).toHaveCount(0);
  const recap = await (await page.request.get(path + '/recap')).json();
  expect(recap.lifecycle.state).toBe('ended');
  expect(recap.outcomes.revision).toBe(drives.length);
  expect(recap.outcomes.outcomes).toEqual(expect.arrayContaining([
    ...drives.map(activity_id => expect.objectContaining({activity_id, outcome:'completed'})),
    expect.objectContaining({activity_id:instructor, outcome:'unregistered'}),
  ]));
  const recorded = JSON.parse(execFileSync('docker', ['exec', '-i', project + '-private-api-1', 'python', '-'], {
    encoding:'utf8', input: `
import json
from app.private_storage import database
from app.auth import require_synthetic_accounts
with database() as conn:
    require_synthetic_accounts(conn)
    rows = conn.execute('SELECT activity_id::text, outcome FROM workday_outcomes WHERE workday_id=%s', (${JSON.stringify(workday)},)).fetchall()
    print(json.dumps(rows))
`}));
  expect(recorded).toHaveLength(drives.length);
  expect(recorded).toEqual(expect.arrayContaining(drives.map(activity_id => ({activity_id, outcome: 'completed'}))));
  await workspace.selectOption('upload');
  await expect(openPlan).toHaveCount(0);
  await workspace.selectOption('history');
  await expect(workspace).toHaveValue('history');
  await openPlan.click();
  await expect(page.getByRole('heading', {name:'Skift avsluttet'})).toBeVisible();
  await expect(page.getByRole('button', {name:'Gjenoppta kjøring'})).toHaveCount(0);
});

}

test('an ended manual notice is read-only in workspace history after a reload', async ({page}) => {
  const account = 'synthetic-field-' + randomBytes(8).toString('hex');
  const password = randomBytes(24).toString('hex');
  execFileSync('docker', ['exec', '-i', project + '-private-api-1', 'python', '-'], {
    input: 'from app.auth import provision\nprovision(' + JSON.stringify(account) + ', ' + JSON.stringify(password) + ')',
  });
  await page.goto('/private');
  await page.getByLabel('Brukernavn').fill(account);
  await page.getByLabel('Passord', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Logg inn', exact:true}).click();
  await page.getByRole('button', {name:'Manuelt vedlikeholdte avvik', exact:true}).click();
  await page.getByRole('button', {name:'Registrer avvik', exact:true}).click();
  const title = 'Syntetisk avsluttet avvik på linje 413';
  const description = 'Syntetisk fulltekst til historikken';
  await page.getByLabel('Tittel', {exact:true}).fill(title);
  await page.getByLabel('Linjer fra kilden (kommaseparert)').fill('413');
  await page.getByLabel('Detaljert forklaring').fill(description);
  await page.getByLabel('Gyldig tildato').fill(
    new Date(Date.now() + 86_400_000).toLocaleDateString('sv-SE', {timeZone:'Europe/Oslo'}));
  await page.getByRole('button', {name:'Lagre avvik', exact:true}).click();
  const entry = page.locator('.notice-list details').filter({hasText:title});
  await expect(entry).toBeVisible();
  if (await entry.getAttribute('open') === null) await entry.locator('summary').click();
  page.once('dialog', dialog => dialog.accept());
  await entry.getByRole('button', {name:'Avslutt avvik manuelt'}).click();
  await expect(entry).toHaveCount(0);
  await page.reload();
  await page.getByRole('combobox', {name:'Side i arbeidsrommet'}).selectOption('history');
  const record = page.getByRole('region', {name:'Avvikshistorikk'}).locator('details').filter({hasText:title});
  await expect(record.locator('summary')).toContainText('Avsluttet manuelt');
  await record.locator('summary').click();
  await expect(record).toContainText(description);
  await expect(record.getByRole('button')).toHaveCount(0);
});

test('dated X43 detour highlights the approaching stop without saving a false arrival', async ({page}) => {
  const account = 'synthetic-field-' + randomBytes(8).toString('hex');
  const password = randomBytes(24).toString('hex');
  execFileSync('docker', ['exec', '-i', project + '-private-api-1', 'python', '-'], {
    input: 'from app.auth import provision\nprovision(' + JSON.stringify(account) + ', ' + JSON.stringify(password) + ')',
  });
  await page.addInitScript(() => {
    let watch: PositionCallback | undefined;
    Object.defineProperty(navigator.geolocation, 'watchPosition', {value: (next: PositionCallback) => { watch = next; return 1; }});
    Object.defineProperty(navigator.geolocation, 'clearWatch', {value: () => { watch = undefined; }});
    Object.assign(window, {hasX43Watch: () => !!watch, x43Fix: (latitude: number, longitude: number) => watch?.({
      timestamp: Date.now(), coords: {latitude, longitude, accuracy: 1, speed: 6, heading: null, altitude: null,
        altitudeAccuracy: null, toJSON: () => ({})}, toJSON: () => ({}),
    })});
  });
  const calls = X43.map(([name, quay_id, stop_place_id, [latitude, longitude]], index) => ({
    name, quay_id, stop_place_id, position: index + 1, occurrence_id: 'x43-official-' + index,
    coordinates: {latitude, longitude, revision: 'r1', mapping_revision: 'm1', stop_place_version: '1', quay_version: '1'},
    path_from_previous: X43_INBOUND_PATHS[name], arrival: null, departure: null, coordinate_issue: null,
  }));
  const destination = calls.findIndex(call => call.name === 'UiT/Planetariet');
  const path = calls[destination].path_from_previous;
  const trip = {id: 'x43-dated-field', line_code: 'X43', direction: 'inbound', headsign: 'Sentrum',
    position: calls[destination - 2].position, position_confirmed: true, calls,
    progress_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString()};
  let writes = 0;
  await page.route(privateApi + '/test-trip', route => route.fulfill({json: {trip}}));
  await page.route(privateApi + '/test-trip/progress', route => { writes++; return route.abort(); });
  await page.goto(origin + '/private');
  await page.getByLabel('Brukernavn').fill(account);
  await page.getByLabel('Passord', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Logg inn', exact: true}).click();
  const driving = page.getByRole('main', {name: 'Kjørevisning for testtur'});
  await expect(driving).toHaveAttribute('data-test-trip-id', trip.id);
  await expect.poll(() => page.evaluate(() => (window as any).hasX43Watch())).toBe(true);
  const legs = path.slice(1).map(([latitude, longitude], index) => {
    const [fromLat, fromLon] = path[index];
    return {fromLat, fromLon, latitude, longitude, length: distanceMetres({latitude, longitude}, {latitude: fromLat, longitude: fromLon})};
  });
  const leg = legs.reduce((longest, next) => next.length > longest.length ? next : longest);
  const point = (part: number) => [leg.fromLat + part * (leg.latitude - leg.fromLat), leg.fromLon + part * (leg.longitude - leg.fromLon)] as const;
  const emit = (coords: readonly [number, number]) => page.evaluate(value => (window as any).x43Fix(...value), coords);
  const detour = point(.35);
  await emit([detour[0] + .005, detour[1]]);
  const stops = driving.getByRole('list', {name: 'Holdeplassprogresjon'});
  await expect(stops).not.toHaveAttribute('data-phase', 'located-between');
  // The first fix after the jump can be discarded. Supply a complete
  // approach after it so the remaining trace still qualifies the return.
  for (const metres of [0, 15, 30, 45, 45]) {
    await page.waitForTimeout(3100);
    await emit(point(.35 + metres / leg.length));
  }
  await expect(stops).toHaveAttribute('data-phase', 'located-between');
  await expect(stops.locator('.focus-stop')).toContainText('UiT/Planetariet');
  expect(writes).toBe(0);
});
