from xml.etree.ElementTree import fromstring

import pytest

from app import position_coordinates, route_geometry


ORIGIN = 'TRO:ScheduledStopPoint:from'
DESTINATION = 'TRO:ScheduledStopPoint:to'
LINK = 'TRO:ServiceLink:example'
PATH = ((69.68, 18.9), (69.6803, 18.904), (69.681, 18.905))
CALLS = [
    {'scheduled_stop_point_id': ORIGIN, 'occurrence_id': 'first'},
    {'scheduled_stop_point_id': DESTINATION, 'occurrence_id': 'second'},
]


def element(contents):
    return fromstring(f'<netex xmlns="http://www.netex.org.uk/netex" '
                      f'xmlns:gml="http://www.opengis.net/gml/3.2">{contents}</netex>')


def pattern(order=1, link_version=7):
    return element(f'<linksInSequence><ServiceLinkInJourneyPattern order="{order}">'
                   f'<ServiceLinkRef ref="{LINK}" version="{link_version}"/>'
                   '</ServiceLinkInJourneyPattern></linksInSequence>')


def shared(origin=ORIGIN, destination=DESTINATION, destination_version=2, srs='4326',
           count=8, coordinates='69.68 18.9 69.6803 18.904 69.6803 18.904 69.681 18.905'):
    return element(f'<ServiceLink id="{LINK}" version="7">'
                   f'<FromPointRef ref="{origin}" version="1"/><ToPointRef ref="{destination}"'
                   f' version="{destination_version}"/><projections><LinkSequenceProjection>'
                   f'<gml:LineString srsName="{srs}" srsDimension="2"><gml:posList count="{count}"'
                   f' srsDimension="2">{coordinates}</gml:posList></gml:LineString>'
                   '</LinkSequenceProjection></projections></ServiceLink>')


def paths(source, journey_pattern):
    places = {ORIGIN: fromstring('<stop version="1"/>'), DESTINATION: fromstring('<stop version="2"/>')}
    return route_geometry.pattern_paths(journey_pattern, CALLS, route_geometry.service_links(source), places)


def test_route_geometry_binds_order_versions_and_direction():
    assert paths(shared(), pattern()) == {'second': PATH}
    assert paths(shared(), pattern(order=2)) == {}
    assert paths(shared(), pattern(link_version=8)) == {}
    assert paths(shared(origin=DESTINATION, destination=ORIGIN), pattern()) == {}
    assert paths(shared(destination_version=3), pattern()) == {}


@pytest.mark.parametrize('source', [
    shared(srs='3857'),
    shared(count=9),
    shared(count=8, coordinates='NaN 18.9 69.6803 18.904 69.6803 18.904 69.681 18.905'),
    shared(count=8, coordinates='18.9 69.68 18.904 69.6803 18.904 69.6803 18.905 69.681'),
    shared(count=1026, coordinates='69.68 18.9 ' * 513),
])
def test_invalid_geometry_is_omitted_without_inventing_a_path(source):
    assert paths(source, pattern()) == {}


def test_projection_only_exposes_path_inside_frozen_compatible_range(monkeypatch):
    reference = {
        'activity_id': 'test', 'decision_revision': 1, 'service_date': '2026-12-03',
        'journey_id': 'journey', 'pattern_id': 'pattern', 'line_id': 'TRO:Line:1_43',
        'status': 'compatible', 'start_position': 1, 'end_position': 2,
        'provenance': {'sha256': 'test'}, 'route_paths': {'second': PATH},
        'calls': [
            {**CALLS[0], 'position': 1},
            {**CALLS[1], 'position': 2},
        ],
    }
    points = dict(zip(('first', 'second'), (PATH[0], PATH[-1]), strict=True))

    def point_for(call, *_):
        latitude, longitude = points[call['occurrence_id']]
        return {'latitude': latitude, 'longitude': longitude}, None, None

    monkeypatch.setattr(position_coordinates, 'point_for', point_for)
    assert position_coordinates.view(reference, 'test')['calls'][1]['path_from_previous'] == PATH
    points['second'] = (69.64, 18.88)
    assert 'path_from_previous' not in position_coordinates.view(reference, 'test')['calls'][1]
    points['second'] = PATH[-1]
    assert 'path_from_previous' not in position_coordinates.view(reference, 'other')['calls'][1]
    reference['start_position'] = 2
    assert 'path_from_previous' not in position_coordinates.view(reference, 'test')['calls'][0]


def test_old_reference_loads_only_paths_from_the_same_source_day_and_journey(monkeypatch):
    digest = 'a' * 64
    calls = [{**call, 'position': index} for index, call in enumerate(CALLS, 1)]
    reference = {
        'activity_id': 'old', 'decision_revision': 1, 'service_date': '2026-12-03',
        'journey_id': 'journey', 'pattern_id': 'pattern', 'line_id': 'TRO:Line:1_43',
        'status': 'compatible', 'start_position': 1, 'end_position': 2,
        'provenance': {'sha256': digest}, 'calls': calls,
    }
    published = {**reference, 'route_paths': {'second': PATH}}

    class Catalogue:
        def execute(self, sql, parameters):
            assert "provenance->>'sha256'=%s" in sql
            assert parameters == ('journey', '2026-12-03', 'X43', digest)
            return self

        def fetchone(self):
            return {'journey': published}

    def point_for(call, *_):
        latitude, longitude = PATH[0 if call['position'] == 1 else -1]
        return {'latitude': latitude, 'longitude': longitude}, None, None

    monkeypatch.setattr(position_coordinates, 'point_for', point_for)
    before = position_coordinates.view(reference, 'old')
    enriched = position_coordinates.view(reference, 'old', conn=Catalogue())
    assert enriched['calls'][1]['path_from_previous'] == PATH
    assert enriched['route']['basis'] == before['route']['basis']
    published['calls'] = calls[::-1]
    assert position_coordinates.view(reference, 'old', conn=Catalogue()) == before
