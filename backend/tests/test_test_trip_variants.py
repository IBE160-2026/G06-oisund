import os
from datetime import date
from uuid import uuid4

import pytest
from psycopg.types.json import Jsonb

from app.private_storage import database
from app.test_trip_api import ranked_variants
from test_private_access import client, headers, login, synthetic_only, users


@pytest.mark.skipif(os.environ.get('APP_MODE') != 'private-local', reason='Requires PostgreSQL')
def test_test_trip_variants_rank_unique_stop_sequences_by_departures():
    def departure(pattern, direction, stops):
        return {'pattern_id': pattern, 'direction': direction, 'headsign': stops[-1],
                'calls': [{'quay_id': stop, 'name': stop} for stop in stops]}

    inbound = ['Solligården', 'Sentrum', 'Hamna skole øst']
    outbound = list(reversed(inbound))
    short = ['Solligården', 'Hamna skole øst']
    with database() as conn:
        conn.execute('CREATE TEMP TABLE public_route_days (LIKE public.public_route_days) ON COMMIT DROP')
        source = Jsonb({'manifest_revision': 'tromso-city', 'sha256': 'a' * 64})
        for day, journeys in [
            (date(2026, 11, 30), {
                'in-1': departure('weekday', 'inbound', inbound),
                'in-2': departure('weekday', 'inbound', inbound),
                'out-1': departure('return', 'outbound', outbound),
            }),
            (date(2026, 12, 5), {
                'in-3': departure('weekend', 'inbound', inbound),
                'out-2': departure('return', 'outbound', outbound),
                'special': departure('weekend', 'inbound', short),
            }),
        ]:
            conn.execute('INSERT INTO public_route_days VALUES (%s,%s,now(),%s,%s)',
                         (day, '28', source, Jsonb(journeys)))
        routes = ranked_variants(conn, '28')

    assert [(r['stops'], r['direction'], r['journey_id']) for r in routes] == [
        (inbound, 'inbound', 'in-3'),
        (outbound, 'outbound', 'out-2'),
        (short, 'inbound', 'special'),
    ]
    assert all(r['service_date'] == date(2026, 12, 5) for r in routes)


def test_line_550_is_listed_with_its_published_test_route(users):
    from fastapi.testclient import TestClient
    from app.private_main import app

    day = date(2062, 12, 9)
    digest = uuid4().hex * 2
    journey_id = 'TRO:ServiceJourney:fixture-550'
    stops = ['Ringheim', 'Langnes skole']
    source = {'manifest_revision': 'tromso-city', 'sha256': digest}
    journey = {'pattern_id': 'TRO:JourneyPattern:fixture-550', 'direction': 'outbound',
               'headsign': stops[-1], 'calls': [{'name': name, 'quay_id': str(index)}
                                               for index, name in enumerate(stops, 1)]}
    with database() as conn:
        conn.execute('INSERT INTO public_route_days VALUES (%s,%s,now(),%s,%s)',
                     (day, '550', Jsonb(source), Jsonb({})))
    try:
        with TestClient(app) as client:
            assert login(client, users).status_code == 200
            assert '550' not in client.get('/test-trip/lines').json()['lines']
            assert client.get('/test-trip/variants', params={'line_code': '550'}).json()['variants'] == []
            with database() as conn:
                conn.execute("UPDATE public_route_days SET journeys=%s WHERE service_date=%s AND line_code='550'",
                             (Jsonb({journey_id: journey}), day))
            assert '550' in client.get('/test-trip/lines').json()['lines']
            variants = client.get('/test-trip/variants', params={'line_code': '550'})
            assert variants.status_code == 200
            assert variants.json()['variants'][0]['stops'] == stops
            assert client.get('/test-trip/variants', params={'line_code': '450'}).status_code == 422
    finally:
        with database() as conn:
            conn.execute("DELETE FROM public_route_days WHERE service_date=%s AND line_code='550' AND provenance->>'sha256'=%s",
                         (day, digest))


def test_x43_confirmed_stop_replaces_progress_and_rejects_a_late_write(client, users):
    trip = str(uuid4())
    day = '2026-12-02'
    stops = ['Kvaløysletta terminal', 'Bo-i-Nord', 'UiT/Planetariet', 'Oppfølgingsstopp 1', 'Oppfølgingsstopp 2']
    reference = {'activity_id': trip, 'service_date': day, 'decision_revision': 1, 'journey_id': 'FIX:X43',
                 'pattern_id': 'FIX:Inbound', 'status': 'compatible', 'direction': 'inbound', 'headsign': 'Breivika',
                 'start_position': 1, 'end_position': len(stops), 'provenance': {'sha256': 'b' * 64},
                 'calls': [{'position': n, 'occurrence_id': f'X43-{n}', 'name': stop,
                            'scheduled_stop_point_id': f'FIX:P:{n}', 'stop_place_id': f'NSR:StopPlace:{9500+n}',
                            'quay_id': f'NSR:Quay:{9500+n}',
                            'arrival': {'utc': f'{day}T07:00:00Z', 'calendar_time': f'{day}T08:00:00+01:00'}}
                           for n, stop in enumerate(stops, 1)]}
    with database() as conn:
        conn.execute('INSERT INTO private_test_trips VALUES (%s,%s,%s,%s,%s,clock_timestamp(),'
                     "clock_timestamp()+interval '1 day')", (users[1][0], trip, 'X43', Jsonb(reference), 1))
    assert login(client, users, 1).status_code == 200
    assert client.post('/test-trip/reanchor', headers=headers(client), json={
        'id': trip, 'occurrence_id': 'X43-3', 'expected_progress_at': '2026-12-02T07:00:00Z'}).status_code == 404
    assert login(client, users).status_code == 200
    initial = client.get('/test-trip').json()['trip']
    correction = {'id': trip, 'occurrence_id': 'X43-3', 'expected_progress_at': initial['progress_at']}
    assert client.post('/test-trip/reanchor', headers=headers(client),
                       json=correction | {'occurrence_id': 'other-route'}).status_code == 422
    saved = client.post('/test-trip/reanchor', headers=headers(client), json=correction)
    assert saved.status_code == 200, saved.text
    current = saved.json()['trip']
    assert current['id'] == trip and current['position'] == 3
    assert client.post('/test-trip/progress', headers=headers(client), json={
        'id': trip, 'position': 4, 'expected_progress_at': initial['progress_at']}).status_code == 409
    for position in (4, 5):
        accepted = client.post('/test-trip/progress', headers=headers(client), json={
            'id': trip, 'position': position, 'expected_progress_at': current['progress_at']})
        assert accepted.status_code == 200, accepted.text
        current = accepted.json()
        assert current['position'] == position
    assert client.get('/test-trip').json()['trip']['position'] == 5
