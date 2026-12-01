# Forbedringsforslag etter feltprøven 1. desember 2026

Grunnlaget er [feltloggen](feltlogg-2026-12-01.md) og `main` ved `72d8da6eaf84f41883ea6ad20609e360473dc5c0`. Feltloggen inneholder ingen bygg-ID. For hver retest registreres servert bygg-ID eller utrullingscommit, enhet, nettleserversjon, nettleser/installert app og orientering. Diagnostikk på telefonen bør vise statuskoder, målingsalder og nøyaktighet uten å lagre koordinater eller privat skiftinnhold.

## 01 · Hold skjermen våken i kjøremodus

**Årsak i koden.** `useDrivingFullscreen` kaller `requestFullscreen` og avslutter fullskjerm. Det finnes ingen forespørsel om skjermlås. Den installerte appen har `display: standalone`, som gir en egen visning med Androids ordinære skjermtidsavbrudd.

**Forslag.** Knytt `navigator.wakeLock.request('screen')` til synlig, autorisert kjøremodus for ordinære skift og testtur. Håndter avslag og `release`, og be om ny lås når visningen blir synlig og tilgang er bekreftet. Frigi på eksplisitt retur, avsluttet skift, tapt tilgang og avmontering. Frigi også en sent innvilget lås dersom brukeren allerede har forlatt visningen. Bruk en kort status ved avslag. Fullskjerm kan fortsatt kreve et nytt trykk etter en avbrutt nettleserøkt.

**Retest.** På Pixel skal både nettleser og installert app holde skjermen på i minst dobbelt så lang tid som telefonens skjermtidsavbrudd. Lås skjermen manuelt, gå tilbake, kontroller ny lås, avslutt kjøring og kontroller at vanlig tidsavbrudd gjelder igjen. Gjenta med strømsparemodus og kontroller at avslag gir forståelig status.

