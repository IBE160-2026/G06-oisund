"""The public road situation feed contributes restrictions, never numeric limits."""

from datetime import UTC, datetime, timedelta
from copy import deepcopy
from email.utils import format_datetime
import json

import pytest

from app import road_situation_source as situations


NOW = datetime(2026, 11, 30, 8, tzinfo=UTC)


def snapshot():
    return {
        'type': 'FeatureCollection', 'numberMatched': 1, 'numberReturned': 1, 'totalFeatures': 1,
        'timeStamp': NOW.isoformat(),
        'crs': {'type': 'name', 'properties': {'name': 'urn:ogc:def:crs:EPSG::4326'}},
        'features': [{'type': 'Feature', 'geometry': {'type': 'LineString',
                                                     'coordinates': [[18.925, 69.668], [18.945, 69.645]]},
                      'properties': {'@featureType': 'geoJsonSituationSimple', 'recordId': 'report-1',
                                     'situationId': 'public-roadwork-1', 'roadNumber': 'F862',
                                     'startTime': (NOW - timedelta(days=1)).isoformat(),
                                     'endTime': (NOW + timedelta(hours=1)).isoformat(), 'speedLimit': 30}}],
    }


def parse(value, now=NOW):
    return situations.parse(json.dumps(value).encode(), format_datetime(NOW, usegmt=True), now)


def test_dated_bounds_are_local_even_on_a_shared_road():
    result = parse(snapshot())
    event, = result['events']
    assert event['road'] == 'F862'
    assert 'speedLimit' not in event and 'kmh' not in event
    assert situations.active([event], NOW) == [event]
    assert situations.active([event], NOW + timedelta(hours=1)) == []
    assert situations.affects(event, 'FV862 S1D1 m1234', [18.93, 69.66, 18.94, 69.67])
    assert not situations.affects(event, 'FV862 S1D1 m3210', [18.73, 69.63, 18.75, 69.65])


def test_only_snapshots_fetched_for_current_field_can_qualify_limits():
    from urllib.parse import parse_qs, urlsplit
    from app.road_area_catalogue import BOX

    cql = parse_qs(urlsplit(situations.url()).query)['CQL_FILTER'][0]
    west, south, east, north = BOX
    for longitude, latitude in ((west, south), (east, south), (east, north), (west, north)):
        assert f'{longitude:.2f} {latitude:.2f}' in cql
    assert south < 69.529149 < north
    assert west < 19.210386 < east and south < 69.765039 < north

    class Source:
        def __init__(self, url):
            self.url = url

        def execute(self, sql, parameters):
            assert 'source_url = %s' in sql
            assert parameters[0] == NOW
            self.match = self.url == parameters[1]
            return self

        def fetchone(self):
            return {'events': parse(snapshot())['events'], 'observed_at': NOW} if self.match else None

    previous = situations.url().replace('19.22', '19.16')
    assert situations.latest(Source(previous), NOW) == ([], None)
    events, lease = situations.latest(Source(situations.url()), NOW)
    assert len(events) == 1 and lease == NOW + situations.LEASE


def test_incomplete_or_stale_receipt_is_rejected():
    with pytest.raises(ValueError, match='incomplete'):
        parse({**snapshot(), 'numberMatched': 2})
    with pytest.raises(ValueError, match='freshness'):
        parse(snapshot(), NOW + timedelta(minutes=6))
    value = snapshot()
    value['features'][0]['geometry']['coordinates'] = [[69.668, 18.925], [69.645, 18.945]]
    with pytest.raises(ValueError, match='outside the requested'):
        parse(value)
    value['features'][0]['geometry']['coordinates'] = [18.925, 69.668]
    with pytest.raises(ValueError, match='coordinates'):
        parse(value)


def test_same_record_can_publish_distinct_restriction_and_exception_features():
    first = snapshot()['features'][0] | {'id': 'public-feature-1'}
    second = deepcopy(first)
    second['id'] = 'public-feature-2'
    second['properties']['forVehicleOnlyValidFor'] = 'emergencyServices'
    second['geometry']['coordinates'] = [[18.925, 69.668], [18.947, 69.646]]
    value = snapshot() | {'numberMatched': 2, 'numberReturned': 2, 'totalFeatures': 2,
                          'features': [first, second]}
    records = parse(value)['events']
    assert len({event['record'] for event in records}) == 2
    assert len({event['revision'] for event in records}) == 2
    assert all(event['record'] != first['properties']['recordId'] for event in records)
    assert parse(value | {'features': [second, first]})['events'] == records
    second['id'] = first['id']
    with pytest.raises(ValueError, match='invalid identity'):
        parse(value)
    second['id'] = 'public-feature-2'
    second['properties']['situationId'] = 'different-situation'
    with pytest.raises(ValueError, match='invalid identity'):
        parse(value)


