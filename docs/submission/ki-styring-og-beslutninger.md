# Hvordan Jonas styrte KI-arbeidet

[Innleveringskandidaten](../../README.md) · [Krav og prøver](traceability.md) · [Testarkiv](../evidence/README.md)

Jonas definerte behovet som bussjåfør, prøvde løsningene og tok stilling til hva han ville godkjenne. KI bidro med planlegging, kode, feilsøking, tester og dokumentasjon. Jonas vurderte særlig arbeidsflyt og resultater. Han gjør ikke krav på en selvstendig gjennomgang av all kode.

Sitatene nedenfor er Jonas’ egne meldinger fra Codex. **Hel prompt** gjengir hele tekstmeldingen. **Utdrag** gjengir en sammenhengende del ordrett. **Sammendrag** bygger på de lenkede dokumentene der originalmeldingen ikke er verifisert. All omtale av KI-forslag, vurderinger og prøver er sammendrag. Lenker viser arbeidet i repoet. Private samtaler og vedlegg følger ikke med.

## 1. Hva måtte få plass i V1?

**Oppdrag, sammendrag fra [Jonas’ godkjente refleksjon](ai-reflection.md).** Gi sjåføren oversikt over skiftet og etter hvert vise stopp, fart og meldinger ut fra posisjon.

**Forslag og beslutning.** Den KI-støttede planen vokste til åtte epics og 80 stories. Jonas beskriver at han ga KI for stort spillerom. Etter tilbakemelding fra faglærer avgrenset han arbeidet til fire epics og 20 stories. Han prioriterte å kunne importere, rette, lagre og følge et skift manuelt innen tiden han hadde. GPS-visningen måtte vente.

**Kontroll.** [Planen før avgrensning](../../_bmad-output/planning-artifacts/archive/pre-scope-02-2026-10-19/README.md) viser hva som ble lagt til side. Etter gjennomgang av kandidaten godkjente Jonas [V1-grunnlaget 29. oktober](../evidence/v1-acceptance-2026-10-29.md). Den beslutningen gjaldt den avgrensede løsningen.

## 2. Mobilen avviste PDF-en før tolking

**Jonas, 27. oktober 2026 · ordrett utdrag**

> Testet opplasting av disse tre PDF-ene fra mobil, får da opp feilmeldingen som er på bildet. Feilsøk og fiks.

**Forslag og korrigering.** KI prøvde de tre filene gjennom tolken og undersøkte deretter hva som skjedde når Android returnerte fra filvelgeren. Alle tre lot seg tolke. Appen kunne avvise filen mens den fortsatt sjekket innloggingen, og likevel melde tolkningsfeil. Løsningen ble å vente kort på bekreftelse av samme økt og skille feilmeldingene. Tolken ble beholdt.

