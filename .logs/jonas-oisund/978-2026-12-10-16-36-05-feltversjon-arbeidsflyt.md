# Feltversjon for neste prøve

## 2026-12-10 kl. 16:36 - Jonas Øisund

### Oppgave

Gjør feltversjonen klar til neste prøve. Avklar bygg og feltgren, følg opp siste feltlogg, gjeninnfør aktivitetsvalg, samordne skiftavslutning og historikk, og kvalifiser mot hele PRD-en.

### Plan

- Sammenhold feltloggens utrullinger 9. desember, GitHub og lokale worktrees. Bruk godkjent V1.0.1 og SCOPE-02 som sammenligningsgrunnlag.
- Bevar det separate upushede arbeidet i `D:/IBE160/tmp/413-fartsgrense`. Bruk en isolert klone av siste dokumenterte feltbygg.
- Kjør tilgjengelige komponentprøver og forsøk isolert nettleser, PostgreSQL og lesende serverkontroll.

### Resultat

GitHub bekreftet at `codex/field-server-20261203` står på `0c1a7c77eab328414196a44125d8c2067f05b56d` og main på `775361aaf1f625d43c8febdb15b62d735d7e476a`. Driftsloggen for 9. desember dokumenterer direkte utrulling av `9305846` om formiddagen, deretter `8e5f59f`, `46c1cb6` og `e885fa21ea271cc3ed1ab5c7066724bb86b98028`. Sistnevnte rettet delingen av traséen ved Rideskolen for linje 550. Denne økten fikk avslag på SSH før en ny direkte avlesning. Den gjorde ingen serverendring.

Produktcommit `98138835213f526c5eba3067dcbf696f3f301fcd` på den lokale feltgrenen gjeninnfører aktivitetsvalg med separat aktiv tur, manuell aktivitetsstatus og oppsummering, legger historikk som femte valg i felles navigasjon, og kobler avsluttet kjøring og valgfri skiftlukking i samme databasetransaksjon. Tomkjøring teller i den ordnede planen. Kandidaten beholder første planlagte kjøring ved forsinket start, tilbyr direkte bekreftet turbytte, synliggjør begge delene av fartsvarselet og oppdaterer testturens siste bekreftede stopp i lokal visningstilstand. For aktiviteter med uavklart transporttype beholder kandidaten vanlig turavslutning uten automatisk skiftlukking. Oppdatert [feltlogg](../../docs/feltlogg-2026-12-01.md) har de fysiske retestene.

Frontendbygget `main-DoHRaJNH.js`, 68 bevegelsestester, 61 veg-/trasétester, 8 målrettede PDF-tester og 6 direkte kontroller av siste kjøreetappe bestod. Det brede PDF-forsøket var blokkert av det forventede Linux-oppsettet for fixturer og prosesser. Edge avsluttet under oppstart før nettlesertesten. Docker-motoren og en fysisk Android-enhet var utilgjengelige. Git CLI fikk DNS-feil ved lesing og dry-run av push til GitHub. Kandidaten er lokal.

| ID | Status og ny evidens |
| --- | --- |
| AC-01 | Delvis. Målrettede parserprøver bestod. Kjør full sammenligning mot godkjente anonymiserte PDF-er i ordinært testmiljø. |
| AC-02 | Åpen. Korrigering, buss/vogn og gjenåpning gjennom ekte API og database gjenstår. |
| AC-03 | Delvis. Manuelt valg og status er gjeninnført. Gjennomfør Eksempel 3, motsatt retning, midnatt og aktivitetsskifte i nettleser. |
| AC-04 | Delvis. 82 domenetester for automatisk avvikslogikk bestod. Lange pytest-ID-er ble forkortet for Windows, med uendrede testdata. Gjennomfør linje-/datofilter og visning av kildefakta. |
| AC-05 | Delvis. Eksisterende aktive kontovarsler kan åpnes fra planlegging. Gjennomfør utløp, forlengelse, tom og utilgjengelig tilstand i nettleser. |
| AC-06 | Delvis. Målrettede PDF-avvisninger bestod. Gjennomfør avbrudd og bevaring av bekreftet plan i hele flyten. |
| AC-07 | Åpen. Sjekk PostgreSQL-transaksjon, revisjon og tapt svar med dobbel forespørsel. |
| AC-08 | Delvis. Seks regler for siste kjøring er prøvd. Integrasjonsprøver for siste tur, senere rutetur og tomkjøring er lagt til og avventer PostgreSQL. Bekreftelse, avbryt og gjenåpning gjenstår i nettleser. |
| AC-09 | Åpen. Ny kandidat trenger eier-, økt-, utløps- og oppryddingsprøver. |
| AC-10 | Delvis. Produksjonsbygget bestod. Edge-oppstart blokkerte visuell, tastatur- og smalskjermprøve. Android er åpen. |
| AC-11 | Åpen. Kjør ren README mot isolert PostgreSQL og PWA. |
| AC-12 | Delvis. Sammenligningen og denne sesjonen er dokumentert. Fullfør matrisen når alle prøvene har faktisk utfall. |

