import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Generated solely from test_pdf_import.synthetic_text_pdf(), never owner files.
const syntheticImport = JSON.parse(readFileSync(new URL('./fixtures/pdf-upload.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));

// Boundary regression for the combined main/tablet frontend. No real accounts,
// cookies, Cloudflare tokens, Docker commands or database connections are used.
async function fixture(page: Page, baseURL: string | undefined, workdays: object[] = []) {
  if (!baseURL || !/^http:\/\/127\.0\.0\.1:1848[13]$/.test(baseURL)) throw Error('Expected strict loopback tablet baseURL');
  const allowedOrigin = new URL(baseURL).origin;
  const now = Date.now();
  const session = {
    account_id: 'a0000000-0000-4000-8000-000000000001',
    created_at: new Date(now - 60_000).toISOString(),
    expires_at: new Date(now - 60_000 + 14 * 86400_000).toISOString(),
  };
  const state = { loggedIn: false, available: true, serverTime: now, logoutFails: false, unexpected: [] as string[], apiCalls: [] as string[], importStatus: 200, importBody: syntheticImport as object, importedBytes: [] as number[] };
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== allowedOrigin) {
      state.unexpected.push(url.origin + url.pathname);
      await route.abort(); return;
    }
    if (!url.pathname.startsWith('/private-api/')) { await route.continue(); return; }
    const path = url.pathname.slice('/private-api'.length);
    state.apiCalls.push(request.method() + ' ' + path);
    const reply = (status: number, body: object) => route.fulfill({
      status, contentType: 'application/json', body: JSON.stringify(body),
      headers: { Date: new Date(state.serverTime).toUTCString(), 'Cache-Control': 'no-store' },
    });
    if (!state.available) { await reply(503, { detail: 'Tjenesten er utilgjengelig.' }); return; }
    if (path === '/auth/csrf') { await reply(200, { csrf_token: 'synthetic-browser-proof' }); return; }
    if (path === '/auth/login' && request.method() === 'POST') { state.loggedIn = true; await reply(200, session); return; }
    if (path === '/auth/logout' && request.method() === 'POST') { if (state.logoutFails) { await reply(503, { detail: 'Synthetic logout unavailable.' }); return; } state.loggedIn = false; await reply(200, { revoked: true }); return; }
    if (!state.loggedIn) { await reply(401, { detail: 'Logg inn på nytt.' }); return; }
    if (path === '/auth/session') { await reply(200, session); return; }
    if (path === '/driving-resume') { await reply(200, { workday_id: null, revision: 0 }); return; }
    if (path === '/test-trip') { await reply(200, { trip: null }); return; }
    if (path === '/drafts') { await reply(200, { drafts: [], next_cursor: null }); return; }
    if (path === '/workdays') { await reply(200, { workdays: workdays, next_cursor: null }); return; }
    if (path === '/imports/pdf') {
      state.importedBytes = [...(request.postDataBuffer() ?? [])];
      await reply(state.importStatus, state.importBody); return;
    }
    await reply(404, { detail: 'Synthetic fixture has no such resource.' });
  });
  await page.goto('/private');
  await page.getByLabel('Brukernavn', { exact: true }).fill('synthetic-tablet-browser');
  await page.getByLabel('Passord', { exact: true }).fill('synthetic-not-a-real-password');
  await page.getByRole('button', { name: 'Logg inn', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Mine utkast', exact: true })).toBeVisible();
  // Finish the initial authenticated reads before a test changes server time.
  await page.waitForLoadState('networkidle');
  return state;
}

test('tablet API base overrides the configured legacy API and logout stays effective after reload', async ({ page, baseURL }) => {
  const state = await fixture(page, baseURL);
  expect(state.apiCalls).toContain('POST /auth/login');
  await page.getByRole('button', { name: 'Logg ut', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Tilgangsstatus' })).toHaveText('Du er logget ut.');
  await page.reload();
  await expect(page.getByLabel('Brukernavn', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Mine utkast', exact: true })).toBeHidden();
  expect(state.apiCalls).toContain('POST /auth/logout');
  expect(state.unexpected).toEqual([]);
});

const syntheticPdf = { name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-synthetic-transport-\x00\xff', 'latin1') };

test('mobile PDF upload sends memory bytes and keeps the picker alive while reading', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const originalRead = FileReader.prototype.readAsArrayBuffer;
    FileReader.prototype.readAsArrayBuffer = function (blob: Blob) {
      (window as any).pickerRetained = !!document.querySelector<HTMLInputElement>('input[type=file]')?.files?.length;
      return originalRead.call(this, blob);
    };
    const originalFetch = window.fetch;
    window.fetch = (input, init) => {
      if (String(input).endsWith('/imports/pdf')) {
        (window as any).memoryUpload = init?.body instanceof ArrayBuffer;
        // Model the iOS failure: disk-backed File is silently sent empty.
        if (init?.body instanceof File) init = { ...init, body: new ArrayBuffer(0) };
      }
      return originalFetch(input, init);
    };
  });
  const state = await fixture(page, baseURL);
  // Response validation is independent of transport. A malformed 200 must be
  // identified as a response failure rather than a damaged source PDF.
  state.importBody = {};
  await page.getByLabel('Velg tekst-PDF', { exact: true }).setInputFiles(syntheticPdf);
  await expect(page.getByText('Serveren returnerte et svar som ikke kunne brukes.', { exact: false })).toBeVisible();
  expect(await page.evaluate(() => [(window as any).memoryUpload, (window as any).pickerRetained])).toEqual([true, true]);
  expect(state.importedBytes).toEqual([...syntheticPdf.buffer]);
  await expect(page.getByLabel('Velg tekst-PDF', { exact: true })).toHaveValue('');
  expect(state.apiCalls).not.toContain('POST /drafts');
  expect(state.unexpected).toEqual([]);
});

for (const mode of ['error', 'short', 'timeout', 'cancel', 'logout', 'hidden'] as const) test(`PDF local read ${mode} never uploads or saves stale bytes`, async ({ page, baseURL }) => {
  const state = await fixture(page, baseURL);
  await page.evaluate(mode => {
    const originalRead = FileReader.prototype.readAsArrayBuffer;
    FileReader.prototype.readAsArrayBuffer = function (blob: Blob) {
      (window as any).pdfReader = this;
      if (mode === 'error') { queueMicrotask(() => this.dispatchEvent(new ProgressEvent('error'))); return; }
      if (mode === 'short') {
        Object.defineProperty(this, 'result', { value: new ArrayBuffer(1) });
        queueMicrotask(() => this.dispatchEvent(new ProgressEvent('load'))); return;
      }
      (window as any).completePdfRead = () => originalRead.call(this, blob);
    };
  }, mode);
  if (mode === 'timeout') await page.clock.install();
  await page.getByLabel('Velg tekst-PDF', { exact: true }).setInputFiles(syntheticPdf);
  if (mode === 'timeout') await page.clock.fastForward(10001);
  if (mode === 'cancel') await page.getByRole('button', { name: 'Avbryt import', exact: true }).click();
  if (mode === 'logout') await page.getByRole('button', { name: 'Logg ut', exact: true }).click();
  if (mode === 'hidden') await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  if (['error', 'short', 'timeout'].includes(mode)) await expect(page.getByText('PDF-filen kunne ikke leses fra enheten.', { exact: false })).toBeVisible();
  if (mode === 'cancel') await expect(page.getByText('Importen er avbrutt.', { exact: false })).toBeVisible();
  if (mode === 'logout') await expect(page.getByRole('status', { name: 'Tilgangsstatus' })).toHaveText('Du er logget ut.');
  if (mode === 'hidden') await expect(page.getByLabel('Velg tekst-PDF', { exact: true })).toBeHidden();
  // A completed native read after timeout/cancel/unmount cannot resume upload.
  await page.evaluate(() => (window as any).completePdfRead?.());
  await expect.poll(() => page.evaluate(() => (window as any).pdfReader.onload === null)).toBe(true);
  expect(state.apiCalls).not.toContain('POST /imports/pdf');
  expect(state.apiCalls).not.toContain('POST /drafts');
});

for (const [status, message] of [[403, 'Tilgangen til opplastingen ble avvist.'], [413, 'PDF-en er for stor.'], [422, 'PDF-en kunne ikke tolkes.'], [429, 'Import er opptatt.'], [503, 'Tjenesten er midlertidig utilgjengelig.']] as const) test(`PDF HTTP ${status} has an actionable error`, async ({ page, baseURL }) => {
  const state = await fixture(page, baseURL);
  state.importStatus = status;
  state.importBody = { detail: 'Synthetic error' };
  await page.getByLabel('Velg tekst-PDF', { exact: true }).setInputFiles(syntheticPdf);
  await expect(page.getByText(message, { exact: false })).toBeVisible();
  expect(state.apiCalls).not.toContain('POST /drafts');
  if (status !== 422) await expect(page.getByText('PDF-en kunne ikke tolkes.', { exact: false })).toHaveCount(0);
});

for (const order of ['selection-first', 'visibility-first'] as const)
for (const outcome of ['restored', 'cancel', 'logout', 'expired', 'different-account', 'unavailable'] as const) test(`native file picker ${order} handles ${outcome} access revalidation`, async ({ page, baseURL }) => {
  const state = await fixture(page, baseURL);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByLabel('Velg tekst-PDF', { exact: true })).toBeHidden();
  let release!: () => void, started!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const checking = new Promise<void>(resolve => { started = resolve; });
  await page.route('**/auth/session', async route => {
    started(); await held;
    if (outcome === 'expired' || outcome === 'unavailable') {
      await route.fulfill({ status: outcome === 'expired' ? 401 : 503, contentType: 'application/json', body: '{"detail":"Synthetic rejection"}' }); return;
    }
    if (outcome === 'different-account') {
      const now = Date.now();
      await route.fulfill({ json: { account_id: 'b0000000-0000-4000-8000-000000000002', created_at: new Date(now).toISOString(), expires_at: new Date(now + 14 * 86400_000).toISOString() } }); return;
    }
    await route.fallback();
  });
  await page.evaluate(() => {
    const originalRead = FileReader.prototype.readAsArrayBuffer;
    FileReader.prototype.readAsArrayBuffer = function (blob: Blob) {
      this.addEventListener('load', () => { (window as any).pdfReadComplete = true; });
      return originalRead.call(this, blob);
    };
  });
  const returnToPage = () => page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  if (order === 'visibility-first') { await returnToPage(); await checking; }
  // Native pickers can deliver change while the page is revalidating; disabled
  // protects new clicks but does not cancel the already-open picker result.
  await page.getByLabel('Velg tekst-PDF', { exact: true }).setInputFiles(syntheticPdf);
  await expect.poll(() => page.evaluate(() => (window as any).pdfReadComplete)).toBe(true);
  if (order === 'selection-first') { await returnToPage(); await checking; }
  expect(state.apiCalls).not.toContain('POST /imports/pdf');
  if (outcome === 'cancel') {
    await page.getByRole('button', { name: 'Avbryt import', exact: true, includeHidden: true }).evaluate((button: HTMLButtonElement) => button.click());
    // Cancellation settles before the held session response is released.
    await expect(page.getByLabel('Velg tekst-PDF', { exact: true })).toHaveValue('', { timeout: 1000 });
  }
  if (outcome === 'logout') await page.evaluate(() => {
    const channel = new BroadcastChannel('private-access-security');
    channel.postMessage('logout-pending'); channel.close();
  });
  if (outcome === 'logout') await expect(page.getByRole('status', { name: 'Tilgangsstatus' })).toContainText('Privat innhold er låst');
  release();
  if (outcome === 'restored') {
    await expect.poll(() => state.importedBytes).toEqual([...syntheticPdf.buffer]);
    await expect(page.getByRole('button', { name: 'Rett eller legg til opplysninger', exact: true })).toBeVisible();
    await page.getByText('Vis alle kildefakta fra PDF', { exact: true }).click();
    const rows = page.getByRole('region', { name: 'Kildefakta fra PDF', exact: true }).locator(':scope > ol > li');
    await expect(rows).toHaveCount(syntheticImport.activities.length);
    await page.getByRole('button', { name: 'Rett eller legg til opplysninger', exact: true }).click();
    await expect(page.getByLabel('Aktivitetstype', { exact: true })).toHaveCount(syntheticImport.activities.length);
    expect(state.apiCalls).not.toContain('POST /drafts');
  } else {
    await page.waitForLoadState('networkidle');
    expect(state.apiCalls).not.toContain('POST /imports/pdf');
    expect(state.apiCalls).not.toContain('POST /drafts');
    await expect(page.getByRole('button', { name: 'Rett eller legg til opplysninger', exact: true })).toHaveCount(0);
  }
});

for (const failure of ['invalid-json', 'network', 'body-timeout'] as const) test(`PDF ${failure} is distinct from parser rejection`, async ({ page, baseURL }) => {
  const state = await fixture(page, baseURL);
  const navigation = page.getByRole('combobox', { name: 'Side i arbeidsrommet' });
  const bus = page.getByLabel('Buss/vogn', { exact: true });
  await navigation.selectOption('editor');
  await bus.fill('Ulagret buss');
  await page.getByRole('combobox', { name: 'Side i arbeidsrommet' }).selectOption('upload');
  if (failure === 'body-timeout') {
    await page.evaluate(() => {
      const originalFetch = window.fetch;
      window.fetch = async (input, init) => {
        const response = await originalFetch(input, init);
        if (String(input).endsWith('/imports/pdf')) response.json = async () => { throw new DOMException('Synthetic body timeout', 'TimeoutError'); };
        return response;
      };
    });
  }
  await page.route('**/imports/pdf', route => failure === 'network' ? route.abort() : route.fulfill({ status: 200, contentType: 'application/json', body: '{' }));
  const picker = page.getByLabel('Velg tekst-PDF', { exact: true });
  await picker.setInputFiles(syntheticPdf);
  await expect(page.getByText(failure === 'network' ? 'Opplastingen kunne ikke fullføres.' : failure === 'body-timeout' ? 'Opplastingen eller tolkingen tok for lang tid.' : 'Serveren returnerte et svar som ikke kunne brukes.', { exact: false })).toBeVisible();
  await expect(picker).toHaveValue('');
  await expect(page.getByRole('heading', { name: 'Importsammendrag' })).toHaveCount(0);
  await navigation.selectOption('editor');
  await expect(bus).toHaveValue('Ulagret buss');
  expect(state.apiCalls).not.toContain('POST /drafts');
  expect(state.unexpected).toEqual([]);
});

test('session suspension hides private input and restores the same unsaved proposal', async ({ page, baseURL }) => {
  const state = await fixture(page, baseURL);
  await page.getByRole('combobox', { name: 'Side i arbeidsrommet' }).selectOption('editor');
  await page.getByLabel('Vognløp', { exact: true }).fill('FIKTIV-BROWSER-RETAINED');
  state.available = false;
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('button', { name: 'Kontroller tilgang igjen', exact: true })).toBeVisible();
  await expect(page.getByLabel('Vognløp', { exact: true })).toBeHidden();
  state.available = true;
  await page.getByRole('button', { name: 'Kontroller tilgang igjen', exact: true }).click();
  await expect(page.getByLabel('Vognløp', { exact: true })).toHaveValue('FIKTIV-BROWSER-RETAINED');
  expect(state.unexpected).toEqual([]);
});

test('main server-clock expiry remains enforced with the relative tablet API', async ({ page, baseURL }) => {
  const state = await fixture(page, baseURL);
  state.serverTime = Date.now() + 15 * 86400_000;
  await page.getByRole('button', { name: 'Oppdater listen', exact: true }).click();
  await expect(page.getByLabel('Brukernavn', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Mine utkast', exact: true })).toBeHidden();
  await expect(page.getByRole('status', { name: 'Tilgangsstatus' })).toContainText('utløpt');
  expect(state.unexpected).toEqual([]);
});


test('actual dedicated tablet entry changes theme and preserves only preference across reload and logout', async ({ page, baseURL }) => {
  const state = await fixture(page, baseURL);
  const theme = page.getByRole('button', { name: 'Nattmodus', exact: true });
  await expect(theme).toHaveAttribute('aria-pressed', 'false');
  const before = await page.locator('main').evaluate(node => getComputedStyle(node).backgroundColor);
  await theme.click();
  await expect(theme).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
  expect(await page.locator('main').evaluate(node => getComputedStyle(node).backgroundColor)).not.toBe(before);
  await page.reload();
  await expect(theme).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Mine utkast', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Logg ut', exact: true }).click();
  await page.reload();
  await expect(page.getByLabel('Brukernavn', { exact: true })).toBeVisible();
  await expect(theme).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(async () => ({ local: { ...localStorage }, session: { ...sessionStorage }, databases: await indexedDB.databases(), caches: await caches.keys(), workers: (await navigator.serviceWorker.getRegistrations()).map(worker => worker.scope) }))).toEqual({ local: { 'ibe160-theme': 'night' }, session: {}, databases: [], caches: [], workers: [] });
  expect(state.unexpected).toEqual([]);
});


test('failed logout keeps private content locked through reload and settles only after retry while theme persists', async ({ page, baseURL }) => {
  const state = await fixture(page, baseURL);
  const theme = page.getByRole('button', { name: 'Nattmodus', exact: true });
  await theme.click();
  state.logoutFails = true;
  await page.getByRole('button', { name: 'Logg ut', exact: true }).click();
  const status = page.getByRole('status', { name: 'Tilgangsstatus' });
  const retry = page.getByRole('button', { name: 'Prøv utlogging igjen', exact: true });
  await expect(status).toContainText('Utlogging er ikke bekreftet');
  await expect(retry).toBeEnabled();
  expect(state.loggedIn).toBe(true); // Server session remains valid: the UI must shield it.
  expect(await page.context().cookies()).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'private_logout_pending', value: '1' })]));
  const callsBeforeReload = state.apiCalls.length;
  await page.reload();
  await expect(retry).toBeEnabled();
  await expect(status).toContainText('Privat innhold er låst');
  await expect(page.getByRole('heading', { name: 'Mine utkast', exact: true })).toBeHidden();
  await expect(page.getByLabel('Brukernavn', { exact: true })).toBeHidden();
  await expect(theme).toHaveAttribute('aria-pressed', 'true');
  expect(state.apiCalls.slice(callsBeforeReload)).toEqual(['GET /auth/csrf', 'POST /auth/logout']);
  state.logoutFails = false;
  await retry.click();
  await expect(status).toHaveText('Du er logget ut.');
  expect(state.loggedIn).toBe(false);
  expect((await page.context().cookies()).some(cookie => cookie.name === 'private_logout_pending')).toBe(false);
  await page.reload();
  await expect(page.getByLabel('Brukernavn', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Mine utkast', exact: true })).toBeHidden();
  await expect(theme).toHaveAttribute('aria-pressed', 'true');
  expect(state.unexpected).toEqual([]);
});

