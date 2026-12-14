# Hva jeg lærte av å prøve V2 på jobb

*Jonas Øisund, 14. desember 2026. KI har forkortet og språkbearbeidet svarene mine fra et refleksjonsintervju.*

Jeg avgrenset V1 for å få tid til å levere en fungerende app. På jobb ønsket jeg fortsatt at GPS-posisjonen skulle gi meg neste holdeplass, fartsgrense og relevante avvik automatisk. Flere av utvidelsene var allerede laget i egne Git-grener mens jeg testet V1. Vi flettet dem inn og prøvde dem én etter én. Mye av arbeidet med V2 var dermed gjort før jeg rakk å ta lærdommen fra [V1-refleksjonen](ai-reflection.md) i bruk.

## Riktig posisjon, feil holdeplass

På en rute jeg kjører selv, viste appen feil neste holdeplass selv om GPS-posisjonen stemte. Jeg kunne peke ut hvor det gikk galt og hvilken holdeplass som skulle vært vist. Da appen hentet fartsgrensen fra en vei i nærheten, brukte jeg noe jeg tar for gitt som sjåfør. Bussen følger en fast trasé. Jeg ba derfor om at traséen skulle brukes til å avgjøre hvilken vei som var relevant.

Jeg overlot fortsatt mye av programmeringen til KI. Det jeg ble bedre til, var å beskrive konkrete situasjoner fra jobb og be om at de ble testet. Ofte kunne jeg prøve rettelsen på neste skift.

Før prosjektet kjente jeg ikke til automatisert testing. Etter hvert tok jeg selv initiativ til større testkjøringer for å dekke situasjoner jeg vanskelig kunne gjenskape i vanlig drift. Jeg brukte også ulike KI-modeller og separate samtaler for å få flere vurderinger. Likevel var det først på Android-nettbrettet jeg oppdaget at jeg ikke engang fikk lastet opp skiftkortet, selv om testene hadde bestått. Neste gang vil jeg prøve på arbeidsutstyret tidligere og dokumentere beslutningene mens jeg tar dem.

## Hva gir appen meg i hverdagen?

Skiftoversikten er nyttig når skiftet er lastet inn. Men for å hente skiftet må jeg først åpne den eksisterende oversikten. Da har jeg allerede mye av det jeg trenger for å planlegge dagen.

Jeg har størst nytte av kjøremodus, der jeg får avvik, neste holdeplass, fartsgrense og egen fart samlet. Etter det jeg har sett på veien, stoler jeg ikke blindt på opplysningene. Om jeg fortsetter å bruke appen etter jul, er jeg usikker på. Arbeidsmåten har jeg allerede tatt med meg videre. I andre prosjekter bruker jeg mer tid på idémyldring og setter tydeligere grenser for hva KI skal utvikle.

[Sju konkrete beslutninger og tilhørende testbevis](ki-styring-og-beslutninger.md) · [Tilbake til README](../../README.md)