### Åpne punkter

- Bekreft serverens faktiske bygg, kjør hele isolerte brukerflyten og releaseprøven, og verifiser publisert app, API, database og PWA etter utrulling.
- Kjør de fysiske retestene i feltloggen. Prioriter appbytte på linje 20, 413 ved Olavsvern, E8/Innlandsvegen, Kvaløysletta–Sandnessundbrua, Evjenvegen før og etter m2160, 550 ved Rideskolen og Android-fullskjerm/skjermhold.
- Kontroller produksjonens daterte vegpakke og verifiser at feilet import beholder siste kvalifiserte veggrunnlag.

### Godkjent ordlyd fra SCOPE-02

[PRD-en](../../_bmad-output/planning-artifacts/prds/prd-IBE160-2026-09-21/prd.md) innlemmer tabellen fra [SCOPE-02](../../_bmad-output/planning-artifacts/sprint-change-proposal-2026-10-19.md). [Godkjent product brief](../../_bmad-output/planning-artifacts/briefs/brief-IBE160-2026-09-21/product-brief.md) beskriver avgrensningen.

| ID | Given / expected result | Evidence |
| --- | --- | --- |
| AC-01 | For each of 3–5 checked PDFs, extract the expected activities and known fields in the right order; missing/uncertain fields are explicit. Report extraction fidelity separately from the final corrected plan. | Versioned anonymized fixtures, independent expected JSON/table and automated comparisons. Include one/two-column or multi-page layouts where available. Unsupported categories are reported, not counted as passes. |
| AC-02 | Correct an erroneous time, add an omitted break and distinguish Vogn from physical bus; confirm and reload. Saved overview equals the reviewed expected result. | API/database and browser tests with fixed expected data. |
| AC-03 | Adjacent trips on 20/24, opposite directions and dates across midnight remain distinct. Selecting next/previous changes selection only; no clock-driven or fabricated completion. | Deterministic domain/browser cases, including list boundaries. |
| AC-04 | A notice covering 20 and 24 appears once; separate events remain separate. Known validity filters by date; unknown validity/source time is labelled. Manual checked-at never substitutes for source-update time. | Table-driven notice fixtures and UI assertions. |
| AC-05 | No registered notices, unavailable backend and stale/unknown manually checked information are distinguishable; none claims a clear route. | Failure and empty-data scenarios. |
| AC-06 | Invalid PDF, unsupported scan and interrupted upload preserve the existing confirmed plan, provide manual correction/entry and clean transient originals. | Import-failure/cleanup tests, including process interruption. |
| AC-07 | Failed, stale and response-lost saves cannot silently overwrite or duplicate a plan/end action. Reconnect and reload show the last acknowledged saved result or explicitly resolve uncertainty. | Real PostgreSQL transaction/revision tests and browser failure scenario. |
| AC-08 | End/abort requires explicit confirmation; cancel retains state, unresolved work remains unknown and ended work cannot resume. | Terminal-state and retry tests. |
| AC-09 | Unauthenticated/private-cross-owner/demo requests cannot read or mutate private work. Logout and expiry deny access; expired records cannot be resurrected; no private persistent client cache or raw-file log remains. | Server denial, browser navigation/cache checks and lifecycle/cleanup tests. |
| AC-10 | All included views meet applicable IR-01 text/non-text/focus rules in manual Day/Night; keyboard navigation and tablet/PC layouts remain usable with long names and errors. | Actual rendered measurements and recorded browser/device observations. No PDF/Auto/GPS pass claimed. |
| AC-11 | A fresh local setup runs the real frontend/API/PostgreSQL path using fictional fixtures without API keys, private data or live feeds; demo reset is repeatable and isolated. | Executed README procedure, restart/persistence evidence and test output. Dependency downloads may be needed at setup; normal demo runtime does not require external services. |
| AC-12 | Delivered functionality, deferred requirements, failed/not-run tests and AI-assisted decisions are traceable from brief to new stories and evidence. | Delivery matrix and concise development/reflection log. |

