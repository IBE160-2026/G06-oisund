# Ubuntu-server for Bussassistent

## O6-status etter omstart og pakkeoppgradering 27. november 2026

Serveren startet på Ubuntu 7.0.0-44.44 kl. 12:04. Etter eierens pakkeoppgradering kl. 12:15 var APT-køen tom, API og PostgreSQL friske og tunnelens lokale helsesjekk bestått. Jonas bekreftet ruteoppslag fra mobil. Aktiv produktversjon var `d4153832fae7d8ad69cd0fda7307ccaece650e21`. Siste verifiserte automatiske backup fullførte kl. 03:20 før omstarten. Det nye initramfs-arkivet fra pakkeoppgraderingen ble kontrollert via metadata. [Driftsbevis og kildeavstemming](evidence/o6-kernel-44-20261127.md).

Kernelstatus er 51 rettet, én ikke berørt og fire åpne. O3/O5 er fullført innen omfang. O4 er administrativt lukket med bevisbegrensninger. Samlet O6, midlertidig risikoaksept og utsatt firmware følger gjeldende disposisjon. Kildeavstemmingen av util-linux 78409 er gjennomført. [V2 og privilegievurdering fra 20. november](evidence/o6-v2-source-reconciliation-20261120.md).

De følgende daterte avsnittene er historiske kontrollpunkter. De gir ikke dagens driftsstatus. Kommandooppskriftene krever fortsatt sine egne avgrensninger og eventuell separat autorisasjon.

## O6-overlevering 3. november 2026

Vedlikehold, beståtte etterkontroller og avgrenset triage er fullført. Navngitte kernel-, bibliotek- og journalrester følges videre med dokumenterte barrierer og hendelser for ny vurdering. Firmware er separat utsatt. Jonas har avklart at full O6-lukking ikke er en generell forutsetning for passordrelease. [Gjeldende overlevering til drift og passordarbeid](evidence/o6-handover-20261103.md).

## Historisk kontrollpunkt etter O5-deploy 2. november 2026

Aktiv release er **7921eb54e4816aaab9368c3efd851bcf692f3823**, med terminerbar JWKS-/DNS-prosess og1MiBgate-tmpfs. Mainintegrasjon/deploy er utført etter uttrykkelig bestilling; backup/isolert restore før/etter,25uendrede tabellfingeravtrykk og app/DB/tunnelkontroller bestod. `previous` er5e521cb med identiske migreringer; [deploy-/tilbakeveisrapport og personlige teststeg](evidence/o5-deploy-20261102.md). Personlig prøve er bekreftet «bestått»; avgrenset O5-oppfølging er fullført. Gjeldende O3–O6-status og forskjellen mellom release og produksjonscommit står i [vedlikeholdsrapporten for v1.0.1](evidence/v1.0.1-maintenance-20261104.md). Full apputrulling restartet containere/tunnel, ingen vertsomstart eller pakkeoppdatering.

## Historisk etter O6-vedlikehold 1.–2. november 2026

Aktiv apprelease er **5e521cbc658594a47c4568d352a50e46309573c4** med kontrollerte Python3.13.18/pip- og PG17.11/gosu1.20-rettelser. Systemd/PID1 er259.9-0ubuntu0.1 og cloudflared2026.10.7. Kontrollert omstart aktiverte libc6 og fjernet reboot-markøren; kernel er fortsatt7.0.0-42. Ny boot-ID2812a231-758d-4b5e-8241-d748b52d0991. [Eksakte images, faktisk vedlikehold, backup/retur, skanning og siste eiertest](evidence/o6-execution-20261101.md).

Siste tekniske kontroll og personlig innlogging/visning/lagring/gjenåpning bestod. Backup/isolert restore er verifisert også etter sluttprøven; timer aktiv. ForwardToWall=no kompenserer det konkrete lave journald-funnet. [Lesende etterkontroll2.11](evidence/o6-readonly-20261102.md) bekreftet faktisk nattbackup/isolert restore og20t53m oppetid med frisk app/DB/tunnel. Vedlikeholdets sluttkontroller er ferdige; kernelrestgruppene og den brede bevisgrensen holder samlet O6 åpen. Videre stabilitet er løpende oppfølging uten vedtatt minste ventetid; midlertidig avgrenset risikoaksept er uttrykkelig gitt. O3–O5 spores separat. V1-tag/release er uendret; ingen ny publisering.