test('the same workspace selector shows active plans and historical shifts separately', async ({ page, baseURL }) => {
  const summary = {
    source_draft_id: 'a0000000-0000-4000-8000-000000000010',
    source_revision: 1,
    expires_at: new Date(Date.now() + 86400_000).toISOString(),
  };
  await page.setViewportSize({width: 390, height: 844});
  await fixture(page, baseURL, [
    {...summary, id: 'a0000000-0000-4000-8000-000000000011', service_date: '2031-01-02', state: 'confirmed'},
    {...summary, id: 'a0000000-0000-4000-8000-000000000012', service_date: '2031-01-03', state: 'ended'},
  ]);
  const navigation = page.getByRole('combobox', {name: 'Side i arbeidsrommet'});
  const active = page.getByRole('button', {name: /Åpne plan 2031-01-02/});
  const historical = page.getByRole('button', {name: /Åpne plan 2031-01-03/});
  await expect(active).toBeVisible();
  await expect(historical).toHaveCount(0);
  await expect(navigation.locator('option').nth(4)).toHaveText('Historikk');
  await navigation.focus();
  await page.keyboard.press('End');
  await expect(navigation).toHaveValue('history');
  await expect(historical).toBeVisible();
  await expect(active).toHaveCount(0);
  await page.setViewportSize({width: 1366, height: 900});
  await expect(navigation).toBeVisible();
  await expect(navigation).toHaveValue('history');
});