## 2026-12-10 kl. 17:29 — Jonas Øisund

### Oppgave

Avstem lokalt feltarbeid, rett bekreftede feil innenfor funksjonsfrysen for 2.1.1, verifiser den ordinære brukerflyten og klargjør grenen for merge til `main`.

### Plan

- Sammenlign `field-next-20261210`, feltutrullingene og referansene fra GitHub. Kjør eksisterende bevegelsesprøver og bygg før endringer.
- Gjenskap avvik med syntetiske spor i ordinær kjøring og testtur. Prøv README med ny PostgreSQL, Eksempel 3 og ekte API. Kjør nettleser, backend og kontrollert gjenoppretting i separate testmiljøer.

### Resultat

Ved start var `origin/main` på `775361a` og grenens upstream på `0c1a7c7`. `HEAD` på `7e77541` inneholdt sju lokale commits i tillegg til upstream, inkludert `9305846`, `8e5f59f`, `46c1cb6`, `e885fa2` og `9813883`. Den andre feltutsjekken stod rent på `e885fa2`. Separat arbeid i 413-arbeidstreet og de løpende notatene i 979-loggen ble bevart i de respektive arbeidskopiene. De lokale testtilleggene for aktivitetsvalg og nedtelling inngår i leveransen.

`557d650` hindrer ankomst i den gjenskapte parallellvegprøven med 15 m GPS-usikkerhet og 20 m sideavstand. Testtur beholder vegmatching og GPS-vakt når en ankomst lagres. Et eksplisitt rutevalg fra foreldet kilde blir uverifisert. README og avspillingen følger tomkjøringen fra Garasje Gimle før første passasjertur. `45bd0c9` korrigerer gjenoppretting slik at den sesjonsbundne kjørepekeren kan falle bort med sesjonen uten å endre fingeravtrykket for forretningsdata. Samme commit oppdaterer daterte varselfixturer og grenseprøvene for historikkens listesøk.

- TypeScript/Vite, JavaScript-syntaks og `git diff --check` bestod. De 68 deterministiske bevegelsesprøvene, seks feltprøver i Chromium og 34 Chromium-prøver av nettbrettinngangen bestod.
- 117 målrettede backendprøver bestod med seks miljøavhengige skips. Den separate fiktive API- og PDF-pakken bestod alle 113 prøver. Den innledende brede kjøringen ga 929 bestått, 15 skips og 26 feil. Den kjørte vurderingsprøver i feil container og delte privat testmiljø med nettleserprøver. 47 omprøver av tilgang, historikkfrister, varsler og gjenoppretting bestod sekvensielt etter rettelsene. Prøven for foreldet kildevalg bestod i det målrettede utvalget.
- README startet fra ren klone med nye PostgreSQL-volumer. Eksempel 1–8 ga 57 av 57 rutetreff. Eksempel 3 ga begge riktige turer på linje 28. Etter tomkjøringen gikk tur 1010 gjennom Solligården, Forsvarsmuseet og Durmålselva med simulert GPS. Alle seks aktivitetsrader lot seg åpne, og turen og siste stopp ble bevart ved retur til kjørevisningen. Tre syntetiske planer var tilgjengelige i databasen etter stopp og omstart av det første README-miljøet.
- Nettleserprøven av siste tomkjøring dekket avbrutt bekreftelse, mistet svar og nytt forsøk. PostgreSQL viste to utførte kjøreetapper og uregistrert instruktørarbeid. Skiftet kunne åpnes i Historikk. Målrettede backendprøver dekket også senere passasjertur og avslutning med instruktørarbeid etter siste kjøring.
- Lenovo TB361FU lastet det lokale bygget i Brave. Innlogging og PDF-import med to rutetreff bestod. Enhetsprøven nådde buss- og skiftstartskjermen og stanset før bekreftet skiftstart.

