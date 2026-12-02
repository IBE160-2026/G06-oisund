import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const project = 'ibe160-field-fixes';
const origin = 'http://127.0.0.1:21651';
test.skip(process.env.COMPOSE_PROJECT_NAME !== project, 'Requires the disposable field-fixes stack');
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
  await expect.poll(async () => (await page.request.get('http://127.0.0.1:21653/driving-resume')).json())
    .toMatchObject({workday_id: null});
  await page.reload();
  await expect(page.getByText('Du er logget inn.')).toBeVisible();
  await expect(driving).toHaveCount(0);
});

test('an interrupted X43 test trip resumes without Dagen din and accepts a confirmed later stop', async ({page, context}) => {
  const account = 'synthetic-field-' + randomBytes(8).toString('hex');
  const password = randomBytes(24).toString('hex');
  const setup = `
from uuid import uuid4
from psycopg.types.json import Jsonb
from app.auth import provision, require_synthetic_accounts
from app.private_storage import database

with database() as conn:
    require_synthetic_accounts(conn)
owner = provision(${JSON.stringify(account)}, ${JSON.stringify(password)})
trip = str(uuid4())
day = '2026-12-02'
names = ['Kvaløysletta terminal', 'Bo-i-Nord', 'UiT/Planetariet', 'Oppfølgingsstopp 1', 'Oppfølgingsstopp 2']
reference = {
    'activity_id': trip, 'service_date': day, 'decision_revision': 1, 'journey_id': 'FIX:X43',
    'pattern_id': 'FIX:Inbound', 'status': 'compatible', 'direction': 'inbound', 'headsign': 'Breivika',
    'start_position': 1, 'end_position': len(names), 'provenance': {'sha256': 'b' * 64},
    'calls': [{'position': n, 'occurrence_id': 'X43-' + str(n), 'name': name,
               'scheduled_stop_point_id': 'FIX:P:' + str(n), 'stop_place_id': 'NSR:StopPlace:' + str(9500+n),
               'quay_id': 'NSR:Quay:' + str(9500+n), 'arrival': {'utc': day + 'T07:00:00Z',
               'calendar_time': day + 'T08:00:00+01:00'}} for n, name in enumerate(names, 1)],
}
with database() as conn:
    conn.execute("INSERT INTO private_test_trips VALUES (%s,%s,%s,%s,%s,clock_timestamp(),clock_timestamp()+interval '1 day')",
                 (owner, trip, 'X43', Jsonb(reference), 1))
print(trip)
`;
  const tripId = execFileSync('docker', ['exec', '-i', project + '-private-api-1', 'python', '-'],
    {input: setup, encoding: 'utf8'}).trim();
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({latitude: 69.68, longitude: 18.97, accuracy: 2});
  await page.addInitScript(() => {
    const events: string[] = [];
    Object.assign(window, {wakeLockEvents: events});
    let element: HTMLElement | null = null;
    function fullscreen(next: HTMLElement | null) {
      element = next;
      document.dispatchEvent(new Event('fullscreenchange'));
    }
    Object.defineProperty(document, 'fullscreenEnabled', {get: () => true});
    Object.defineProperty(document, 'fullscreenElement', {get: () => element});
    Element.prototype.requestFullscreen = async () => fullscreen(document.documentElement);
    document.exitFullscreen = async () => fullscreen(null);
    Object.defineProperty(navigator, 'wakeLock', {value: {request: async () => {
      events.push('request');
      return Object.assign(new EventTarget(), {released: false, release: async () => {events.push('release');}});
    }}});
  });
  await page.goto('/private');
  await page.getByLabel('Brukernavn').fill(account);
  await page.getByLabel('Passord', {exact: true}).fill(password);
  await page.getByRole('button', {name: 'Logg inn', exact: true}).click();
  await page.getByRole('button', {name: 'Gjenoppta testtur'}).click();
  const driving = page.getByRole('main', {name: 'Kjørevisning for testtur'});
  await expect(driving).toHaveAttribute('data-test-trip-id', tripId);
  await expect(driving.getByText('Bo-i-Nord', {exact: true})).toBeVisible();
  const wakeEvents = () => page.evaluate(() => (window as Window & {wakeLockEvents: string[]}).wakeLockEvents);
  await expect.poll(wakeEvents).toContain('request');
  await page.evaluate(async () => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
    await document.exitFullscreen();
  });
  const resuming = page.getByRole('main', {name: 'Gjenopptar testtur'});
  await expect(resuming).toBeVisible();
  await expect(driving).toHaveCount(0);
  await expect.poll(wakeEvents).toContain('release');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'visible'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(driving).toHaveAttribute('data-test-trip-id', tripId);
  await expect(page.getByRole('heading', {name: 'Dagen din', exact: true})).toHaveCount(0);
  await expect.poll(async () => (await wakeEvents()).filter(event => event === 'request').length).toBeGreaterThan(1);
  await driving.getByRole('button', {name: 'Tilbake til fullskjerm'}).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
  await driving.getByRole('button', {name: 'Velg holdeplass'}).click();
  await driving.getByRole('combobox', {name: 'Holdeplass'}).selectOption({label: 'Stopp 3 · UiT/Planetariet'});
  await driving.getByRole('button', {name: 'Bruk valgt stopp'}).click();
  await expect(driving.getByText('Oppfølgingsstopp 1', {exact: true})).toBeVisible();
  const current = await (await page.request.get('http://127.0.0.1:21653/test-trip')).json();
  expect(current.trip).toMatchObject({id: tripId, position: 3});
  await driving.getByRole('button', {name: 'Til Dagen din'}).click();
  await expect(driving).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Gjenoppta testtur'})).toBeVisible();
  await page.getByRole('button', {name: 'Gjenoppta testtur'}).click();
  await expect(driving).toBeVisible();
  await page.route('**/auth/session', route => route.fulfill({status: 401, json: {detail: 'Innlogging kreves.'}}));
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(resuming).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'visible'});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('heading', {name: 'Logg inn'})).toBeVisible();
  await expect(driving).toHaveCount(0);
  await expect(resuming).toHaveCount(0);
});