[Fullskjerm](../frontend/src/useDrivingFullscreen.ts) · [Appmanifest](../frontend/public/app.webmanifest) · [Testtur](../frontend/src/PrivateTestTrip.tsx) · [Chrome-dokumentasjon for Screen Wake Lock](https://developer.chrome.com/docs/capabilities/web-apis/wake-lock)

## 02 · Skill GPS, holdeplassprogresjon og fartsgrense

**Mottak av posisjon.** Fart, holdeplasser og vegmatching deler én `watchPosition`, med separat aktivering etter tilgangskontroll. Kilden krever synlig side og sikker kontekst, og avslutter ved posisjonsfeil, klokkeavvik eller ti sekunder uten brukbar måling. I kjøremodus komprimeres flere av årsakene til «Ukjent». Dersom «<1 km/t» var vist av denne koden, betyr det at fartskomponenten på et tidspunkt hadde kvalifisert et målepar. Det sier ikke hvilke målinger som nådde holdeplass- eller vegmatchingen ved Fr. Langes gate. Feltobservasjonen skiller ikke mellom tillatelse, avbrutt tilgang, dårlig måling og avvist matching.

**Forslag.** Vis tre separate statuser når føreren står stille og ber om detaljer. Vis om posisjonsvakten leverer ferske målinger, om valgt tur har et brukbart holdepunkt og hvilket filter vegmatchingen eventuelt stopper ved. Bruk eksisterende årsakskoder og samme delte posisjonsvakt. Tilby en tydelig ny start etter endret stedstillatelse eller gjenopprettet tilgang. Mål tid til første brukbare måling før oppstartsfristen eventuelt endres. Skill i så fall ventetid ved første oppstart fra maksimal alder for en måling som kan brukes til førerhjelp.

**Holdeplass etter avbrudd.** `StopProgression` starter fra en kjent stoppforekomst og undersøker bare neste forekomst. Den krever blant annet kontinuerlig tilnærming, kvalifiserte plattformkoordinater og en tydelig reise bort fra forrige stopp. Gjentatte målinger utenfor korridoren kan låse motoren til ny manuell forankring. Komponentens status «Posisjonen er uavklart» dekker flere av disse tilfellene. En buss som har passert flere stopp mens appen var borte, kan derfor ha gode GPS-målinger og likevel bli stående ved et gammelt holdepunkt. Den normale sekvensmotoren kan heller ikke utlede tilnærming fra en stillestående måleserie ved et senere stopp.

**Forslag.** Etter avbrudd eller et gammelt holdepunkt, søk lokalt blant gjenværende forekomster på den valgte, frosne turen. Bruk flere ferske målinger, avstand og når tilgjengelig kjøreretning og faktisk trasé. Ved en entydig kandidat vis «Bekreft dette stoppet» og gjenbruk eksisterende manuell lagring. Ved flere kandidater, gjentatt plattform, manglende koordinater eller avvik fra ruta, vis en kort liste eller «Velg stopp». Behold det gamle holdepunktet som sist registrert inntil ny bekreftelse. Dette gir rask gjenfinning uten at et enkelt GPS-punkt hopper over stopp. Bruk punkt som kandidat for stillestående buss selv om den vanlige tilnærmingsregelen krever bevegelse.

**Fartsgrense mens bussen står.** Kjøremodus bruker dagens generelle vegområde fra `/road-areas/pilot`. Den nåværende matcheren krever en entydig rettet veg, bevegelsesretning, minst tre målinger over minst to sekunder og bekreftet grense på hele usikkerhetsintervallet. En manuelt valgt holdeplass går bare inn i holdeplassforløpet. Den gir ingen stasjonær, kvalifisert fartsgrense alene. Kilde eller vegsegment kan dessuten mangle selv med god GPS.

**Forslag.** Bruk en eksplisitt, versjonert binding mellom første stoppforekomst på avgangen og rettet vegsegment dersom vi kan dokumentere den. Vis en egen status «Ved bekreftet første stopp» bare når grensen, retningen, dagsgrunnlaget og eventuelle midlertidige forhold er entydige for segmentet. Fjern den straks fersk bevegelse eller motstridende posisjon gjør holdepunktet uaktuelt, og gå over til vanlig vegmatching. Hold grensen ukjent ved plattform uten vegbinding, kryss, parallelle veger eller utløpt grunnlag. Hold 300-metersvarsel tilbake til løpende vegmatching har kvalifisert veien videre.

**Retest.** Pixel i nettleser og installert app med tillatt, avvist og omtrentlig posisjon. Mål tid til første ferske fix og kontroller retur etter skjermlås og kort nettbrudd. Kjør en representativ rute og start deretter på nytt flere stopp lenger framme. Sjekk entydig treff, gjentatt holdeplass, feil kjøreretning og uavklart rute. Prøv den stasjonære visningen på ett kartlagt startpunkt og ett uten entydig binding. Kontroller løpende fartsgrense mot skilting og hold grensen ukjent ved uklart, skiftende eller utløpt grunnlag.

[Posisjonsvakt](../frontend/src/positionSource.ts) · [Tilgang og fart](../frontend/src/PositionAssistance.tsx) · [Stoppforløp](../frontend/src/drivingStops.ts) · [Stoppmotor](../frontend/src/stopProgression.ts) · [Vegområde](../frontend/src/PrivateRoadArea.tsx) · [Vegvisning](../frontend/src/PrivateRoadLimits.tsx) · [Vegmatcher](../frontend/src/roadLimits.ts)

## 03 · Gjenoppta aktivt skift etter inaktivitet

**Årsak i koden.** `pagehide` og skjult dokument suspenderer tilgangen. `PrivateWorkdayView` avmonterer kjørevisningen og avslutter fullskjerm ved suspensjon eller utilgjengelig plan. Ved retur i samme dokument kan React bevare `driving`, men kjøremodus avhenger av at både tilgang og plangrunnlag blir tilgjengelige igjen. Det finnes ingen eksplisitt gjenopptakstilstand på tvers av omlasting eller ny innlogging. `PrivateDrafts` starter i `upload`, og `PrivateConfirmation` starter uten valgt plan. Serveren beholder aktiv tur og holdepunkt i aktivt skift. Disse kodeveiene forklarer forskjellen mellom lagret progresjon og tapt visning. Feltloggen fastslår ikke hvilken hendelse som utløste hvert enkelt tilbakefall.

**Forslag.** Bevar gjenopptaksintensjon ved kort suspensjon. Ved ny innlasting kan arbeidsrommet etter verifisert tilgang spørre serveren etter kontoens sist valgte aktive, gyldige arbeidsdag, med en eksplisitt preferanse for kjøremodus. Ved flere valg uten en entydig sist valgt dag vises en kort velger. Bruk eksisterende livssyklus-, tur- og holdepunktdata. Skjul privat innhold og stans posisjon under suspensjon. Blokker retur ved utløpt eller avsluttet skift, avvist tilgang, annen konto eller eksplisitt valg om å gå tilbake til «Dagen din». Gjenopprett kjørevisningen selv om nettleseren krever et trykk for fullskjerm. La avbrutte eller uavklarte mutasjoner følge eksisterende oppslags- og kvitteringsflyt.

**Retest.** Kort appbytte, manuell skjermlås, BFCache-retur, full omlasting, lukking av nettleser/PWA, nettutfall, ny innlogging på samme og annen konto, avsluttet skift og Android Tilbake. Kontroller samme aktive tur og sist registrerte holdepunkt etter gyldig retur. Verifiser at eksplisitt retur og utlogging respekteres.

[Tilgangslivssyklus](../frontend/src/PrivateAccess.tsx) · [Kjøremodus](../frontend/src/PrivateWorkdayView.tsx) · [Inngangsvisning](../frontend/src/PrivateDrafts.tsx) · [Valgt plan](../frontend/src/PrivateConfirmation.tsx) · [Lagret aktiv tur](../backend/app/position_anchor_api.py)

## 04 · Spør etter bussens internnummer før start

**Årsak i koden.** `PrivateBus` har eget skjema og revisjonsstyrt lagring. Startdialogen leser skiftstatus og avvik, og `StartWorkday` har bare operasjons-ID og forventet livssyklusrevisjon. Startflyten har ingen kontroll som krever en bevisst beslutning om en tom bussverdi.

**Forslag.** Vis eksisterende bussverdi i «Til godkjenning» når den er kjent, og bruk startdialogen som siste sjekk for tom verdi. Gjenbruk bussfeltets validering, lagring og kvitteringer. La føreren oppgi nummer eller velge «Ukjent ennå» uttrykkelig hvis buss ikke er tildelt. Fortsett først etter bekreftet lagring eller et uttrykkelig valg. En allerede lagret verdi krever ingen ny inntasting. Dersom regelen skal gjelde alle klienter, godta et uttrykkelig valg i startkontrakten og kontroller gjeldende bussrevisjon under eksisterende arbeidsdagslås. Behold støtte for aktive eldre skift og ordinært bussbytte.

**Retest.** Tom verdi, forhåndsutfylt verdi, eksplisitt ukjent, bussbytte etter start, endring i en annen fane og tapt kvittering. Kontroller at dobbelttrykk eller retry gir én skiftstart og at gjenopptak ikke spør igjen.

[Buss/vogn](../frontend/src/PrivateBus.tsx) · [Startdialog](../frontend/src/PrivateShiftStart.tsx) · [Startkontrakt](../backend/app/workday_lifecycle_domain.py) · [Startlagring](../backend/app/workday_lifecycle_storage.py)

## 05 · Gå rett til turen som faktisk kjøres

**Årsak i koden.** Uten tidligere tur foreslår `passengerPeriod` den første passasjerturen som etter planen ikke har sluttet. Når en tur allerede er lagret, velges neste etter planrekkefølgen uansett hvor mye tid som har gått. «Avslutt tur» deaktiverer den valgte turen og bringer fram neste forslag. `Korriger tur og stopp` i «Dagen din» gir allerede et manuelt valg blant kompatible frosne ruter og lagrer et nytt holdepunkt. Denne inngangen er plassert blant førerverktøyene og tar ikke føreren videre til kjørevisningen.

**Forslag.** Løft eksisterende korreksjon til en synlig handling «Velg aktuell tur» ved «Gjenoppta kjøring». Foreslå turen som passer med planlagt tid, med synlig linje, destinasjon og stopp. La føreren velge en annen tur og riktig stopp. Bekreft eksplisitt bytte fra lagret tur til valgt tur, og returner til kjørevisningen ved bekreftet svar. Gjenbruk én revisjonsstyrt lagring av valg og holdepunkt. Opprett ingen utfall for mellomliggende turer som følge av valget. Ved manglende frossen rute skal UI forklare hvilke opplysninger som mangler og la føreren se planlagt tur i dagsoversikten. Bevar manuell bekreftelse ved overlapp eller forsinkelse.

**Retest.** Start på tur 2, simuler avbrudd og velg tur 4 direkte. Kontroller valgt tur, holdepunkt og retning etter retur og omlasting. Tur 3 skal beholde sitt tidligere utfall. Gjenta med forsinkelse, konkurrerende fane, tapt svar, gjentatt plattform og manglende rutereferanse.

[Turforslag](../frontend/src/drivingPeriods.tsx) · [Kjørevisning og avslutt tur](../frontend/src/PrivateDriving.tsx) · [Eksisterende turkorreksjon](../frontend/src/PrivateTourCorrection.tsx) · [Serverens turvalg og holdepunkt](../backend/app/position_anchor_api.py)

## Feltprøvene som gjenstår

| Prøve | Hva koden gjør i dag | Forslag og beståttkriterium |
| --- | --- | --- |
| Automatisk holdeplassprogresjon | Krever kvalifisert avgang og holdepunkt med sammenhengende GPS fram mot neste forekomst. | Prøv hele sekvenser med ordinært stopp, passering, tettliggende stopp, sløyfe og kort signalbrudd. Kvalifiser tersklene med målinger fra linje 26. Vis konkret behov for nytt holdepunkt når sekvensen brytes. Riktig forekomst og rekkefølge må stemme med uavhengig observasjon. |
| Tur- og retningsbytte ved endestopp | Neste avgang vises når sist registrerte posisjon er siste stopp. Ny passasjertur krever «Klar på første stopp». Retningsteksten kommer fra `activity.direction` med «Retning uavklart» ved tom verdi, mens destinasjonen kan komme fra frossen rute. | Vis tydelig om endestoppet er ferskt bekreftet eller sist registrert. Vis neste avgang, destinasjon og startplattform. Bruk kvalifisert retningsinformasjon fra frossen avgang der tilgjengelig. Start neste tur ved bekreftelse fra føreren og test ny retning, delt plattform, avslutning av siste tur og forsinket ankomst. |
| Fartsgrense mot skilting | Grensen kan bare vises på entydig, kvalifisert veg med fersk måling og gyldig kilde. | Sammenlign de samme segmentene i begge retninger, med tid og kildeversjon, mot skiltingen observert av en passasjer. Dersom skilting og datagrunnlag avviker, avklar plassering, retning og gyldighet i vegkilden før visningen endres. |
| 300-metersvarsel | Krever gjeldende grense og entydig vei videre. Matcher beregner avstand langs grafen og krever bekreftet fartsgrenseovergang. | Prøv én kvalifisert overgang og én avgrening eller ukjent overgang. Vis varsel først når hele usikkerhetsintervallet er innenfor 300 m. Sammenlign med skiltplassering, kontroller at varselet forsvinner ved passering eller tapt grunnlag, og behold tilbakeholdelse ved tvil. |
| Lesbarhet over tid | Kjørevisningen har egne regler for stående, liggende og lave skjermer. | Prøv nettleser og installert app på fysisk Pixel i dagslys og mørke. Gjenta med lange stoppnavn, avvik og endestopp i begge orienteringer. Kontroller at neste stopp, retning, fartsgrense og nødvendige knapper kan leses uten scrolling i vanlig kjørebilde. Juster nedprioritert innhold eller plassering hvis noe dekker disse elementene. |

[Kjørevisning](../frontend/src/PrivateDriving.tsx) · [Kjørelayout](../frontend/src/driving.css) · [Feltoppskrift og kildegrunnlag](v2-field-trial.md)

## Kontroller under kodegjennomgangen

Alle 25 eksisterende enhetstester for posisjonskilden, stoppmotoren og vegmatcheren bestod på gjennomgått commit. De bekrefter blant annet avbrutt eller gammel måling, krav om nytt holdepunkt ved sprang, bevegelseskravet for fartsgrense og kvalifiseringskravene for 300-metersvarsel.

En USB-sjekk etter feltprøven viste Pixel 10 Pro XL med Android 17 og Chrome `158.0.8127.92`. Androids posisjonstjeneste var aktiv, skjermtidsavbruddet var 30 sekunder og strømsparemodus var av. Chrome svarte ikke på diagnoseforespørslene via USB. Nettstedets tillatelse, ferske GPS-målinger og oppførsel i kjørevisningen ble derfor ikke verifisert fysisk.

## Rekkefølge for videre arbeid

1. Skjermlås, synlig posisjonsdiagnostikk og fysisk Pixel-prøve tar først tak i det som stoppet feltprøven.
2. Gjenopptak av skift, rask korreksjon av tur og stopp, og internnummer ved start gjør det mulig å fortsette prøven etter avbrudd.
3. Kvalifiser stillestående fartsgrense separat fra løpende vegmatching. Gjennomfør de resterende feltprøvene med observatør eller mens bussen står stille.