### Åpne punkter

- Oppdater den eldre nettleserpakken for aktivitetsvalg og de to fullflytprøvene. Den brede omprøvingen stoppet blant annet på kontroller som også er borte fra brukerflyten på `775361a`. Hold denne dekningen åpen for de berørte AC-ene.
- Fullfør retest på buss og installert Android-app som oppført ovenfor. Templarheimen på linje 20, E8/Innlandsvegen, Evjenvegen og Rideskolen krever GPS-spor og faktiske forhold. Lokale simuleringer kvalifiserer kodeflyten.

## 2026-12-10 kl. 18:04 — Jonas Øisund

### Oppgave

Verifiser feltkandidaten på fysisk USB-tilkoblet Pixel, med særskilt prøve av automatiske og manuelle trafikkavvik i kjørevisningen.

### Plan

- Prøv ordinær skiftflyt og prøv avvik på 413 fra Olavsvern. Skill måletid ved kilde, import, API og skjerm.
- Bruk en separat testkonto og isolert lokal PostgreSQL. Simuler Entur SIRI-SX ved importens HTTP-inngang. Simuler GPS og fartsgrunnlag for kombinasjonsprøven.

### Resultat

Pixel 10 Pro XL med Android 17 og Brave viste frontendbygget `main-CI4Fkh8Q.js` fra treet i `912464fc50114a6ea833fdaa4cb3af2b08292532`, likt med `origin/main` på `c66895cf645e31bb153671e309cf56888553862b`. Den private API-instansen kjørte på port 19783 på hjemmemaskinen via USB. Innlogging, PDF med to rutetreff, skiftstart, tomkjøring, simulert stoppframdrift, aktivitetsvalg, turbytte, skiftavslutning og gjenåpning i Historikk ble prøvd på telefonen.

- Automatisk 413-melding tilgjengelig 17:49:56,290, hentet 17:54:55,609, lagret 17:54:55,617, sett i førerens API-svar på Pixel 17:54:57,355 og synlig 17:54:57,874. Den dukket opp av seg selv etter 301,585 s. Ordinær import er planlagt hvert femte minutt. Førerskjermen spør API-et hvert tredje sekund. Samme kildemelding ga ett kort og én revisjon. Oppdatert tekst erstattet kortet og utløp fjernet det. Annen linje og utløpt melding ble filtrert. Turbytte til 24 viste meldingen for 24. En identitet for 20 og 24 ble vist én gang på hver linje, og retningsfilteret skilte turene.
- Manuelt avvik vises ved turstart. En ny registrering gjennom avviksregisteret ble synlig innen 1,441 s. Under «TRAFIKKAVVIK» vises inntil to linjer av tittelen. Kortet åpnes ikke ved trykk. Full tekst, kilde, gyldighet og linje kan leses via Dagen din og avviksregisteret med to eller tre trykk. Forlengelsen traff API-et. Manuell avslutning fjernet kortet etter 2,556 s. Detalj-API og PostgreSQL beholdt revisjonen med status `ended_manually`. Ingen førersynlig arkivoppføring ble funnet i prøvd flyt.
- Stående viste begge kort samtidig med Sandvika Nyrud, gjeldende 50 og «30 km/t om 270 m». Liggende på 413 og 24 overlapper bunnlinjen det andre kortet og «Sist registrert». Neste holdeplass, fartsgrense og varsel forble lesbare. På 413 strakte kortet seg ca. 87 CSS-piksler under bunnlinjens overkant.
- Fysisk appbytte til Android-innstillinger og tilbake beholdt tur, stopp og avvik. Ved selektiv svikt i avviks-API-et ble siste kort bevart med «Trafikkavvik kan være utdaterte». Ved kontrollert nettbrudd viste appen «Tilgangen kan ikke bekreftes. Kontrollerer på nytt …» og skjulte kjørevisningen. Etter gjenkobling kom samme tur og den nye revisjonen tilbake automatisk.
- Reell Entur SIRI-SX svarte med seks meldinger over to sider og ble lest med appens parser. Uttaket inneholdt ingen egnet aktiv melding for turene i prøven. Et tomt, fullført testuttak ga ingen avvikskort. 86 målrettede backendprøver bestod.
- Lokale skjermbilder og målinger ligger i `tmp/pixel-avvik-20261210/`. Prøven endret ingen produktkode.