**Sist dokumenterte SSH-adresse er jonas@192.168.1.138 over Wi-Fi**, etter DHCP-adresseendring ved omstart. `scripts/server.ps1` har oppdatert standard og beholder streng kontroll mot den gamle verifiserte serveridentiteten med `-HostKeyAlias 192.168.1.139`. Ved senere adresseendring kan `-Server jonas@<aktuell-IP>` brukes med samme kjente nøkkelalias. Eksisterende known_hosts/tilgangsregler/ruteroppsett er ikke endret. mDNS ble ikke tilgjengeliggjort. Sjekk aktuell adresse lokalt med `ip -4 -br addr show wlp3s0` ved behov.

Ved nødvendig senere retur: verifiser bevarte pakker/konfig og bruk den [vedvarende funksjonsbaserte returoppskriften](evidence/o6-execution-20261101/persistent-recovery-procedure.json). Fra vanlig konsoll med administratorrettighet brukes `sudo sh /home/jonas/ibe160-upload/o6-return-systemd.sh` eller tilsvarende `o6-return-cloudflared.sh`, kun for det konkrete feilende trinnet. Fra faktisk root-gjenopprettingskonsoll utelates sudo; rotfilsystemet må være skrivbart før pakkereparasjon. Instruksjonene bruker root-backupens hashkontrollerte cachefunksjon, og erstatter eldre raw-APT-returtekst med private filbaner. Kontroller helse/versjoner etter retur. Bevar private backuper/returpakker mens videre stabilitet observeres; ikke skriv gamle dpkg-statusfiler eller dumper blindt over levende tilstand.

Avsnittene nedenfor er historiske kontrollpunkter;93ee582 er førversjon/tilbakevei.

## Tidligere gatewayvedlikehold — 1. november 2026

Aktiv serverrelease er nå **93ee582b1a71a3f7552da1894b570366b89afee1** med kvalifisert
gatewayimage **sha256:18f942c0107fa36b2fff8e11759d64ee08244fe115195e8e89bab03f4fc984c0**.
[Backup, faktisk avgrenset deploy, etterkontroller, eiertest og gjenstående O6-valg](evidence/o6-gateway-deploy-20261101.md).
Bare gatewaycontaineren ble byttet. API/gate/PG-image-ID-er, containere/PID-er og
tunnelprosessen er uendret fra V1; ingen verts-/passordoppdatering. Jonas bekreftet
ny privat innlogging, visning, lagring og gjenåpning: «Alle fire bestod uten feil».
O6 og separat O3–O5 er fortsatt åpne. V1-tag/release er uendret på d367a0e.

Senere [lesende produksjonsbinding og isolert ACL-/FTS5-analyse](evidence/o6-acl-fts5-20261101.md)
viser at de berørte funksjonene ikke nås gjennom dagens kartlagte app-/gateflyter.
Bibliotekene er fortsatt sårbare; administrativ bruk/annen kodekjøring og senere
endringer er utenfor beviset. Ingen restfareaksept eller produksjonsendring følger
av analysen. Aktiv release og gatewayvedlikeholdet over er uendret.

For dette avgrensede løpet brukes `server.ps1 -Action GatewayStage -Revision <ny full SHA>`
før artefaktkontroll, deretter `-Action GatewaySwitch -Revision <valgt full SHA>
-GatewayImage <kvalifisert sha256:ID> -ExpectedCurrent <faktisk aktiv full SHA>`.
Staging av allerede aktiv SHA avvises før bygg for å bevare appimage-aliasene.
GatewaySwitch krever uendret øvrig kilde/Compose-oppsett, tar backup, bevarer aktive
API/gate-byte under de nye aliasene og bruker bare `up --no-deps --no-build --pull never gateway`.
Samme modus brukes til den dokumenterte førversjonen ved gatewaytilbakeføring.
Den generelle Deploy-/Rollback-oppskriften nedenfor gjelder full apputrulling og
kan stoppe flere tjenester; den ble ikke brukt til dette gatewaybyttet.

Avsnittene nedenfor beholder tidligere V1-/serverkontrollpunkter. Dokumentasjons-
og lokale Windows-verktøycommits etter93ee582 er ikke nye serverdeploys.