**Kontroll.** Den syntetiske prøven feilet før [rettingen](https://github.com/IBE160-2026/G06-oisund/commit/c0e809f6cd350c2661979557269d2ecc81f3dabd) og bestod etterpå. [Feilanalysen](../evidence/mobile-pdf-upload.md) dokumenterer en gjenskapt feilmekanisme. Det eksakte forløpet på mobilen var ikke direkte observert. De private filene er utelatt.

## 3. Bestått test var ikke nok for story 12.4

**Jonas, 28. oktober 2026 · ordrett hel prompt**

> Test 6 bestått. story godkjennes ikke. erkjenn, så forklarer jeg hva som må utbedres.

**Jonas, neste melding · ordrett utdrag**

> Først og fremst, det framstår unødvendig å verifisere alle detaljene i det tolkede dokumentet 3-4 ganger.

**Forslag og korrigering.** Den første KI-støttede flyten førte også korrekte importer gjennom redigering. Jonas måtte bla gjennom dagen flere ganger. Etter avslaget ble redigering valgfri. Sjåføren kunne lagre buss ved import, gå videre til bekreftelse og åpne gjennomgangen igjen ved behov.

**Kontroll.** [Endret arbeidsflyt](../evidence/12-4-import-experience.md) → [ny prøve på Lenovo](../evidence/12-4-import-experience-device-2026-10-28.md) → [Jonas’ godkjenning](../evidence/12-4-owner-acceptance-2026-10-28.md). Omfattende redigering kunne fortsatt kreve mye rulling. Jonas aksepterte det som et unntak.

## 4. Når ble kravene faktisk skrevet?

**Oppdrag, sammendrag fra [revisjonsloggen](../../.logs/jonas-oisund/987-2026-11-15-18-21-00-prd-tilbakemelding.md).** Kontroller kravdokumentet (PRD) mot faglærerens faktiske kritikk og det som allerede var levert.

**Forslag og korrigering.** KI samlet kravene i en revidert PRD. Jonas ba om tydelig datering og bevaring av originalen. [Revisjonen 15. november](https://github.com/IBE160-2026/G06-oisund/commit/b147198248659570ae981ac9209bbb8f6480c107) ble skrevet etter ferdigstilt V1 og [tilbakemeldingen](../../_bmad-output/planning-artifacts/prds/prd-IBE160-2026-09-21/tilbakemelding-prd.md). Den kan derfor ikke brukes som bevis for at alle krav var formulert slik ved prosjektstart.

**Kontroll.** Den [historiske kopien](../../_bmad-output/planning-artifacts/prds/prd-IBE160-2026-09-21/prd-historical-before-feedback-2026-11-12.md) beholdt originalens Git-innhold. [Gjennomgangen](../../_bmad-output/planning-artifacts/prds/prd-IBE160-2026-09-21/prd-revision-review-2026-11-15.md) knytter kritikken til endringene. Dette var dokumentkontroll uten ny produkttest.

## 5. Fersk GPS, feil neste stopp

**Jonas, feltprøvene 2. desember 2026 · ordrett utdrag**

> Appen skal finne riktig neste stopp og fortsette uten manuelt stoppvalg, ny testtur eller utilsiktet turbytte.

**Forslag og korrigering.** På X43 viste appen Bo-i-Nord ved Planetariet. På X32 kom progresjonen i gang etter manuelt valg. Jonas avviste manuell hjelp som normal løsning. KI endret gjenopptak og brukte rutegeometrien til å finne igjen posisjonen på turen.

**Kontroll.** [Feltkandidaten](https://github.com/IBE160-2026/G06-oisund/commit/1641e90280012e026b7f3c4c2530acd6ab649b84) ble prøvd med avspilte posisjoner. [Loggen](../../.logs/jonas-oisund/979-2026-12-01-14-14-00-feltprove-linje-26.md) beskriver passering ved Planetariet og gjenåpning av ordinær tur på Lenovo. En avspilling avgjør ikke hvordan GPS virker i trafikken.

## 6. Når skal skiltet vise «Ukjent»?

**Jonas, samme oppdrag · ordrett utdrag**

> Ikke senk sikkerhetskravene for å få et tall på skjermen. Vurder fartsgrense uavhengig av stoppfølging. Hold 300-metersvarselet som egen retest.

**Forslag og korrigering.** X32 kunne følge stopp mens vegen fortsatt var ubekreftet. KI utvidet veggrunnlaget og rettet koblingen til veg. Jonas krevde at et rutetreff alene aldri skulle være nok til å vise en grense.

**Kontroll.** [Kontrollen av veglenker](https://github.com/IBE160-2026/G06-oisund/commit/493b0b757df628cf64d46d034c57c96b95b14da2) ga 18 519 tallfestede grenser og 1 672 forventede «Ukjent» av 20 191 retningsbestemte lenker. Den [separate varselprøven](proveguide.md#30-minutter) bruker simulerte vegdata. Tallene sier ikke hvor mange fysiske skilt som ble kontrollert.

## 7. Hva kunne sensor prøve under funksjonsfrysen?

**Jonas, sluttkontroll 13.–14. desember 2026 · ordrette utdrag fra to meldinger**

> En prøveguide kan være KI-støttet og, som et alternativ, mest for å simulere fart og posisjon osv.

> Gjennomfør dokumentasjonsrunden som foreslått. Verifiser prøveguiden fra en ren klone, inkludert de KI-støttede simuleringene. Commit, push og merge til main når alt er kontrollert. Funksjonsfrysen gjelder fortsatt.

**Forslag og beslutning.** KI foreslo tre prøveløp. Jonas ba om en ren klone og valgfri KI-hjelp. Guiden bruker lokale prøvekontoer og eksisterende demonstrasjoner. Sensor kan kontrollere hva som faktisk vises når GPS eller nett forsvinner, uten tilgang til feltserveren.

**Kontroll.** Sluttkontrollen i Codex rapporterte bestått GPS-demonstrasjon, signal- og nettbrudd og simulert fartsvarsel i Edge. Ved nettbrudd må man skille synlige, sist kjente turdata fra [serverbekreftet lagring](known-issues.md). [Prøveguiden](https://github.com/IBE160-2026/G06-oisund/commit/64921ef100fb7f096dd0f197faa762c56f16a21e) og [Lenovo-bildene](lenovo/README.md) viser hva sensor kan etterprøve. Simuleringene dokumenterer ikke fysisk GPS i trafikk.
