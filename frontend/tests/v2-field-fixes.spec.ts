import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const project = process.env.COMPOSE_PROJECT_NAME ?? '';
const origin = process.env.V2_FIELD_UI ?? 'http://127.0.0.1:21651';
const privateApi = process.env.V2_FIELD_API ?? 'http://127.0.0.1:21653';
test.skip(!['ibe160-field-fixes', 'ibe160-feltretting-02', 'ibe160-felt-1203'].includes(project), 'Requires the disposable field-fixes stack');
test.use({baseURL: origin});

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
  await page.getByRole('button', {name: 'Dagen din', exact: true}).click();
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
  await page.reload();
  await expect(driving).toHaveAttribute('data-workday-id', workdayId);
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
      emitFieldFix: (latitude: number) => callback?.({
        timestamp: Date.now(),
        coords: {latitude, longitude: 18.95, accuracy: 3, speed: 0, heading: null,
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
  await page.route(privateApi + '/test-trip', route => route.fulfill({json: {trip}}));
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
  await expect(driving).toHaveAttribute('data-test-trip-id', trip.id);
  const watch = () => page.evaluate(() => (window as any).hasFieldWatch());
  await expect.poll(watch).toBe(true);
  for (let index = 0; index < 7; index++) {
    if (index) await page.waitForTimeout(1250);
    await page.evaluate(latitude => (window as any).emitFieldFix(latitude), calls[1].coordinates.latitude);
  }
  await expect(driving.getByRole('listitem').filter({hasText: 'Her nå'})).toContainText(names[1]);
  await expect.poll(() => trip.position).toBe(2);
  await expect(driving.getByLabel('50 km/t', {exact: true})).toBeVisible();
  await expect(driving.getByText('Midlertidig stengning ved neste holdeplass')).toBeVisible();
  await expect(driving.getByRole('button', {name: /Velg holdeplass|Bekreft stopp/})).toHaveCount(0);
  const sequence = driving.getByRole('list', {name: 'Holdeplassprogresjon'});
  await expect(sequence).toContainText(names[2]);
  await expect(sequence).toContainText(names[3]);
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
  const wakeEvents = () => page.evaluate(() => (window as Window & {fieldWakeEvents: string[]}).fieldWakeEvents);
  await expect.poll(wakeEvents).toContain('request');
  await visibility('hidden');
  const resuming = page.getByRole('main', {name: 'Gjenopptar testtur'});
  await expect(resuming).toBeVisible();
  await expect.poll(wakeEvents).toContain('release');
  await visibility('visible');
  await expect(driving).toHaveAttribute('data-test-trip-id', trip.id);
  await expect(page.getByRole('heading', {name: 'Dagen din', exact: true})).toHaveCount(0);
  await expect.poll(async () => (await wakeEvents()).filter(event => event === 'request').length).toBeGreaterThan(1);
  await driving.getByRole('button', {name: 'Til Dagen din'}).click();
  await page.reload();
  await expect(page.getByRole('button', {name: 'Gjenoppta testtur'})).toBeVisible();
  await expect(driving).toHaveCount(0);
  await page.getByRole('button', {name: 'Gjenoppta testtur'}).click();
  await expect(driving).toBeVisible();
  await page.route('**/auth/session', route => route.fulfill({status: 401, json: {detail: 'Innlogging kreves.'}}));
  await visibility('hidden');
  await expect(resuming).toBeVisible();
  await visibility('visible');
  await expect(page.getByRole('heading', {name: 'Logg inn'})).toBeVisible();
  await expect(driving).toHaveCount(0);
  await expect(resuming).toHaveCount(0);
});
