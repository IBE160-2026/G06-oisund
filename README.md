# Bussassistent V2 for Tromsø

Bussassistenten importerer skiftplaner fra tekst-PDF og lar sjåføren kontrollere, lagre og åpne dem igjen. Etter bekreftet skiftstart viser kjørevisningen pågående aktivitet, holdeplassprogresjon, trafikkavvik for turen og gjeldende fartsgrense med forvarsel der datagrunnlaget støtter det.

## For sensor

**[Åpne prøveguiden med tre tidsvalg](docs/submission/proveguide.md)** · [Skjermbilder fra fysisk Lenovo](docs/submission/lenovo/README.md) · [Resultater for alle tolv krav](docs/submission/traceability.md)

Etter installasjon kan du følge en synlig GPS-demonstrasjon i Edge på omtrent **5 minutter**, gjennomføre et skift selv på **15 minutter** eller prøve avvik, signalbortfall og fartsvarsler på **30 minutter**. Guiden har manuelle steg, automatiserte prøver og valgfrie instruksjoner til en KI-assistent.

Bussassistenten er også i drift på en **privat Ubuntu-server** med tilgangsvern gjennom Cloudflare. Denne brukes til feltprøver i Tromsø. Du kjører din egen installasjon med egne data. Du trenger **ingen eksterne API-nøkler**, tilgang til feltserveren eller Cloudflare. Oppstarten lager en lokal databasenøkkel. Velg eget passord og bruk bare anonymiserte eller fiktive filer.

### Sluttkontroll 14. desember 2026

| Kontroll | Resultat |
| --- | --- |
| Akseptansekriterier for godkjent V1 | 12 av 12 bestått |
| Nettleserprøver med omprøver regnet én gang | 714 av 714 bestått, fordelt på 647 i Edge-regresjonen, 34 for nettbrettets kommunikasjon og 33 for skjerm og måling |
| Privat og fiktiv backend | Henholdsvis 953 av 953 og 19 av 19 bestått |
| Posisjon og bevegelse | 68 av 68 bestått |
| Fysisk Lenovo TB361FU i Chrome | Bestått med simulerte posisjoner og kontrollerte meldinger |
| Ren klone fra GitHub på Windows | Bestått med eksempeldata, egen konto, omstart, gjenåpning og isolert tilbakestilling av demoen |

Tallene samler nattens kjøringer på flere bygg. Den brede regresjonen gjaldt produktkoden i `678c977`. Feltserveren fikk `feb631a`. Renprøven ble gjentatt på `003ebe7` etter en presisering i [sporbarhetsmatrisen](docs/submission/traceability.md). GPS i ordinær trafikk og oppdatering av en allerede installert nettapp inngikk ikke i nattens prøve.