Gjeldende 31.10.2026: serverintegrasjonen og driftsoverleveringen er fullført og inngår i V1 etter Jonas sin avklaring. Tidligere bonus/v1.0.1-avgrensning er erstattet; [samlet omfang, status og versjonstilknytning](submission/v1-scope-and-operations.md). Sensor bruker den selvstendige [lokale oppskriften](../README.md) og trenger ikke server, eierkonto, private data eller Cloudflare-tilgang.

Integrasjonen tok inn main-grunnlaget 64f91a7 i 6f845fa før testing. Backend, frontend og tablet-gate ble bevart. Publisert main var 5dc6400 ved dokumentkontrollen; siste dokumenterte deploy er addd27b14fe4b26ef24d488d847d1c0d59a98946, med eierbekreftet innlogging/lagring 31.10.2026. Publisering av dokumentasjon deployer ikke ny release. Ferdig integrerte serverbrancher er ryddet etter kontroll, se driftsloggen. Opprinnelig plan godkjent 29.10.2026. Langtidsstabilitet observeres videre. Lesende sluttkontroll31.10 bekreftet fortsatt addd27b og healthy API/database/aktiv tunnel. En reboot-required-markør for libc6 er registrert som videre vedlikehold; ingen omstart/oppdatering ble utført. [Avgrensede resultater og åpne O3–O6 etter V1](evidence/v1-final-control-20261031.md).

## Publisert og deployet V1 — 31.10.2026 kl.03:21