test('six planned activities remain independent of the selected trip across midnight and reopening', async ({page, baseURL}) => {
  const workday_id = 'a0000000-0000-4000-8000-000000000040';
  const expires_at = '2031-01-08T00:40:00+01:00';
  const source_draft_id = 'a0000000-0000-4000-8000-000000000041';
  const started_at = '2031-01-02T22:00:00+01:00';
  const rows = [
    ['Sign-on', '02T22:00', '02T22:10'],
    ['trip', '02T22:10', '02T23:10'],
    ['Instruktør', '02T23:10', '02T23:50'],
    ['trip', '02T23:50', '03T00:20'],
    ['deadhead', '03T00:20', '03T00:35'],
    ['Sign-off', '03T00:35', '03T00:40'],
  ];
  const activities = rows.map(([type, start, end], index) => ({
    id: 'a0000000-0000-4000-8000-00000000005' + index, type, start: '2031-01-' + start + '+01:00',
    end: '2031-01-' + end + '+01:00', raw_code: type, source_start: null, source_end: null,
    from_place: null, to_place: null, trip: type === 'trip' ? String(10 + index) : null,
    line: type === 'trip' ? '20' : null,
    direction: type === 'trip' ? (index === 1 ? 'Utgående' : 'Inngående') : null,
    uncertainty: null, provenance: null,
  }));
  const plan = {
    id: workday_id, source_draft_id, source_revision: 1, state: 'confirmed', confirmed_at: started_at,
    final_end: activities[5].end, expires_at, acknowledgements: [], classifications: {}, unknowns: [],
    draft: {service_date: '2031-01-02', vehicle_duty: null, realtime_duty: null, physical_bus: '0007', activities},
  };
  const lifecycle = {workday_id, started_at, expires_at, ended_at: null, state: 'active', revision: 1};
  const bus = {workday_id, expires_at, revision: 1, physical_bus: '0007'};
  const outcomes = {workday_id, expires_at, revision: 0, outcomes: activities.map(item => ({activity_id: item.id, outcome: 'unregistered'}))};
  await fixture(page, baseURL, [{id: workday_id, source_draft_id, source_revision: 1, service_date: plan.draft.service_date, state: 'active', expires_at}]);
  const path = '/private-api/workdays/' + workday_id;
  const unexpectedWrites: string[] = [];
  const selection = {workday_id, expires_at, revision: 0, activity_id: null as string | null};
  const logged: string[] = [];
  await page.route('**' + path + '**', async route => {
    const resource = new URL(route.request().url()).pathname.slice(path.length);
    const method = route.request().method();
    if (method === 'POST' && resource === '/outcome') {
      const body = route.request().postDataJSON();
      logged.push(body.activity_id);
      outcomes.revision++;
      const target = outcomes.outcomes.find(item => item.activity_id === body.activity_id)!;
      target.outcome = body.outcome;
      return route.fulfill({json: {operation_id: body.operation_id, result: outcomes}});
    }
    if (method === 'POST' && resource === '/selection') {
      const body = route.request().postDataJSON();
      expect(body.expected_revision).toBe(selection.revision);
      expect(activities.some(item => item.id === body.activity_id)).toBe(true);
      selection.activity_id = body.activity_id;
      selection.revision++;
      return route.fulfill({json: {operation_id: body.operation_id, result: selection}});
    }
    if (method !== 'GET') unexpectedWrites.push(resource);
    const reads: Record<string, object> = {
      '': plan, '/selection': selection, '/recap': {plan, lifecycle, bus, outcomes}, '/lifecycle': lifecycle, '/physical-bus': bus,
      '/driving-trip': {workday_id, trip: {activity_id: activities[1].id, selection_revision: 1, active: true}},
    };
    return reads[resource] ? route.fulfill({json: reads[resource]}) : route.fallback();
  });

  const open = page.getByRole('button', {name: /Åpne plan 2031-01-02/});
  const planned = page.getByRole('button', {name: /Vis planlagte aktiviteter/});
  const section = page.getByRole('region', {name: 'Åpnet aktivitet'});
  const picker = page.getByRole('combobox', {name: 'Åpne aktivitet'});
  await open.click();
  await planned.click();
  await expect(picker.locator('option')).toHaveCount(7);
  await expect(page.getByText(/^Aktiv kjøring:.*Utgående/)).toBeVisible();
  await picker.selectOption(activities[0].id);
  for (let index = 0; index < activities.length; index++) {
    await expect(section).toHaveAttribute('data-selected-activity-id', activities[index].id);
    if (index + 1 < activities.length) await section.getByRole('button', {name: 'Neste aktivitet'}).click();
  }
  for (let index = activities.length - 1; index >= 0; index--) {
    await expect(section).toHaveAttribute('data-selected-activity-id', activities[index].id);
    if (index > 0) await section.getByRole('button', {name: 'Forrige aktivitet'}).click();
  }
  await picker.selectOption(activities[3].id);
  await expect(section.getByText(/Inngående/)).toBeVisible();
  await expect(page.getByText(/^Aktiv kjøring:.*Utgående/)).toBeVisible();
  expect(logged).toEqual([]);
  await section.getByLabel('Manuell aktivitetsstatus').selectOption('skipped');
  await section.getByRole('button', {name: 'Lagre aktivitetsstatus'}).click();
  await expect(section.getByText('Lagret: Hoppet over')).toBeVisible();
  await page.getByRole('button', {name: 'Lukk planen'}).click();
  await open.click();
  await expect(picker).toHaveValue(activities[3].id);
  await expect(section.getByText('Lagret: Hoppet over')).toBeVisible();
  await expect(page.getByText(/^Aktiv kjøring:.*Utgående/)).toBeVisible();
  expect(logged).toEqual([activities[3].id]);
  expect(selection.revision).toBeGreaterThan(0);
  expect(selection.activity_id).toBe(activities[3].id);
  expect(unexpectedWrites).toEqual([]);
});