def test_reported_line_excludes_distant_roads_inside_its_box():
    event, = parse(snapshot())['events']
    assert situations.affects_edge(event, 'FV862', [[18.926, 69.666], [18.927, 69.666]])
    assert not situations.affects_edge(event, 'FV862', [[18.926, 69.646], [18.927, 69.646]])


def test_long_geometry_spends_the_budget_only_near_the_road():
    value = snapshot()
    geometry = value['features'][0]['geometry']
    geometry['coordinates'] = [[18.90 + i * .0002, 69.61 + i * .0002] for i in range(128)]
    event, = parse(value)['events']
    groups = situations.geometry_groups(event)
    assert len(groups) == 8
    assert groups[0][1][-1] == groups[1][1][0]
    budget = situations.GeometryBudget(100)
    nearby = [[18.9031, 69.6133], [18.9033, 69.6131]]
    distant = [[18.904, 69.626], [18.905, 69.627]]
    assert situations.affects_edge(event, 'FV862', nearby, budget=budget, groups=groups)
    assert not situations.affects_edge(event, 'FV862', distant, budget=budget, groups=groups)
    assert budget.remaining > 0


def test_geometry_budgets_mark_unknown_and_preserve_ordinary_matching(monkeypatch):
    monkeypatch.setattr(situations, 'MAX_EVENT_POINTS', 2)
    monkeypatch.setattr(situations, 'MAX_SNAPSHOT_POINTS', 4)
    feature = snapshot()['features'][0]
    normal, = parse(snapshot())['events']
    near = [[18.926, 69.666], [18.927, 69.666]]
    far = [[18.926, 69.646], [18.927, 69.646]]
    assert situations.affects_edge(normal, 'FV862', near, budget=situations.GeometryBudget(5))
    assert not situations.affects_edge(normal, 'FV862', far, budget=situations.GeometryBudget(5))
    assert situations.affects_edge(normal, 'FV862', far, budget=situations.GeometryBudget(4))
    reviewed = normal | {'speed_management': True}
    evidence = {reviewed['record']: reviewed['revision']}
    assert not situations.affects_edge(reviewed, 'FV862', near, budget=situations.GeometryBudget(1), reviewed=evidence)
    assert situations.affects_edge(reviewed, 'FV862', near, budget=situations.GeometryBudget(0), reviewed=evidence)

    value = snapshot() | {'numberMatched': 3, 'numberReturned': 3, 'totalFeatures': 3}
    extra = deepcopy(feature)
    extra['properties']['recordId'] = 'report-2'
    extra['geometry']['coordinates'].append([18.95, 69.65])
    final = deepcopy(feature)
    final['properties']['recordId'] = 'report-3'
    value['features'] = [feature, extra, final]
    original, oversized, beyond_total = parse(value)['events']
    assert original == normal
    for event in (oversized, beyond_total):
        assert event['geometry_unqualified']
        assert event['bounds'] == situations.FIELD
        assert event['linework'] is None
        assert situations.affects_edge(event, 'FV862', far)


def test_legacy_geometry_uses_saved_bounds_when_over_budget(monkeypatch):
    normal, = parse(snapshot())['events']
    monkeypatch.setattr(situations, 'MAX_EVENT_POINTS', 1)
    event, = situations.bounded_events([normal])
    assert event['geometry_unqualified'] and event['linework'] is None
    assert event['bounds'] == normal['bounds']
    assert situations.affects_edge(event, 'FV862', [[18.926, 69.646], [18.927, 69.646]])
    assert not situations.affects_edge(event, 'FV862', [[18.73, 69.63], [18.75, 69.64]])



def test_only_complete_structured_periods_narrow_situation_validity():
    from app.road_situation_source import active, active_periods, next_change

    begin = datetime(2026, 12, 2, 6, tzinfo=UTC)
    end = begin + timedelta(days=2, hours=14)
    first = begin + timedelta(hours=14)
    second = begin + timedelta(days=1)
    data = {'numPeriods': 2, 'activePeriods':
            f'[{begin.isoformat()},{first.isoformat()}][{second.isoformat()},{end.isoformat()}]'}
    periods = active_periods(data, begin, end)
    event = {'start': begin.isoformat(), 'end': end.isoformat(), 'periods': periods}
    pause = begin + timedelta(hours=18)
    assert active([event], pause) == []
    assert next_change([event], pause) == second
    assert active([event], second) == [event]
    assert next_change([event], second) == end
    assert active_periods({**data, 'numPeriods': 3}, begin, end) is None
    assert active([event | {'periods': None}], pause)
