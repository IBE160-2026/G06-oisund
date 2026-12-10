from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

from app import route_catalogue
from app.import_route_matching import activity_match, summary


def test_413_is_in_the_published_catalogue_without_loopback(monkeypatch):
    monkeypatch.delenv('PRIVATE_LOOPBACK_DEVELOPMENT', raising=False)
    day = date(2026, 12, 3)
    observed = datetime(2026, 12, 3, tzinfo=UTC)

    class EmptyCatalogue:
        def execute(self, _query, params):
            assert params == (day, '413')
            return self

        def fetchone(self):
            return None

    assert '413' in route_catalogue.CODES
    assert route_catalogue.code_for('TRO:Line:1_413') == '413'
    assert route_catalogue.lookup(EmptyCatalogue(), day, observed, '413')['reasons'] == ['catalogue_missing']
    assert route_catalogue.lookup(None, day, observed, '414')['reasons'] == ['line_outside_network']


def test_dated_coverage_and_exact_match_do_not_expire_with_the_observation():
    service_date = date(2026, 11, 30)
    observed = datetime(2026, 11, 27, 18, 2, 38, tzinfo=UTC)
    content = SimpleNamespace(service_date=service_date)
    activity = SimpleNamespace(id=uuid4(), line='28', trip='1036', direction=None, from_place='Solligården',
                               to_place='Hamna skole øst', start='2026-11-30T10:05:00+01:00',
                               end='2026-11-30T10:49:00+01:00')
    journey = {
        'journey_id': 'TRO:ServiceJourney:1036', 'private_code': '1036', 'direction': 'inbound',
        'headsign': 'Hamna via sentrum',
        'calls': [
            {'position': 1, 'name': 'Solligården', 'headsign': '', 'arrival': None,
             'departure': {'utc': '2026-11-30T09:05:00+00:00'}},
            {'position': 2, 'name': 'Hamna skole øst', 'headsign': '', 'departure': None,
             'arrival': {'utc': '2026-11-30T09:49:00+00:00'}},
        ],
    }
    row = {'observed_at': observed, 'provenance': {'provider': 'Entur'}, 'journeys': {'trip': journey}}

    class Catalogue:
        def execute(self, _query, params):
            assert params == (service_date, '28')
            return self

        def fetchone(self):
            return row

    conn = Catalogue()
    for hours, state in ((12, 'available'), (48, 'stale')):
        outcome, match = activity_match(conn, content, activity, observed + timedelta(hours=hours), {})
        result = summary(activity.id, outcome, match)
        assert (result['outcome'], result['source_state'], result['destination']) == ('matched', state, 'Hamna via sentrum')

    activity.direction = 'Utgående'
    assert activity_match(conn, content, activity, observed, {}) == ('conflicting-facts', None)
    activity.direction = None
    row['journeys']['other'] = {**journey, 'journey_id': 'TRO:ServiceJourney:1036-other'}
    assert activity_match(conn, content, activity, observed, {}) == ('ambiguous', None)
    row = None
    assert activity_match(conn, content, activity, observed, {}) == ('catalogue-missing', None)
