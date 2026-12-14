#Requires -Version 7.2
# Kjøres med pwsh -File fra prøveguiden. Bruk bare den isolerte teststakken.
$ErrorActionPreference = 'Stop'
$env:COMPOSE_PROJECT_NAME = 'ibe160-sensor-fart-demo'
$env:V2_FIELD_UI = 'http://127.0.0.1:19741'
$env:V2_FIELD_API = 'http://127.0.0.1:19743'
Push-Location (Join-Path $PSScriptRoot '../frontend')
try {
    $container = "$($env:COMPOSE_PROJECT_NAME)-private-api-1"
    $mode = docker exec $container printenv PRIVATE_TEST_PROJECT
    if ($LASTEXITCODE -or $mode -ne 'ibe160-private-tests') { throw 'Start prøveprosjektet i Test-modus.' }
    $api = docker port $container 8000/tcp
    if ($LASTEXITCODE -or $api -ne '127.0.0.1:19743') { throw 'Feil prøveport.' }
    Write-Host 'SIMULERING – kontrollert veggrunnlag og GPS i Edge. Ingen tur i trafikk.'
    node node_modules/@playwright/test/cli.js test -c playwright.config.ts v2-field-fixes.spec.ts --grep 'test trip keeps the selected road' --headed --reporter=list --output=../tmp/sensor-fart
    if ($LASTEXITCODE) { throw 'Fartsprøven feilet. Se prøveresultatet over.' }
} finally {
    Pop-Location
}