[Fra idé til innlevering](#fra-idé-til-innlevering) · [Sju beslutninger med KI](docs/submission/ki-styring-og-beslutninger.md) · [Testarkiv](docs/evidence/README.md) · [Kjente begrensninger](docs/submission/known-issues.md)

I [Jonas’ refleksjon om V2](docs/submission/refleksjon-v2.md) beskriver han hva han oppdaget på jobb, og hvilke deler av appen han har mest nytte av. Den personlige refleksjonsrapporten leveres separat i WISEflow.

## Kjør lokalt

Oppskriften er for Windows med Git, PowerShell 7.2 eller nyere, Node.js 24 med npm og Docker Desktop med Compose v2 og Linux-containere. Start Docker Desktop og sjekk at `docker info` viser en Linux-server. Portene 19661–19663 må være ledige ved første oppstart. GitHub-kloning, første bygg av containerne og npm-installasjonen trenger internett.

**Ny klone.** Åpne PowerShell 7 i mappen du vil legge prosjektet i.

```powershell
git clone --branch main https://github.com/IBE160-2026/G06-oisund.git bussassistent
Set-Location bussassistent
```

**Eksisterende utsjekk.** Åpne PowerShell 7 i prosjektmappen og oppdater `main`. README-prøven bruker kildekoden og oppstartsskriptet på denne grenen.

```powershell
git switch main
git pull --ff-only origin main
```

Kjør fra prosjektmappen i begge tilfeller.

```powershell
pwsh -NoProfile -File scripts/v2-local.ps1 -Mode Owner
```

Terminalen viser helseadressene etter at containerne er klare. Vent på `Open http://127.0.0.1:19661/private` og at Vite viser adressen som klar. La terminalen stå åpen. [Åpne det lokale arbeidsrommet](http://127.0.0.1:19661/private).

### Faglærerprøve med Eksempel 3

Åpne en **andre PowerShell 7-terminal** i repoets rot mens appen kjører. Last det lokale januargrunnlaget og opprett en prøvebruker én gang. Skriv et lokalt passord på minst 12 tegn når terminalen ber om det.

```powershell
docker compose -p ibe160-v2-owner -f compose.v2.yaml exec private-api python -m app.example_route_catalogue
docker compose -p ibe160-v2-owner -f compose.v2.yaml exec private-api python -m app.manage provision v2-teacher-trial
```

1. Åpne [det lokale arbeidsrommet](http://127.0.0.1:19661/private) og logg inn som `v2-teacher-trial`. Velg [Eksempel-3-anonymisert.pdf](Eksempelfiler/Eksempel-3-anonymisert.pdf) under **Velg tekst-PDF**.
2. Importen skal vise 11. januar 2030, seks aktiviteter og to rutetreff. Linje 28, tur 1010, går 07.25–08.09 fra Solligården til Hamna skole øst og viser **Inngående · Hamna via sentrum**. Linje 28, tur 1023, går 08.09–08.59 fra Hamna skole øst til Solligården og viser **Utgående · Solligården via sentrum**.
3. Velg **Alt stemmer – lagre og fortsett**. Kontroller de samme rutene i den lagrede versjonen. Velg **Bekreft gjennomgått plan**. Begge rutene har entydige treff.
4. I **Dagen din** fyller du inn **Fysisk buss**, for eksempel `1270`, og velger **Lagre fysisk buss**. Velg **Start skift** og **Bekreft skiftstart**. Faktisk skiftstart registreres hos den lokale serveren.
5. Første kjøreetappe er tomkjøring fra Garasje Gimle til Solligården kl. 06.59. Velg **Åpne tur**, og velg **Avslutt tur** når du har kommet fram. Deretter viser kjørevisningen linje 28 fra Solligården kl. 07.25. Velg **Klar på første stopp**. De neste to stoppene i den lokale demonstrasjonsruta er Forsvarsmuseet og Durmålselva. **Til Dagen din** og **Gjenoppta kjøring** lar deg bytte visning mens skiftet fortsetter.

Åpne **Vis planlagte aktiviteter** og velg en annen rad. Vent på lagringsbekreftelsen og last inn siden på nytt. Kontroller valget på den samme planen. Dette valget fullfører ingen aktivitet og bytter ikke aktiv kjøretur. Avsluttede skift og utløpte eller manuelt avsluttede avvik finner du under **Historikk** i sidemenyen innen lagringsfristen.

Konto, PDF og lagring kjører på din egen PC. For synlig kjøreprøve med styrt nettleserklokke og sammenhengende simulert GPS, kjør denne kommandoen fra repoets rot mens appen kjører. Prøven bruker Microsoft Edge på Windows.

```powershell
npm --prefix frontend run demo:desktop
```

Logg inn i vinduet som åpnes. Prøven laster opp Eksempel 3, kontrollerer to treff, godkjenner, registrerer buss og starter skiftet. Den bekrefter Solligården, simulerer avgangen og følger automatisk progresjonen til Forsvarsmuseet og Durmålselva. Simuleringen er merket i vinduet. Vent omtrent ett minutt fra skiftstart. Terminalen viser de observerte treffene og stoppene. Lukk vinduet når du er ferdig. Bruk en ny lokal prøvekonto ved gjentakelse, siden skiftet kan åpnes automatisk igjen. Med annen lokal port kan du legge til `-- http://127.0.0.1:19711`.

Vil du også prøve GPS-bortfall, frakobling og fartsvarsel? [Prøveguiden](docs/submission/proveguide.md) har egne kommandoer og valgfrie KI-instruksjoner. Den bruker egne porter og et eget prosjekt. Velg én oppskrift fra start.

Eksempel 1–8 har 57 passasjerturer. Eksempel 9 viser åtte aktiviteter og null passasjerturer. [Fasit, kilder og plattformbegrensninger](Eksempelfiler/README.md#lokalt-rutegrunnlag-for-faglærer).

**Testskift A–E** og [fasiten](Eksempelfiler/Fasit-testskift.json) er fiktive import- og valideringsprøver. De har ingen tilhørende avganger for rutebasert kjørevisning.

### Stopp og åpne skiftet igjen

Trykk Ctrl+C i den første terminalen for å stoppe nettvisningen. Kjør deretter stoppkommandoen fra prosjektmappen.

```powershell
pwsh -NoProfile -File scripts/v2-local.ps1 -Mode Owner -Stop
```

Start igjen med `pwsh -NoProfile -File scripts/v2-local.ps1 -Mode Owner`. Logg inn med samme konto og åpne det samme utkastet under **Mine utkast**. Stopp bevarer Docker-volumene og den lokalt opprettede databasenøkkelen i `.private-runtime`. Bruk samme prosjektmappe ved ny oppstart. Utkast utløper sju dager etter opprettelse. Oppstartsskriptet kjører npm-installasjon ved hver oppstart. Et nytt bygg kan hente avhengigheter eller containerbilder.

Hvis siden ikke åpner, sjekk at Vite fortsatt kjører og at [privat API](http://127.0.0.1:19663/health) svarer. Bruk `docker compose -p ibe160-v2-owner -f compose.v2.yaml ps` fra prosjektmappen for å se tjenestestatus.

### Kjør prøven ved siden av et eksisterende miljø

Bruk en ren, separat utsjekk for å starte med en tom database og uten tidligere nedlastede data. Velg et ubrukt Compose-prosjektnavn, tre sammenhengende ledige loopback-porter og et subnett som ikke overlapper eksisterende Docker-nettverk. Eksempel:

```powershell
$prove = @('-Mode', 'Owner', '-ProjectName', 'ibe160-v210-faglaerer', '-UiPort', '19711', '-Subnet', '10.253.240.0/28')
pwsh -NoProfile -File scripts/v2-local.ps1 @prove
```

Åpne `http://127.0.0.1:19711/private`. Bruk `ibe160-v210-faglaerer` som prosjektnavn i kataloglastingen, kontokommandoen, tjenestestatus og de valgfrie importene. Start desktopprøven med den lokale adressen som argument. Helseadressene bruker port 19712 og 19713. Bruk samme utsjekk og de samme argumentene for å starte igjen, og legg til `-Stop` for å stoppe. Det nye prosjektnavnet gir egne Docker-volumer, eget nettverk og egen databasenøkkelfil.

## Automatiske kontroller

Kjør fra repoets rot i den andre terminalen etter oppstart. Bytt prosjektnavnet i Docker-kommandoen hvis du bruker alternativ oppstart. Dette utvalget prøver bevegelse, holdeplassprogresjon, fartsgrenser, PDF mot fasit og avviksregler uten å endre skift. Oppstartsskriptet kjører også TypeScript-kontroll og produksjonsbygg.

```powershell
npm --prefix frontend run test:v2-motion
docker compose -p ibe160-v2-owner -f compose.v2.yaml exec -T private-api python -m pytest -q tests/test_pdf_import.py tests/test_automatic_notice_rules.py
```

Forvent null feil. Kjør øvrige integrasjonsprøver med egne testvolumer og syntetiske kontoer. Bruk aldri et eksisterende arbeidsmiljø til disse prøvene.

## Datagrunnlag lokalt

Eksempelkatalogen følger med prosjektet. Den lokale demonstrasjonen av linje 28 trenger ingen direkteoppslag hos dataleverandørene. Ferske eksterne data forutsetter nettilgang fra API-containeren og tilgjengelige kilder. Entur (NeTEx, NSR og SIRI-SX) og NVDB bruker klientidentifikasjon. MET Norway leverer vær for Tromsø via Locationforecast med identifiserende User-Agent og mellomlagring. Klientidentifikasjonen følger koden. I Owner-modus er automatisk avviksinnhenting aktivert både på 19661 og alternative porter som 19711. Testmodus slår den av. Kontroller kilde og tidspunkt før du tolker et tomt resultat.

| Funksjon | Tilgjengelig lokalt |
| --- | --- |
| PDF, utkast og godkjenning | Virker med lokal konto og eksempelfil etter oppstart. |
| Ruteoppslag og holdeplassassistanse | Last det lokale eksempelgrunnlaget for januar 2030 eller importer offentlige Entur-rutetider og NSR-plattformer for den aktuelle driftsdatoen. Automatisk progresjon krever valgt tur, et eksplisitt startpunkt og god nok GPS. |
| GPS-fart | Krever posisjonstillatelse og en fersk fartsmåling fra enheten. På en stasjonær PC kan fart mangle. |
| Vegmatching og fartsgrense | Importer en NVDB-pakke for aktuell Oslo-dato. Tallfestet grense og forvarsel krever ytterligere kvalifisert kildegrunnlag. Den løpende vegdatainnhentingen og WFS-oppdateringen er prøvd i Ubuntu-feltoppsettet. |
| Automatiske avvik | Entur-innhenting krever internett. **Les trafikkavvik** ved godkjenning og skiftstart, eller **Automatiske avvik** i planen. Utløpte meldinger forsvinner fra visningen. Lesing og skiftstart krever ingen manuell kildekontroll. |

**Datagrunnlag mangler for denne linjen og driftsdatoen** betyr at det lokale ruteoppslaget svarte, men at det ikke har en katalog for valget. **Ingen planlagt avgang denne dagen** betyr at en katalog er tilgjengelig og viser null avganger.

### Valgfritt — importer Entur-data

Kjør fra prosjektmappen i den andre terminalen mens appen er startet. Velg en dato i Enturs publiserte rutetabell. Dette henter åpne NeTEx-rutetider for Troms og NSR-plattformer, og krever internett fra Docker.

```powershell
$dag = '2026-11-30'
$lokal = @('-p', 'ibe160-v2-owner', '-f', 'compose.v2.yaml')
docker compose @lokal cp deploy/ubuntu/public_route_download.py private-api:/tmp/ibe160-public-route-download.py
docker compose @lokal exec -T private-api sh -ec 'arkiv=$(mktemp); trap "rm -f $arkiv" EXIT; python /tmp/ibe160-public-route-download.py > "$arkiv"; python -m app.route_catalogue --bundle-stdin --publish --from-date "$1" --through-date "$1" < "$arkiv"' sh $dag
```

Et vellykket resultat viser avgangstall for dagens 23 linjer, inkludert 413 og 550. Åpne **Dagen din** og velg **Finn avgang i Tromsø**, velg driftsdato og linje, og trykk **Hent avganger**. I det frosne feltgrunnlaget for 30.11.2026 hadde linje 28 125 avganger, blant dem **10.05 Solligården → Hamna skole øst** med 38 stopp. Ved senere prøving bytter du til en aktuell driftsdato. Entur fjerner eldre avganger fra det løpende uttrekket. [Datakilder og feltoppskrift](docs/v2-field-trial.md).

### Valgfritt — importer veggrunnlag

Kjør fra prosjektmappen mens appen er startet. Angi dagens dato i Oslo. Kommandoen henter et arkiv fra NVDB, validerer det og importerer det i lokal database. Hentingen krever internett fra Docker.

```powershell
$vegdag = '2026-11-30' # Bytt til dagens Oslo-dato
$lokal = @('-p', 'ibe160-v2-owner', '-f', 'compose.v2.yaml')
docker compose @lokal exec -T private-api sh -ec 'mappe=$(mktemp -d); trap "rm -f $mappe/veg.zip; rmdir $mappe" EXIT; python -m app.road_area_evidence --date "$1" --output "$mappe/veg.zip"; python -m app.road_area_catalogue "$mappe/veg.zip" --publish' sh $vegdag
```

Gå til **Dagen din**. Trykk **Åpne vegområde og GPS-fart**, og trykk **Start vegmatching**. Vegmatching dekker Tromsøya, Kvaløya og fastlandet og følger posisjonen over bruene. Nettleseren kan be om posisjonstillatelse. En pakke fra NVDB alene gir veggrunnlag for Tromsøya, Kvaløya og fastlandet, med **Ukjent** fartsgrense der bekreftelse mangler. [Krav til skilt, reguleringer og forvarsel](docs/v2-field-trial.md#oppdatering-og-tilbakeføring).

[Tidligere README-prøve på Windows 27.11.2026](docs/evidence/v2-readme-windows-20261127.md).

## Fra idé til innlevering

| Fase | Hva endret seg? |
| --- | --- |
| Idé og avgrensning | Jonas ville samle skift, stopp og avvik for sjåføren. Etter tilbakemelding fra faglærer ble [den første planen](_bmad-output/planning-artifacts/archive/pre-scope-02-2026-10-19/README.md) redusert fra 80 til 20 stories. GPS ble utsatt. |
| V1 · 29. oktober | Jonas [godkjente V1-grunnlaget](docs/evidence/v1-acceptance-2026-10-29.md) med PDF-import, gjennomgang, lagring og manuell oppfølging. [Kravrevisjonen](_bmad-output/planning-artifacts/prds/prd-IBE160-2026-09-21/prd-revised-v1.0.1.md) kom etter godkjenningen, 15. november. |
| V2 · november | [V2-arbeidet](docs/v2-handoff.md) tok opp igjen posisjon og stoppfølging, utvidet rutegrunnlaget og la til automatiske avvik og fartsgrenser. |
| Feltprøver · desember | [Observasjoner fra Tromsø](docs/feltlogg-2026-12-01.md) førte til nye prøver av blant annet gjenåpning og stoppvalg. [Se hva Jonas korrigerte underveis](docs/submission/ki-styring-og-beslutninger.md). |
| Innleveringskandidat · 14. desember | Funksjonsfrysen gjelder. [Sluttkontrollen](#sluttkontroll-14-desember-2026) skiller mellom bygg, enheter og simuleringer. Bruk [prøveguiden](docs/submission/proveguide.md) for å prøve kandidaten lokalt. |

## Versjoner og feltprøver

Git-taggen `v2.1.0` viser en tidligere versjon. Senere feltrettelser og sluttkontrollen på vei mot v2.1.1 identifiseres med Git-commit. Eldre rapporter med 21 linjer beskriver katalogen før 413 og 550 ble lagt til.

v2.0.1 ble rullet ut på Ubuntu som testkandidat uten egen tag eller GitHub Release. Plattformrettelsen er videreført i v2.1.0-kandidaten. Den automatiserte katalogkontrollen kvalifiserte 7 280 tidligere uavklarte stoppforekomster på sju plattformer. Tidligere kvalifiserte forekomster beholdt riktig plattform og koordinater. Velg og lagre en allerede lagret avgang på nytt for å bruke den nye plattformkoblingen. Den automatiserte plattformkontrollen alene dokumenterer ikke fysisk GPS på bussen. [Testrapport og feltoppskrift](docs/v2-field-trial.md#holdeplassprogresjon-i-feltkatalogen).

## Finn frem i prosjektet

| Sted | Innhold |
| --- | --- |
| `frontend/src` og `frontend/tests` | React-visninger, TypeScript-logikk og nettleserprøver |
| `backend/app`, `backend/migrations` og `backend/tests` | FastAPI, databaseregler, migreringer og automatiske prøver |
| `scripts` og `compose.v2.yaml` | Lokal oppstart og isolasjon. Owner-oppskriften over trenger ingen manuelt opprettet `.env`-fil. |
| `_bmad-output` | [Produktbrief](_bmad-output/planning-artifacts/briefs/brief-IBE160-2026-09-21/product-brief.md), [faglærerens PRD-vurdering](_bmad-output/planning-artifacts/prds/prd-IBE160-2026-09-21/tilbakemelding-prd.md), plan og storyer |
| `docs` og `.logs` | [Utviklingslogg](docs/development-log.md), [sesjonslogger](.logs/jonas-oisund/issues.md) og [testarkiv med resultater og indekser](docs/evidence/README.md). |

## Innlevering og dokumentasjon

- [Historisk V1-leveranse](docs/submission/README.md)
- [Revidert PRD etter faglærerens tilbakemelding](_bmad-output/planning-artifacts/prds/prd-IBE160-2026-09-21/prd-revised-v1.0.1.md) og [arkitektur](_bmad-output/planning-artifacts/architecture/README.md)
- [V1-akseptansebevis](docs/evidence/v1-acceptance-2026-10-29.md), [V2-testbevis](docs/v2-handoff.md) og [Android-prøver](docs/v2-android-test-handoff.md)
- [Ubuntu-drift, backup og gjenoppretting](docs/ubuntu-server.md) og [O6-etterkontroll](docs/evidence/o6-kernel-44-20261127.md)

Jonas Øisund · IBE160 Programmering med KI · Høgskolen i Molde · høsten 2026