Etter ny uttrykkelig bestilling er [GitHub-release v1.0.0](https://github.com/IBE160-2026/G06-oisund/releases/tag/v1.0.0) publisert, og nøyaktig **d367a0e47198aeecc52358258cb6825eecdc8c4a** er aktiv på Ubuntu. Taggen er ikke flyttet. [Faktisk backup, deploy, etterkontroll og eierteststatus](evidence/v1-release-deploy-20261031.md). Dette erstatter addd27b som aktiv release; avsnittet ovenfor er førhistorikken. `previous` beholder addd27b som dokumentert tilbakevei med identiske private migreringer. Nyere dokumentasjonscommits i main er ikke deployet automatisk.

Windows-backup er SHA256-verifisert, og en separat fersk backup bestod isolert restore med alle tabellfingeravtrykk like. Eksisterende deployverktøy fullførte med exit0; API/DB healthy, tunnelready200/4 forbindelser, backup-timer active og ingen failed units. Jonas bekreftet deretter innlogging, lagring og gjenåpning på d367a0e: «Alle tre bestod uten feil». Siste lesende kontroll kl.03:30 bestod på samme release. Ingen maskinomstart eller produksjonsrestore/reset ble utført. O3–O6 og libc6-/stabilitetsoppfølging er fortsatt åpne.

## Server og drift

SSH-adressen i den opprinnelige serveroppskriften var jonas@192.168.1.139; gjeldende adresse og nøkkelalias står øverst.
Lenovo Y520-15IKBN, Ubuntu26.04.1, kernel 7.0.0-42-generic.
Gammel kernel 7.0.0-30 er markert manuelt installert og beholdes.
GRUB viser meny; tilbakevei er Advanced options for Ubuntu -> 7.0.0-30-generic.
Fire oppstarter med ny kernel bestod. Tidligere frys er ikke sikkert årsaksforklart;
videre stabilitet observeres uten automatisk BIOS-/driverendring.

App, Cloudflare Tunnel og backup-timer starter automatisk uten lokal innlogging.
Lokk ignoreres på ekstern strøm; batteridrift er ikke kvalifisert.
Wi-Fi/Ethernet-venting godtar et rutbart IPv4-grensesnitt.
Bare SSH og loopback-app/metrics er publisert; database/API har ingen vertsporter.

- /opt/bussassistent/releases/<full-SHA>: kilde og bygggrunnlag.
- /opt/bussassistent/current og previous: valgte releaser.
- /etc/bussassistent/server.env: TABLET_HOST=app.bussassistent.com.
- /etc/bussassistent/secrets/: app-/databaselegitimasjon, mappe0700.
- /etc/bussassistent/tunnel-token: root0600, systemd LoadCredential.
- Docker-volum bussassistent_private_pg: beholdes mellom releaser.
- /var/backups/bussassistent: databasebackuper, root:jonas, 0750/0640.

Containerfilene i secrets-mappen er0444 for avgrensede ikke-root-containere;
beskyttelsen på verten er den overordnede0700-mappen. Ikke åpne denne mappen.
Avgrenset sudo til bussassistentctl er en administratorrolle som kan deploye kode.

## Oppdatering fra Windows

Arbeid på egen branch, test og commit endringene. Velg en eksplisitt commit som
inneholder deploy/ubuntu. Etter godkjent integrering kan testet main brukes.
Skriptet deployer committede filer; det gjør ikke git pull, merge eller push.

Kjør i PowerShell fra D:\IBE160, én kommando om gangen. Stopp ved feil.

~~~powershell
.\scripts\server.ps1 -Action Status
.\scripts\server.ps1 -Action Check
.\scripts\server.ps1 -Action Backup
$revision = git rev-parse HEAD
.\scripts\server.ps1 -Action Deploy -Revision $revision
.\scripts\server.ps1 -Action Check
.\scripts\server.ps1 -Action Status
~~~

Kontroller deretter innlogging, lagring og gjenåpning i nettleseren.
Vanlig appdeploy krever ikke maskinomstart. Gjør dette i vedlikeholdstid:
tunnelen og skriverne stoppes kort under byttet.

Deploy arkiverer backend/frontend/deploy, kontrollerer SHA256 og avviser
arkivlenker/path traversal. Bygg utføres før avbruddet. Driftsverktøy installeres,
serverbackup tas, release byttes og Compose/apphelse kontrolleres.
Windows Backup henter en separat verifisert kopi før deploy.
Ved feil etter mulig migrering forblir tunnelen stoppet; gammel kode startes
ikke blindt mot en mulig nyere database.

~~~powershell
.\scripts\server.ps1 -Action Logs
.\scripts\server.ps1 -Action Rollback -Revision <full-SHA-til-tidligere-installert-release>
~~~

Rollback krever allerede bygde images og identiske eller uttrykkelig kompatible private migreringsfiler. Migrering 027 legger bare til et valgfritt geografifelt og er godkjent for app-rollback til samme migreringssett uten 027. Ved slik rollback blir allerede lagret geografi i databasen.
Migrering 028 legger til to tabeller for eksplisitt turvalg og testtur. Tilbakeføring til forrige appbilde lar disse tabellene ligge, slik at en ny utrulling kan lese lagret turvalg igjen. Ved skjemaendring kreves egen vurdering av gjenoppretting og data skrevet etter backup.

Migrering 029 legger til en øktbundet gjenopptakspeker. App-rollback kan beholde tabellen og dens data. Den tidligere appversjonen bestod helsesjekk og oppstart mot et isolert 029-skjema med bevarte arbeidsdager.
Ved en verifisert feil i sluttdato på et registrert avvik kan operatøren bruke
`bussassistentctl repair-notice-validity <id> <gammel-sluttid> <korrigert-sluttid|unknown>`
etter en verifisert backup. Kommandoen krever nøyaktig lagret sluttid, treffer én rad og
beholder teksten. Bekreftet historisk sluttid tas ut av operativ visning. En post uten
bekreftet sluttid vises under «Mangler bekreftet sluttid» i registeret i inntil sju dager.

Ingen down -v, volume prune eller generell Docker-opprydding inngår.
Ta vare på aktuell og tidligere verifisert release.

## Tromsø-vær

Aktiver den offentlige værhentingen på Ubuntu med
`sudo -n /usr/local/sbin/bussassistentctl enable-weather`. Timeren bruker
MET Locationforecast for faste Tromsø-koordinater. Den følger kildens
Cache-TTL, venter minst 30 minutter mellom vellykkede oppslag og bruker
If-Modified-Since når kilden sender Last-Modified. Den private appen leser
det offentlige uttrekket fra en lokal fil uten ny nettverkstilgang.
Tilgjengeligheten av skift og planer er uavhengig av værkilden.

## Backup og restore

Ubuntu-timer: daglig03:15 Europe/Oslo, persistent.
Windows-oppgave Bussassistent-Backup: daglig04:00 og ved innlogging, bare når
Jonas er innlogget. StartWhenAvailable og tre nye forsøk med fem minutters
mellomrom ved feil. PC-en behøver ikke være på for at appen skal kjøre,
men lokale backupkopier krever at Windows-oppgaven faktisk kan kjøre.

Windows-kopier ligger i %LOCALAPPDATA%\BussassistentServer\backups.
Overføringen SHA256-verifiseres og mappen beskyttes med ACL.
Oppbevaring48t ryddes ved neste vellykkede kjøring, ikke som en absolutt frist
mens maskinen er avslått. Backup kan inneholde rader som senere er slettet.
Ved produksjonsrestore må opprydding/utløpsregler kjøres før ekstern åpning.

Installer/oppdater Windows-oppgaven med scripts/install-server-backup.ps1.
Oppgaven bruker en fast kopi av administrasjonsskriptet i brukerøkten.
SSH-nøkkelen er separat; ingen passord eller token legges i oppgaveargumentene.

Isolert verifikasjon av fersk backup, uten å erstatte produksjonsdata:

~~~powershell
ssh -i "$env:USERPROFILE\.ssh\ibe160_server_ed25519" jonas@192.168.1.139 "sudo -n /usr/local/sbin/bussassistentctl verify-restore"
~~~

Denne kommandoen sammenligner før-/etterfingeravtrykk, gjenoppretter dumpen i
en unik PostgreSQL-container uten nettverk eller vertsporter, kun tmpfs-data,
og sammenligner alle tabeller. Container og midlertidig volum slettes etterpå.
Kjør i rolig periode: samtidige skriv gjør at sammenligningen avvises.
V2-verktøyet sorterer fingeravtrykk per rad før det beregner tabellverdien.
Ved manuell sammenligning med `database-fingerprint` må begge uttak bruke
samme verktøyversjon. Gjenoppretting som allerede er startet bruker algoritmen
som ble brukt før gjenopprettingen.
Dette er en restore-prøve, ikke kommando for produksjonsrestore.
Førstegangskommandoen restore-initial avviser allerede deployet/ikke-tom database.

## Vedlikehold og dokumentert testdekning

Ubuntu-sikkerhetsoppdateringer er automatisert; automatisk reboot er avslått.
Docker/cloudflared og appimages oppdateres kontrollert i vedlikeholdstid.
Kontroller diskplass, backupresultat og reboot-required regelmessig.
Gammel kernel beholdes til stabiliteten er avklart.

Bestått29.10:
- Initial faktisk restore,25 tabeller sammenlignet med originalen.
- Fire oppstarter med kernel 7.0.0-42 og automatisk app/tunnel/backup-timer.
- Kontrollerte API-/DB-/tunnelkrasj; automatisk recovery og uendrede tabeller.
- Faktisk Windows-backup, også etter Windows-av-prøven.
- Lokk lukket på ekstern strøm; SSH/app/tunnel fortsatte å fungere.
- Wi-Fi ned/opp; samme boot og tunnelprosess, automatisk gjenoppkobling.
- Eierbekreftet innlogging/lagring, reload/ny innlogging og mobilnett.
- Eierbekreftet innlogging/lagring mens Windows var avslått.
- Fersk isolert backuprestore med full tabellfingeravtrykk-sammenligning.

Senere integrasjon/deploy/rollback og nøyaktige releaser registreres i
[driftsloggen](../.logs/jonas-oisund/990-2026-10-29-18-30-00-ubuntu-server.md).
Historiske feil og avgrensninger bevares der. Eier bekreftet31.10.2026 at innlogging/lagringstesten også bestod på integrert release addd27b. De øvrige manuelle testene ovenfor gjelder
releasen som var aktiv da de ble gjennomført; de er ikke ny eieraksept av senere kode.

Tester ved integrasjon:12 driftstester (chown mockes i ikke-root-testkjøringen),
23 gate-tester,4 cleanup-tester, frontend TypeScript/Vite-bygg, Windows-parser og
faktiske Docker-bygg. Ingen produksjonshemmeligheter inngår i Git eller testoutput.
Originalt Windows-databasevolum og verifiserte backupkopier beholdes.

## Passordkandidat: kontrollert databasegjenoppretting

V2-kandidaten inkluderer passordbranchens avgrensede rutine for gjenoppretting av en eksisterende database. Se [operatørrutinen](../_bmad-output/experimental-extensions/password-management/implementation/restore-runbook.md) og [isolert testevidens](../_bmad-output/experimental-extensions/password-management/implementation/restore-evidence.md).

Rutinen krever kandidatens vedlikeholdssperrer i helper, systemd-enheter og Compose før bruk. Gamle passord, økter og engangskoder ugyldiggjøres før gjenåpning. Brukerne får hver sin administrative kode. Vanlig omstart eller oppdatering utløser ingen slik gjenoppretting. Produksjonsinstallasjon og praktisk eierprøve behandles separat.