### Åpne punkter

- Fjern overlapping mellom bunnlinjen, avvik og stopprad i liggende mobilvisning med to kort. Gjenta på Pixel 413 og 24.
- Gi føreren tilgang til full avvikstekst, kilde, gyldighet og berørt strekning fra kjørevisningen. Avklar og prøv en synlig historikk for avsluttede manuelle avvik.
- Avklar hva føreren skal kunne se ved totalt nettbrudd, og prøv den valgte visningen. Gjenta 413 med installert feltapp, fysisk GPS, faktisk skilting og en relevant aktiv kildemelding når en slik er tilgjengelig.

## 2026-12-10 kl. 18:16 — Jonas Øisund

### Oppgave

Rett overlappingen i liggende kjørevisning og la føreren åpne hele trafikkavviket. Verifiser begge typer på samme Pixel og tur på 413.

### Plan

- Behold holdepunktene og fartsvarselet på skjermen mens et avvik leses. Send meldingstekst gjennom fører-API-et.
- Reproduser to aktive avvik på 413 fra Olavsvern med samme isolerte konto, PostgreSQL, SIRI-SX-simulering og simulert fart/GPS som i første prøve.

### Resultat

- Avvikskortene åpner en detaljvisning med full tittel, meldingstekst og tilgjengelig informasjon om kilde, gyldighet og område eller strekning. Lang tekst rulles i avvikspanelet. «Lukk avvik» eller Escape går tilbake til kortene.
- På USB-tilkoblet Pixel 10 Pro XL, Android 17 og Brave, bygget `main-DeKRmMzY.js`, fikk begge kort plass i liggende 986 × 362 og stående 443 × 792. I liggende visning var det 17 CSS-piksler fra nederste kort til bunnlinjen og 12,5 fra åpent panel til bunnlinjen. Sandvika Nyrud, gjeldende 50 og «30 km/t om 270 m» var synlige med kortene, med manuelt avvik åpent og med automatisk avvik åpent. Prøven åpnet kortene med berøring, kontrollerte begge fulle meldingstekstene og gikk tilbake til kortene. Skjermbilder og mål ligger i `tmp/pixel-avviksretting-20261210/`.
- TypeScript/Vite, 86 avviks- og geografiprøver og 68 bevegelsesprøver bestod. Prøven brukte et lokalt bygg med simulert fartsgrunnlag og posisjon.

### Åpne punkter

- Avklar synlig historikk for avsluttede manuelle avvik. Feltprøve med installert app og faktisk GPS og skilting på 413 står fortsatt åpen.

## 2026-12-11 kl. 06:35 — Jonas Øisund

### Oppgave

Publiser rettelsen for kjørevisningen på feltserveren, commit og push til GitHub, og fjern testgrenen når innholdet er bevart.

### Plan

- Integrer de tre lokale commitene i `main` med en merge-commit. Kontroller begge foreldrene og identisk filinnhold før sletting av testgrenen.
- Bygg den eksakte mergede commiten på feltserveren. Bruk den ordinære utrullingen med backup og kontroller aktiv versjon og tilgjengelighet.

### Resultat

