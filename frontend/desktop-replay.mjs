import { chromium, expect } from '@playwright/test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const extended = process.argv.includes('--utvidet');
const address = new URL(process.argv.slice(2).find(arg => arg !== '--utvidet') ?? 'http://127.0.0.1:19661');
if (address.protocol !== 'http:' || address.hostname !== '127.0.0.1') {
  throw new Error('Desktopprøven må kjøres i det lokale arbeidsrommet på 127.0.0.1.');
}

const pdfName = 'Eksempel-3-anonymisert.pdf';
const expected = [
  ['28', '1010', 'Inngående', 'Hamna via sentrum'],
  ['28', '1023', 'Utgående', 'Solligården via sentrum'],
];
const names = ['Solligården', 'Forsvarsmuseet', 'Durmålselva'];
const browser = await chromium.launch({ headless: false, channel: process.platform === 'win32' ? 'msedge' : undefined });
let stage = 'innlogging';
let observedTrips = [];
const observedStops = [];
const observedPhases = new Set();
try {
  const page = await browser.newPage({ viewport: { width: 1320, height: 850 } });
  await page.clock.install();
  await page.addInitScript(() => {
    const watchers = new Map();
    let next = 0;
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      watchPosition(success, error) { const id = ++next; watchers.set(id, {success, error}); return id; },
      clearWatch(id) { watchers.delete(id); },
    } });
    window.desktopReplay = {
      watchers: () => watchers.size,
      fail() {
        for (const watcher of watchers.values()) watcher.error?.({code: 2, message: 'Simulert GPS-bortfall'});
      },
      fix(latitude, longitude, speed) {
        const coords = {latitude, longitude, accuracy: 5, speed, heading: null};
        for (const {success} of watchers.values()) success({timestamp: Date.now(), coords});
      },
    };
    document.addEventListener('DOMContentLoaded', () => {
      document.title = 'Lokal simulering · Bussassistent';
      const label = document.createElement('div');
      label.textContent = 'LOKAL SIMULERING · GPS OG KLOKKE';
      label.style.cssText = 'position:fixed;bottom:2px;left:50%;transform:translateX(-50%);z-index:999;padding:4px 10px;border-radius:4px;background:#262823;color:#fff;font:600 12px system-ui;pointer-events:none';
      document.body.append(label);
    });
  });
  await page.goto(new URL('/private', address).href);
  console.log('Lokal simulering. Logg inn i nettleservinduet med prøvekontoen.');
  if (process.env.BUSS_DEMO_USER && process.env.BUSS_DEMO_PASSWORD) {
    await page.getByLabel('Brukernavn').fill(process.env.BUSS_DEMO_USER);
    await page.getByLabel('Passord', {exact:true}).fill(process.env.BUSS_DEMO_PASSWORD);
    await page.getByRole('button', {name:'Logg inn', exact:true}).click();
  }
  const input = page.getByLabel('Velg tekst-PDF');
  await input.waitFor({timeout: 300_000});
  stage = 'PDF-opplasting og rutetreff';
  await input.setInputFiles(fileURLToPath(new URL('../Eksempelfiler/' + pdfName, import.meta.url)));
  const matches = page.getByRole('list', {name:'Entur-treff for passasjerturer'}).getByRole('listitem');
  await expect(matches).toHaveCount(2, {timeout:30_000});
  observedTrips = await matches.allTextContents();
  for (let i = 0; i < expected.length; i++) {
    const [line, trip, direction, destination] = expected[i];
    await expect(matches.nth(i)).toContainText('linje ' + line + ' · tur ' + trip + ' · ' + direction + ' · ' + destination);
  }

  stage = 'godkjenning';
  const button = name => page.getByRole('button', {name, exact:true});
  if (extended) {
    await button('Rett eller legg til opplysninger').click();
    await page.getByLabel('Vognløp', {exact:true}).fill('EK3-korrigert');
    await button('Lagre utkast').click();
    await button('Gjennomgå lagret utkast').click();
  } else {
    await button('Alt stemmer – lagre og fortsett').click();
  }
  const approval = page.getByRole('region', {name:'Gjennomgått versjon'});
  await expect(approval).toContainText('Hamna via sentrum', {timeout:20_000});
  await expect(approval).toContainText('Solligården via sentrum');
  await expect(approval.getByRole('checkbox')).toHaveCount(0);
  await approval.getByRole('button', {name:'Bekreft gjennomgått plan'}).click();

  if (extended) {
    stage = 'manuelt avvik';
    await button('Manuelt vedlikeholdte avvik').click();
    await button('Registrer avvik').click();
    await page.getByLabel('Tittel', {exact:true}).fill('Prøve ved Solligården');
    await page.getByLabel('Linjer fra kilden (kommaseparert)').fill('28');
    await page.getByLabel('Detaljert forklaring').fill('Fiktiv melding fra lokalt prøveskift.');
    await page.getByLabel('Kildebeskrivelse').fill('Manuell test');
    await page.getByLabel('Gyldig tildato', {exact:true}).fill('2030-01-11');
    await button('Lagre avvik').click();
    const item = page.locator('.notice-list details').filter({hasText:'Prøve ved Solligården'}).first();
    await expect(item).toBeVisible();
    if (!await item.evaluate(el => el.open)) await item.locator('summary').click();
    await expect(item).toContainText('Fiktiv melding');
    console.log('Manuelt avvik på linje 28 lagret og åpnet.');
    await button('Tilbake til dagen').click();
  }
  stage = 'fysisk buss og skiftstart';
  await page.getByRole('textbox', {name:'Fysisk buss', exact:true}).fill('1270');
  await page.getByRole('button', {name:'Lagre fysisk buss', exact:true}).click();
  await page.getByRole('button', {name:'Start skift', exact:true}).click();
  await page.getByRole('button', {name:'Bekreft skiftstart', exact:true}).click();

  const drive = page.getByRole('main', {name:'Kjørevisning', exact:true});
  stage = 'tomkjøring fra Garasje Gimle til Solligården';
  await expect(drive).toContainText('Garasje Gimle');
  await drive.getByRole('button', {name:'Åpne tur', exact:true}).click();
  const projected = page.waitForResponse(response => response.url().includes('/position-coordinates/'), {timeout:30_000});
  await drive.getByRole('button', {name:'Avslutt tur', exact:true}).click();

  stage = 'første plattform';
  const ready = drive.getByRole('button', {name:'Klar på første stopp', exact:true});
  const projectionResponse = await projected;
  const projection = await projectionResponse.json();
  const route = projection.calls.slice(0, 3);
  if (JSON.stringify(route.map(call => call.name)) !== JSON.stringify(names) || route.some(call => !call.coordinates)) {
    throw new Error('Uventet stopprekkefølge eller manglende plattformkoordinater.');
  }
  await ready.click();
  const focusedStop = drive.locator('.focus-stop');
  await expect(drive).toContainText('Tur 1010');
  await expect(focusedStop).toContainText(names[0]);
  observedStops.push(await focusedStop.innerText());
  await expect.poll(() => page.evaluate(() => window.desktopReplay.watchers())).toBeGreaterThan(0);
  const sample = (latitude, longitude, speed) => page.evaluate(
    ({latitude, longitude, speed}) => window.desktopReplay.fix(latitude, longitude, speed), {latitude, longitude, speed});
  const begin = route[0].coordinates;
  for (let second = 0; second < 21; second++) {
    await sample(begin.latitude, begin.longitude, 0);
    await wait(1000);
  }
  stage = 'avgang fra Solligården';
  let firstDeparture = false;
  const drivePhase = drive.getByRole('list', {name:'Holdeplassprogresjon'});
  for (let i = 1; i < route.length; i++) {
    const a = route[i-1].coordinates, b = route[i].coordinates;
    const distance = Math.hypot((b.latitude-a.latitude)*111195,
      (b.longitude-a.longitude)*111195*Math.cos(a.latitude*Math.PI/180));
    const steps = Math.max(9, Math.ceil(distance/18));
    for (let step = 1; step <= steps; step++) {
      const f = step/steps;
      await wait(1050);
      await sample(a.latitude + (b.latitude-a.latitude)*f, a.longitude + (b.longitude-a.longitude)*f, distance/steps);
      const phase = await drivePhase.getAttribute('data-phase');
      if (extended && step === 5) {
        const kmh = Math.round(distance / steps * 3.6);
        await expect(drive.getByLabel('Egen GPS-fart')).toHaveText('GPS-fart ' + kmh + ' km/t');
        console.log('Simulert egen fart bekreftet på skjermen:', kmh, 'km/t.');
      }
      observedPhases.add(phase);
      if (i === 1 && phase === 'moving') firstDeparture = true;
    }
    if (i === 1 && !firstDeparture) throw Error('Avgang fra Solligården ble ikke observert.');
    stage = 'automatisk progresjon til ' + names[i];
    await expect(drivePhase).toHaveAttribute('data-phase', 'here');
    await expect(focusedStop).toContainText(names[i]);
    observedStops.push(await focusedStop.innerText());
  }
  if (extended) {
    stage = 'GPS-bortfall og ny posisjon';
    const id = await drive.getAttribute('data-activity-id');
    expect(id).toBeTruthy();
    const here = route[2].coordinates;
    await page.evaluate(() => window.desktopReplay.fail());
    await expect(focusedStop).toContainText('Sist registrert', {timeout: 20000});
    await expect(focusedStop).toContainText(names[2]);
    console.log('GPS borte. Sist registrert ved Durmålselva.');
    await wait(3000);
    const fix = () => sample(here.latitude, here.longitude, 0);
    for (let i = 0; i < 5; i++) { await fix(); await wait(1050); }
    await expect(focusedStop).toContainText('Her nå');
    console.log('GPS tilbake. Her nå ved Durmålselva.');
    stage = 'nettbrudd';
    const warning = drive.getByRole('status').filter({hasText:'Ingen forbindelse'});
    await page.context().setOffline(true);
    try {
      await expect(warning).toBeVisible();
      await expect(focusedStop).toContainText(names[2]);
      await expect(drive).toHaveAttribute('data-activity-id', id);
      console.log('Frakoblet. Advarsel synlig på samme tur og stopp.');
      for (let i = 0; i < 4; i++) { await fix(); await wait(1050); }
    } finally {
      await page.context().setOffline(false);
    }
    await expect(warning).toHaveCount(0, {timeout: 15000});
    await expect(drive).toHaveAttribute('data-activity-id', id);
    await expect(focusedStop).toContainText(names[2]);
    console.log('Tilkoblet. Samme tur og stopp.');
    stage = 'skiftavslutning';
    await button('Til Dagen din').click();
    await button('Avslutt skift').click();
    await button('Bekreft avslutning').click();
    await expect(page.getByRole('region', {name:'Oppsummering av skift'})).toBeVisible();
    await wait(2200);
    await button('Til forberedelse og planlisten').click();
    await page.getByRole('combobox', {name:'Side i arbeidsrommet'}).selectOption('history');
    await expect(button(/Åpne plan 2030-01-11/).first()).toBeVisible();
    console.log('Oppsummering vist og skift funnet i Historikk.');
  }
  console.log(JSON.stringify({pdf:pdfName, forventede_treff:expected, faktiske_treff:observedTrips,
    avgang_fra:names[0], forventede_stopp:names, viste_stopp:observedStops}, null, 2));
  console.log('Prøven bestod. Lukk nettleservinduet for å avslutte.');
  if (process.env.BUSS_DEMO_EXIT !== '1') await page.waitForEvent('close', {timeout:0});
} catch (error) {
  console.error(JSON.stringify({pdf:pdfName, forventede_treff:expected, faktiske_treff:observedTrips,
    forventede_stopp:names, viste_stopp:observedStops, posisjonsstatus:[...observedPhases], feiltrinn:stage}, null, 2));
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await browser.close();
}
