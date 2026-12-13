# Funksjonstest på Pixel og Edge

## 2026-12-13 kl. 21:43 — Jonas Øisund

### Oppgave

Prøve Bussjåførassistenten bredt på den tilkoblede Pixel-telefonen og på hjemmemaskinen. Dokumentere hva som faktisk vises, og registrere reproduserbare feil.

### Plan

- Bruk fysisk Pixel 10 Pro XL med Android 17 og Brave 1.100.62, Edge på Windows og egne API-er, PostgreSQL-databaser og testkontoer.
- Prøv konto og demo, PDF og plan, kjøring og historikk, testtur, avvik og nettbrudd. Spill av kontrollert GPS og simuler SIRI-SX ved den ordinære importinngangen.
- Kjør lokale nettleser- og API-prøver, og behold målinger og skjermbilder direkte fra Pixel.

### Resultat

- Testet produktcommit `d31294125892237550ffbfaa3a64889c6b9e9004`, som også ble avlest på feltserveren. Hovedflytene brukte lokalt bygg fra samme produktfiler.
- Pixel bestod gyldig/ugyldig innlogging, passordbytte, utlogging, Dag/Natt, fiktiv dag, vurderingsdemo, ugyldig PDF, gyldig PDF med begge rutetreff, manuelt utkast og sletting, godkjenning, fysisk buss, skiftstart og GPS-stoppforløp. Alle aktivitetsrader før, mellom og etter turene fikk plass stående og liggende. Førstegangsklarering og avslutning bestod. Appbytte beholdt tur og stopp. Native Android-filvelger leverte samme PDF og to rutetreff.
- På 413 dukket automatisk avvik opp av seg selv 3,673 sekunder etter at testen publiserte meldingen og utløste innhentingen. Samme hendelse ga ett avvik. Oppdatert tekst erstattet gammel tekst. Linje- og tidsfilter, utløp, manuelt avvik underveis, forlengelse, avslutning og testtur på linje 24 ble prøvd. Begge avvik kunne åpnes separat i liggende visning med neste stopp «Sandvika Nyrud» og «30 km/t om 270 m» synlig.
- Begge enhetene viste værpanelet og stoppfølgen fra avgangssøket, og kunne åpne og lukke vegverktøyet.
- Edge bestod samme PDF- og stoppforløp, busslagring med gjeldende fokusflyt, ordnet skiftavslutning, tapt avslutningssvar, historikk, testturgjenopptak og X43-simulering. Avgrenset nettleserpakke ga 9 bestått og 6 avvik, der fem skyldtes endrede skjermtekster. Oppdatert bussprøve bestod separat.
- Den utvidede Edge-pakken fullførte 193 prøver med 57 bestått og 136 avvik. 90 stoppet på gamle aktivitets- og dagsoversiktelementer, 26 ved testens tidsgrense og tre ved et avbrudd i lokal forhåndsvisning da en overlappende kjøring ble stoppet. Resterende 17 må vurderes per scenario. Den overlappende pakken på 634 ble stoppet ved prøve 136.
- Privat API og domenetester ga 936 bestått, 14 hoppet over. Fiktivt API ga 19 bestått. Alle 68 bevegelsesprøvene bestod. Bygg og typekontroll bestod.
- Lokal detaljrapport med bevisfiler ligger i `tmp/fulltest-rapport.md` i arbeidskopien. Økten endret ingen produktkode eller feltdata.

### Åpne punkter

- Bekreftet på nytt at Android-testfanen skjuler tur, stopp og avvik ved nettbrudd og viser «Tilgangen kan ikke bekreftes». Samme tur og ny avvikstekst kom tilbake etter ny forbindelse.
- Gjenskapt at avsluttet manuelt avvik forsvinner fra vedlikeholdsregisteret etter ny henting, mens detalj-API-et beholder `ended_manually`.
- Ved 740 × 360 i Edge er avstandsteksten 13 px og går 4,8 px utenfor fartsvarselets felt. Neste stopp og varslet var fortsatt synlige. «Posisjonsstatus» ble brutt midt i ordet. Feilen gjelder både testtur og passasjertur.
- Simulert `visibilitychange` og `pagehide` i Edge tømte uferdige innloggingsfelt. Vanlig Android-appbytte beholdt dem. Avklar med reell Edge-navigasjon.
- Gjenstår å bekrefte fysisk GPS, skilting, aktiv Entur-melding og installert feltapp på 413. De eldre nettleserprøvene må bringes i samsvar med dagens Dagen din.
