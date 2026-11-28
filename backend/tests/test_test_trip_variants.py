import os
from datetime import date

import pytest
from psycopg.types.json import Jsonb

from app.private_storage import database
from app.test_trip_api import ranked_variants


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