Kodecommit `ec3de824df31179e98b65848d5bab565a6e53b5f` og de to Pixel-loggcommitene ble pushet og merget i [PR #2](https://github.com/IBE160-2026/G06-oisund/pull/2). Git bekreftet at både den tidligere hovedgrenen og hele testgrenen var forfedre til `02691b1deb40dbe9483825b9dd565ee1831109d1`. Testgrenen hadde samme filinnhold som den mergede commiten. GitHub-referansen ble fjernet med kontroll av eksakt tip; bare `main` gjenstod på GitHub.

Den mergede commiten bygde på serveren med frontend `index-nEsXbjC4.js`. Utrullingsverktøyet tok backup og aktiverte `02691b1deb40dbe9483825b9dd565ee1831109d1`. Status viste frisk database og privat API og aktiv tunnel. Feltadressen ga forventet videresending til Cloudflare Access. Forrige release `e885fa21ea271cc3ed1ab5c7066724bb86b98028` er bevart som tilbakevei.

### Åpne punkter

- Gjennomfør den allerede registrerte feltprøven med installert app, fysisk GPS og faktisk skilting på 413.

## 2026-12-11 kl. 06:44 — Jonas Øisund

### Oppgave

Prøv den utrullede 413-visningen på tilkoblet Lenovo og i simulert mobilnettleser. Kontroller begge avvik og synligheten av neste stopp og fartsvarselet.

### Plan

- Bekreft aktiv servercommit og bygg samme nettbrettfrontend med serverens Dockerfile. Bruk et lokalt API med egen konto og isolerte avvik, GPS og fartsgrunnlag i prøvene.

### Resultat

- Feltserveren kjørte `02691b1deb40dbe9483825b9dd565ee1831109d1`. Lokalt nettbrettbygg fikk samme JS- og CSS-ressurs-ID-er som serverbygget. Testdata ble holdt i det isolerte miljøet.
- Chromium med simulert berøring bestod i 873 × 393, 667 × 375 og 1230 × 750. Begge kort kunne åpnes, og Sandvika Nyrud, 50 km/t og «30 km/t om 270 m» var synlige med kortene og med hvert avvik åpent. Ved 667 × 375 ble overskriften «Trafikkavvik» delt over to linjer i detaljpanelet. Skjermbilder og målinger ligger i `tmp/lenovo-02691b1-20261211/`.
- Lenovo TB361FU med Android 16 ble funnet via USB. Låseskjermen hindret kontroll av hva som ble vist på nettbrettet.

### Åpne punkter

- Fullfør 413-prøven på fysisk Lenovo etter opplåsing.

## 2026-12-11 kl. 07:25 — Jonas Øisund

### Oppgave

Gjenopprett oppsummeringen før første rutetur med «Klar på første stopp», også under aktiv tomkjøring, og rull ut rettelsen på feltserveren.

### Plan

- Gjenbruk oppsummeringen av planlagt arbeid og første avgang i kjørevisningen. Lagre fullført tomkjøring og første holdepunkt i samme operasjon.
- Prøv både overgang og gjenopptak i isolert PostgreSQL. Bygg og aktiver verifisert commit via ordinær serverutrulling.

### Resultat

Commit `9dd4743956f2fe498c0bcffb90aa4066a53366df` viser planlagt oppmøte, aktiv tomkjøring, linje, tidspunkt og startsted. Klar-knappen åpner den neste ruteturen på bekreftet første stopp og registrerer den aktive tomkjøringen som fullført. Den ordinære avslutningsknappen er tilgjengelig som før.

To nettleserprøver bestod, med 413 fra Olavsvern i liggende mobilvisning. Prøven avviste feil stopp uten å endre utfall, og en mistet respons kunne gjenopprettes uten dobbel registrering. 28 backendprøver bestod.

Feltserveren bygde `index-CiD5fAfI.js`, tok backup og aktiverte `9dd4743956f2fe498c0bcffb90aa4066a53366df`. API, database og tunnel bestod etterkontrollen. Forrige release `02691b1deb40dbe9483825b9dd565ee1831109d1` ble beholdt som tilbakevei.

### Åpne punkter

- Feltprøve med installert app, fysisk posisjon og faktisk 413-kjøring ligger allerede i åpne punkter.

## 2026-12-11 kl. 22:33 — Jonas Øisund

### Oppgave

Verifiser aktivitetsoversikten før, mellom og etter ruteturene. Behold separate aktiviteter i Dagen din og planleggingen.

### Plan

- Sammenlign den tidligere periodeoversikten i `e885fa2`, endringen i `9813883` og aktiv release `9dd4743`. Gjenskap feilen mot lokal kopi av den aktive koden.
- Bruk den anonymiserte 413-PDF-en som grunnlag for avgangstid og strekning. Legg til en andre rutetur i et isolert testskift og gå gjennom det fra start til kvittering.

### Resultat

- Aktiv serverrelease var `9dd4743956f2fe498c0bcffb90aa4066a53366df` med `index-CiD5fAfI.js`. Tidligere oversikt brukte passasjerturer som periodegrenser. Endringen 10. desember gjorde alle kjøreetapper til grenser. Første periode og mellomperioden bestod i serverbygget. Etter siste rutetur viste det feilaktig «Mellom turer», viste ingen aktiviteter i lista og beskrev returtomkjøringen som neste ruteavgang.
- Lokal commit `ca33f8d29378b49a367506bb2503bdf2f2ce1673`, bygg `main-DZK_rEGW.js`, bruker ruteturene til å avgrense oversikten og beholder etappevis registrering. Etter siste rutetur vises returtomkjøring og avslutning med planlagt skiftslutt. Etter fullført returtomkjøring står avslutningen igjen. Dagen din henter oppdatert registrert status ved retur fra kjørevisningen.
- Fullskiftet med to ruteturer og åtte aktiviteter bestod i nettleser og på fysisk Lenovo TB361FU med Android 16 og Brave, stående 800 × 1085 og liggende 1280 × 605. Verifisert to klare-overganger, fem gjennomførte kjøreetapper, tapt svar med gjenoppretting, skiftkvittering og åtte separate aktiviteter i Dagen din og planlegging. Anonymisert Eksempel 5 ble også importert gjennom brukerflaten og viste fem separate aktiviteter. 28 backendprøver og to nettleserprøver bestod.
- Skjermbilder ligger i `tmp/shift-periods-android/`. Feltserveren kjørte fortsatt `9dd4743` etter prøven.

### Åpne punkter

Ingen innenfor denne verifiseringen.

## 2026-12-13 kl. 21:04 — Jonas Øisund

### Oppgave

Gjenta fullskiftprøven på USB-tilkoblet Pixel 10 Pro XL.

### Plan

- Bruk lokal kandidat `ca33f8d` med isolert API, PostgreSQL og et 413-basert testskift med to ruteturer.
- Mål alle tre oversiktene stående og liggende, og kontroller aktivitetsstatus og skiftkvittering.

### Resultat

Bygg `main-DZK_rEGW.js` bestod funksjonsprøven på Pixel i Brave. «Klar på første stopp» fungerte for begge ruteturene, og fem etapper ble lagret som fullført. Etter siste tur viste oversikten returtomkjøring og avslutning. Alle åtte aktiviteter var tilgjengelige enkeltvis i Dagen din og planleggingen. Avslutningskvitteringen ble vist.

Stående ved 443 × 792 fikk begge aktivitetsradene plass i alle periodene. Liggende ved 986 × 362 måtte hver aktivitetsliste rulles om lag 27 CSS-piksler for å se hele nederste rad. Klar-knappen var synlig og kunne brukes. Skjermbilder og målinger ligger i `tmp/shift-periods-pixel-20261213/`.

### Åpne punkter

- Tilpass periodeoversiktene for lav liggende mobilvisning og gjenta Pixel-prøven.

## 2026-12-13 kl. 21:12 — Jonas Øisund

### Oppgave

Fjern avkortingen i liggende kjørevisning. Prøv på samme Pixel og publiser til GitHub main og feltserveren.

### Plan

- Komprimer periodeoversikten på lave liggende skjermer og verifiser plass og normal skiftflyt i begge skjermretninger.
- Bygg og aktiver samme commit på feltserveren etter push til GitHub.

### Resultat

Commit `d31294125892237550ffbfaa3a64889c6b9e9004` bestod fullskiftprøven på Pixel 10 Pro XL og to Playwright-prøver. På 986 × 362 fikk de to aktivitetsradene i hver av de tre periodene full plass uten rulling. Avgangstid og klar-knapp var også synlige. Stående visning og avslutningskvittering bestod. Skjermbilder og målinger ligger i `tmp/shift-periods-pixel-fit/`.

GitHub main fikk `d312941` med fast-forward. Feltserveren bygde `index-sq9VqRs6.js` og aktiverte samme commit etter backup. API og database ble verifisert.

### Åpne punkter

Ingen for den prøvde avkortingen.
