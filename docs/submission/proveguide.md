# Prøveguide for sensor

Velg én vei gjennom appen. Tidene gjelder etter installasjon. [Bilder fra Lenovo](lenovo/README.md) viser hva du kan se på en fysisk enhet. [Krav og resultater](traceability.md) knytter observasjonene til godkjent V1 og senere feltprøver.

| Tid | Velg dette hvis du vil … | Start her |
| --- | --- | --- |
| 5 min | se en buss forlate første stopp og få automatisk holdeplassprogresjon | [Synlig demonstrasjon](#5-minutter) |
| 15 min | styre import, retting, valg, skiftstart og avslutning selv | [Manuell gjennomgang](#15-minutter) |
| 30 min | undersøke feil, andre planer, avvik, GPS, nettbrudd og fartsgrenser | [Utvidet prøve](#30-minutter) |

Alle kan gjennomføres uten KI. [KI-støtte](#ki-støtte) er et alternativ for å kjøre og tolke simuleringene. Ingen privat server, ekstern API-nøkkel eller ekte skiftdata er nødvendig.

## Klargjør én gang

Bruk Windows, Git, PowerShell 7.2+, Node.js 24 med npm, Microsoft Edge og Docker Desktop med Linux-containere. Første klone og bygg krever nett. Denne guiden bruker sitt eget prosjekt på **19711–19713**. Hvis du allerede følger [standardoppskriften](../../README.md#kjør-lokalt), bruk en separat klone for guiden. Ikke bland terminalene eller prosjektnavnene.

**Terminal 1.** Kjør de to første linjene bare for ny klone. Fra en eksisterende ren klone starter du i prosjektroten med den siste linjen.

```powershell
git clone --branch main https://github.com/IBE160-2026/G06-oisund.git buss-sensor
Set-Location buss-sensor
pwsh -NoProfile -File scripts/v2-local.ps1 -Mode Owner -ProjectName ibe160-sensor-lokal-demo -UiPort 19711 -Subnet 10.252.217.0/28
```

Vent på at Vite viser [den lokale adressen](http://127.0.0.1:19711/private). La terminalen stå åpen. Ved portkonflikt må du velge ledige porter og bruke samme adresse i alle steg. Ved Docker-nettverkskonflikt velger du et ledig subnett. [Feilsøking og alternativer](../../README.md#kjør-prøven-ved-siden-av-et-eksisterende-miljø).

**Terminal 2.** Åpne en ny PowerShell 7 i samme prosjektrot. Kjør kataloglastingen én gang. Eksempel 3 skal gi **2/2 rutetreff**. Opprett en lokal konto for det valgte løpet. Skriv inn eget passord på minst 12 tegn to ganger i terminalen.

```powershell
docker compose -p ibe160-sensor-lokal-demo -f compose.v2.yaml exec private-api python -m app.example_route_catalogue
docker compose -p ibe160-sensor-lokal-demo -f compose.v2.yaml exec private-api python -m app.manage provision sensor-prove
```

Bruk **nytt brukernavn** hver gang du starter en ny demonstrasjon, for eksempel `sensor-to`. Kjør bare den siste linjen med nytt navn. Ellers kan et aktivt skift åpnes ved innlogging. Ved kontroll av gjenåpning bruker du samme konto. Opplysningene lagres i lokale Docker-volumer.

## 5 minutter

Kjør i terminal 2 og logg inn i det nye Edge-vinduet med prøvekontoen. La vinduet stå i forgrunnen uten å klikke mens prøven kjører.

```powershell
npm.cmd --prefix frontend run demo:desktop -- http://127.0.0.1:19711
```

1. **Import og start (AC-01/02).** Prøven laster opp [Eksempel 3](../../Eksempelfiler/Eksempel-3-anonymisert.pdf), godkjenner planen, registrerer buss 1270 og avslutter første tomkjøring. Du skal se linje 28, tur 1010.
2. **Posisjon (feltfunksjon).** Første stopp er Solligården. Omtrent 21 sekunder stillstand er planlagt. Se etter Forsvarsmuseet og deretter Durmålselva. Klokke og GPS styres bare i dette nettleservinduet. «Ukjent» i skiltet er forventet uten kvalifisert veggrunnlag.
3. **Kontroll.** Sammenlign forventede og viste stopp i terminalen. Vent på «Prøven bestod» før du lukker vinduet. Prøven lar skiftet stå aktivt og viser bare starten av ruta.

## 15 minutter

Åpne [arbeidsrommet](http://127.0.0.1:19711/private) selv. Bruk en ledig prøvekonto. Målet er å følge ett skift fra import til historikk. Du kan avslutte skiftet med uregistrerte aktiviteter.

| Gjør dette | Se etter | Krav og avgrensning |
| --- | --- | --- |
| 1. Logg inn og velg **Eksempel-3-anonymisert.pdf** i `Eksempelfiler`. | 11. januar 2030, seks aktiviteter og to treff på linje 28. 1010 går inngående til Hamna skole øst, 1023 utgående til Solligården. | AC-01. Datert eksempel, ingen garanti for dagens avganger. |
| 2. Velg **Rett eller legg til opplysninger**. Sett **Vognløp** til `EK3-korrigert`, lagre utkastet og velg **Gjennomgå lagret utkast**. | Lagret versjon og riktig retning på begge rutene. Velg **Bekreft gjennomgått plan**. | AC-02/07. Dette er en prøveretting. Vognløpet identifiserer ikke den fysiske bussen. |
| 3. Under **Dagen din**, vis planlagte aktiviteter og velg rad fire. Vent på «Aktivitetsvalget er lagret». Last siden på nytt, åpne planen for 2030-01-11 og vis aktivitetene. | Utgående 1023 er fremdeles valgt. Bla med forrige og neste. Ingen aktivitet fullføres av valget. | AC-03. Kontroller samme konto og plan. |
| 4. Registrer **Fysisk buss** 1270, lagre og velg **Start skift** og **Bekreft skiftstart**. | Tomkjøring fra Garasje Gimle til Solligården kommer først, uavhengig av rad fire. | AC-02/03. Oppstarten bruker den lokale serveren. |
| 5. Velg **Åpne tur**, **Avslutt tur** og så **Klar på første stopp**. | Tur 1010 ved Solligården. Bruk **Til Dagen din**. | Manuell prøve uten bevegelse. For automatisk progresjon bruker du 5-minuttersprøven. |
| 6. Velg **Avslutt skift**, deretter **Bekreft avslutning**. Les oppsummeringen og velg **Til forberedelse og planlisten**. | Skiftet er flyttet til **Historikk**, femte valg i «Gå til». Åpne planen der. Gjenstående arbeid skal ikke ha blitt automatisk fullført. | AC-08. Dette avslutter prøveskiftet. |
| 7. Logg ut og inn igjen. Bytt dag/natt og naviger med Tab. | Privat innhold forsvinner ved utlogging. Samme konto kan finne skiftet igjen. Se etter synlig fokus i begge temaer. | AC-09/10. Historikk er tidsbegrenset. |

## 30 minutter

Start med en ny konto. Du kan utføre del A før 15-minuttersløpet, eller gå direkte videre til del B fra en ny konto. Beregn ekstra tid til første Docker-bygg på langsomme maskiner.

### A · Prøv grenser og manuelle data

| Handling | Forventet resultat | Krav og begrensning |
| --- | --- | --- |
| Velg først [Eksempel 6](../../Eksempelfiler/Eksempel-6-anonymisert.pdf). Les sammendraget. Last inn siden på nytt uten å lagre og prøv [Eksempel 9](../../Eksempelfiler/Eksempel-9-anonymisert.pdf). | Eksempel 6 har 16 aktiviteter og kildevarsel selv med seks rutetreff. Eksempel 9 har åtte aktiviteter uten passasjertur. | AC-01. Ikke fyll inn manglende kildefakta ved gjetting. |
| Last inn på nytt. Lag en tom lokal fil med `.pdf` som filtype, eller lagre ordet «Test» som `ugyldig.pdf` i Notisblokk. Velg filen i importen. | Importen avvises. Du kan velge en ny fil. Ingen ny plan lagres. | AC-06. Bruk bare en prøvefil. |
| Velg **Kontroller og rediger utkast**. Sett tjenestedato til 12.01.2030, legg til en aktivitet med opprinnelig kode `Coffee` og tid 09.00–09.15. Lagre utkastet. Gå til **Forberedelse og planlister** og åpne versjon 1 for datoen. | Aktiviteten og tiden er beholdt. | AC-02/07. Et utkast er ennå ikke et bekreftet skift. |
| Gå til forberedelse og følg steg 1–3 i 15-minuttersløpet. Velg **Manuelt vedlikeholdte avvik** og **Registrer avvik**. Skriv «Prøve ved Solligården», linje 28 og gyldig tildato 11.01.2030. Lagre og åpne meldingen. | Meldingen kan leses. Velg **Avslutt avvik manuelt**, bekreft og gå tilbake til dagen. Etter steg 4–6 skal både skiftet og meldingen være synlige under **Historikk**. | AC-04/05/08. Avviket har egen levetid. Dette er en manuell melding. |

### B · GPS-bortfall og nettbrudd

Bruk en **ny lokal konto** for denne kjøringen. Kjør i terminal 2 og logg inn i Edge.

```powershell
npm.cmd --prefix frontend run demo:desktop -- http://127.0.0.1:19711 --utvidet
```

Prøven retter vognløpet, lagrer et manuelt avvik og følger de tre stoppene. Se etter egen GPS-fart under bevegelse. Ved Durmålselva skal **Her nå** bli **Sist registrert** når signalet faller ut, og så **Her nå** igjen. Ved frakobling skal det komme en advarsel. Tur og stopp beholdes når nettet kommer tilbake. Prøven avslutter skiftet og kontrollerer historikken. Vent på sluttmeldingen i terminalen og lukk Edge-vinduet.

Bare denne nettleserøkten kobles fra. Egen GPS-fart er en måling av bevegelse. Den sier ikke hva fartsgrensen er. Se [Lenovo-bildene](lenovo/README.md) for et eksempel med to samtidige avvik.

### C · Fartsgrense og forvarsel

**Stopp først den lokale demonstrasjonen** med Ctrl+C i terminal 1. Kjør deretter i samme terminal fra prosjektroten.

```powershell
pwsh -NoProfile -File scripts/v2-local.ps1 -Mode Owner -ProjectName ibe160-sensor-lokal-demo -UiPort 19711 -Subnet 10.252.217.0/28 -Stop
pwsh -NoProfile -File scripts/v2-local.ps1 -Mode Test -ProjectName ibe160-sensor-fart-demo -UiPort 19741 -Subnet 10.252.218.0/28
```

Vent på Vite på 19741. Bruk disse portene og dette prosjektnavnet for fartsprøven. Kjør i terminal 2.

```powershell
pwsh -NoProfile -File scripts/prove-fart.ps1
```

Edge åpnes med en syntetisk engangskonto. Se etter grense **50**, forvarsel om **30 om 290 m**, deretter 270 m og 220 m. Visningen skifter størrelse underveis. På hovedveien blir grensen 30, på sideveien 40 og tilbake på hovedveien 30. Terminalen skal vise **1 passed** uten hoppede prøver. Dette er en kontrollert testtur med simulerte vegdata og GPS. Den måler ikke ekte skilt eller posisjonsnøyaktighet.

## KI-støtte

Du kan lime én av instruksjonene inn i Codex eller Claude Code med den lokale prosjektmappen åpen. Start riktig miljø selv som beskrevet over. Bruk nye kontoer for de to første løpene. Skriv passordet direkte i Edge. Ikke legg det i en melding eller prosjektfil.

**Hurtigprøve med lokal visning på 19711**

> Kjør bare `npm.cmd --prefix frontend run demo:desktop -- http://127.0.0.1:19711` fra prosjektroten. La meg logge inn i Edge og lukke vinduet når prøven er ferdig. Sammenlign de to rutetreffene og de tre viste stoppene med guiden. Rapporter avvik eller manglende bevis. Ikke endre filer.

**Utvidet prøve med lokal visning på 19711**

> Kjør bare `npm.cmd --prefix frontend run demo:desktop -- http://127.0.0.1:19711 --utvidet`. La meg logge inn i Edge og lukke vinduet ved slutt. Les resultatene for avvik, egen fart, GPS-bortfall, frakobling, retur og historikk. Oppgi siste bekreftede steg ved feil. Ikke endre kode, systemnett eller testdata utenfor prøven.

**Fartsprøve etter oppstart av Test på 19741**

> Kjør bare `pwsh -NoProfile -File scripts/prove-fart.ps1`. Rapporter observert forvarsel, grense på hovedvei og sidevei og antall beståtte, feilede og hoppede prøver. Skill syntetiske fartsgrenser fra egen GPS-fart. Ikke endre filer eller gå videre ved manglende testmiljø.

KI-assistenten trenger lokal kommandotilgang og mulighet til å åpne Edge. Ved manglende tilgang kan du selv kjøre kommandoene. Vurder terminalresultatet sammen med det du så i vinduet.

## Avslutt eller prøv omstart

Trykk Ctrl+C i terminal 1 og kjør **bare linjen for aktivt miljø** der.

```powershell
# Lokal demonstrasjon på 19711
pwsh -NoProfile -File scripts/v2-local.ps1 -Mode Owner -ProjectName ibe160-sensor-lokal-demo -UiPort 19711 -Subnet 10.252.217.0/28 -Stop
# Fartsprøve på 19741
pwsh -NoProfile -File scripts/v2-local.ps1 -Mode Test -ProjectName ibe160-sensor-fart-demo -UiPort 19741 -Subnet 10.252.218.0/28 -Stop
```

Stopp bevarer data. For å prøve AC-11 starter du samme lokale prosjekt uten `-Stop` fra samme mappe og logger inn med samme konto. Åpne lagret utkast eller historikk og sammenlign med før omstart. Ikke opprett kontoen på nytt. [Flere automatiske kontroller](../../README.md#automatiske-kontroller) · [Begrensninger](known-issues.md).
