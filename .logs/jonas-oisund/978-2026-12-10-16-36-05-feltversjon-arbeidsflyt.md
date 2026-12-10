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
