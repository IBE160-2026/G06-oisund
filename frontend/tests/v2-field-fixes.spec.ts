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
