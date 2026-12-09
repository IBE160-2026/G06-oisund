from json import dumps, loads
from math import cos, radians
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


def road_point(along, across=0):
    return 69.69 + along / 111_195, 18.93 + across / (111_195 * cos(radians(69.69)))


def platform(point):
    return dict(zip(('latitude', 'longitude'), point, strict=True))


@pytest.mark.parametrize('join', [-66, 66])
@pytest.mark.parametrize('split_is_vertex', [False, True])
def test_joined_projection_preserves_directed_geometry(join, split_is_vertex):
    distances = sorted([-180, -120, join, 120, 180] + ([0] if split_is_vertex else []))
    source = tuple(map(road_point, distances))
    join_index = distances.index(join)
    incoming, outgoing = source[:join_index + 1], source[join_index:]
    origin, middle, destination = map(platform, (source[0], road_point(0, 8), source[-1]))

    assert not route_geometry.bounds_path(incoming, origin, middle)
    assert not route_geometry.bounds_path(outgoing, middle, destination)
    before, after = route_geometry.recover_joined_paths(incoming, outgoing, origin, middle, destination)
    split = before[-1]
    assert after[0] == split == pytest.approx(road_point(0), abs=1e-12)
    assert before[:-1] == tuple(point for point in source if point[0] < split[0])
    assert after[1:] == tuple(point for point in source if point[0] > split[0])
    assert route_geometry.bounds_path(before, origin, middle)
    assert route_geometry.bounds_path(after, middle, destination)


@pytest.mark.parametrize(('incoming', 'outgoing', 'middle', 'has_origin'), [
    ([(-180, 0), (66, 0)], [(67, 0), (180, 0)], (0, 8), True),  # gap
    ([(-180, 0), (66, 0)], [(66, 0), (180, 0)], (0, 8), False),  # missing anchor
    ([(-180, 0), (66, 0)], [(66, 0), (180, 0)], (0, 13), True),  # lateral
    ([(-180, 0), (81, 0)], [(81, 0), (180, 0)], (0, 8), True),  # along-path
    ([(-180, 0), (20, 0), (20, 60), (0, 66)], [(0, 66), (180, 66)], (0, 0), True),  # winding road
    ([(-180, 0), (60, 0)], [(60, 0), (180, 0)], (0, 8), True),  # already qualified
    ([(-75, 0), (2, 0), (2, 4), (-66, 4)], [(-66, 4), (-180, 4)], (0, 2), True),  # second pass
    ([(-75, 0), (10, 0), (10, 10), (-70, 10)], [(-70, 10), (-180, 10)], (0, 5), True),  # distant loop
])
def test_joined_projection_requires_unambiguous_corroboration(incoming, outgoing, middle, has_origin):
    before = tuple(road_point(*point) for point in incoming)
    after = tuple(road_point(*point) for point in outgoing)
    origin = platform(before[0]) if has_origin else None
    assert route_geometry.recover_joined_paths(
        before, after, origin, platform(road_point(*middle)), platform(after[-1]),
    ) is None


@pytest.mark.parametrize('persisted', [False, True], ids=['tuples', 'json-arrays'])
def test_coordinate_view_preserves_platforms_original_paths_and_budgets(monkeypatch, persisted):
    initial, origin, vertex, join, next_vertex, destination = map(road_point, (-210, -180, -120, 66, 120, 180))
    unchanged = (initial, origin)
    incoming, outgoing = (origin, vertex, join), (join, next_vertex, destination)
    if persisted:
        unchanged, incoming, outgoing = loads(dumps((unchanged, incoming, outgoing)))
    reference = {
        'activity_id': 'test', 'decision_revision': 1, 'service_date': '2026-12-11',
        'journey_id': 'journey', 'pattern_id': 'pattern', 'line_id': 'TRO:Line:1_550',
        'status': 'compatible', 'start_position': 1, 'end_position': 4,
        'provenance': {'sha256': 'test'},
        'route_paths': {'origin': unchanged, 'middle': incoming, 'destination': outgoing},
        'calls': [{'position': index, 'occurrence_id': name} for index, name in
                  enumerate(('initial', 'origin', 'middle', 'destination'), 1)],
    }
    points = [platform(point) for point in (initial, origin, road_point(0, 8), destination)]
    monkeypatch.setattr(position_coordinates, 'point_for', lambda call, *_: (points[call['position'] - 1], None, None))

    def read_paths():
        calls = position_coordinates.view(reference, 'test')['calls']
        assert [call['coordinates'] for call in calls] == points
        assert reference['route_paths'] == {'origin': unchanged, 'middle': incoming, 'destination': outgoing}
        return [call.get('path_from_previous') for call in calls]

    empty, original, before, after = read_paths()
    assert empty is None
    assert original == unchanged
    assert before[-1] == after[0] == pytest.approx(road_point(0), abs=1e-12)
    with monkeypatch.context() as limits:
        limits.setattr(route_geometry, 'MAX_PATH_POINTS', 3)
        assert read_paths() == [None, unchanged, None, None]
    with monkeypatch.context() as limits:
        limits.setattr(route_geometry, 'MAX_ROUTE_PATH_POINTS', 8)
        assert read_paths() == [None, unchanged, None, None]
    points[2] = platform(join)
    assert read_paths() == [None, unchanged, incoming, outgoing]


@pytest.mark.parametrize(('budget', 'second_attaches'), [(7, False), (12, True)])
def test_recovered_pairs_share_route_point_budget(monkeypatch, budget, second_attaches):
    calls = [{'occurrence_id': str(index), 'coordinates': platform(road_point(distance))}
             for index, distance in enumerate((-180, 0, 180, 200, 380, 560))]
    vertices = tuple(map(road_point, (-180, 66, 180, 200, 446, 560)))
    paths = {str(index): leg for index, leg in enumerate(zip(vertices, vertices[1:]), 1)}
    monkeypatch.setattr(route_geometry, 'MAX_ROUTE_PATH_POINTS', budget)

    position_coordinates.attach_paths(calls, paths)

    assert ['path_from_previous' in call for call in calls] == [
        False, True, True, True, second_attaches, second_attaches,
    ]
