from datetime import date
import json
from types import SimpleNamespace
from zipfile import ZipFile

import pytest

from app import road_area_evidence
from app.road_area_evidence import edges, registered_speed


DAY = date(2026, 12, 10)
BOX = (18.7, 69.59, 19.14, 69.77)


def span(speed=70, start=0, end=1, kind=105, lanes=None, **validity):
    return {'type': kind, 'start': start, 'end': end, 'speed': speed,
            'lanes': [] if lanes is None else lanes, 'orientation': 'MOT',
            'valid_from': '2024-07-08', 'valid_until': None, **validity}


def road(reference, sequence, origin, destination, fields, **changes):
    return {'referanse': reference, 'veglenkesekvensid': sequence, 'startnode': origin, 'sluttnode': destination,
            'startposisjon': 0, 'sluttposisjon': 1, 'feltoversikt': fields, 'lengde': 12,
            'geometri': {'srid': 4326, 'wkt': 'LINESTRING (69.68 18.92, 69.6801 18.9201)'},
            'metadata': {'startdato': '2024-07-08'}, **changes}


def test_airport_roundabout_keeps_lane_free_exit_and_both_directions():
    rows = [road('1125950-1-10', 1125950, '3251244', '3251245', ['1', '3']),
            road('1125950-11-10', 1125950, '3251245', '1138789', ['1', '3']),
            road('1126506-1-8', 1126506, '3251245', '2834984', [], lengde=4.042,
                 superstedfesting={'veglenkesekvensid': 1125938, 'startposisjon': 0,
                                   'sluttposisjon': .05021067, 'retning': 'MED'})]
    result, rejected = edges(rows, {1125950: [span()], 1125938: [span(50)]}, {}, BOX, DAY)
    assert not rejected
    by_id = {row['id']: row for row in result}
    incoming = by_id['1125950-1-10-med']
    assert incoming['kmh'] == 70
    assert incoming['successors'] == ['1125950-11-10-med', '1126506-1-8-med']
    outward, reverse = (by_id['1126506-1-8-' + suffix] for suffix in ('med', 'mot'))
    assert (outward['from'], outward['to'], reverse['from'], reverse['to']) == ('3251245', '2834984', '2834984', '3251245')
    assert not outward['direction_verified'] and not reverse['direction_verified']
    assert outward['kmh'] is None and reverse['kmh'] is None
    assert outward['parent_evidence']['kmh'] == 50
    assert outward['id'] not in reverse['successors']


def test_unusable_geometry_preserves_the_connection_at_known_endpoints():
    rows = [road('main', 1, 'a', 'b', ['1']), road('onward', 2, 'b', 'c', ['1']),
            road('exit', 3, 'b', 'd', [], geometri={'srid': 4326, 'wkt': 'LINESTRING (69.68 18.92)'}),
            road('unrelated', 4, 'e', 'f', ['2K'])]
    result, rejected = edges(rows, {1: [span()], 2: [span(50)], 4: [span(30)]}, {}, BOX, DAY)
    by_id = {row['id']: row for row in result}
    assert rejected == {'unresolved_geometry_or_endpoints': 1}
    assert by_id['main-med']['successors'] == ['exit-unresolved', 'onward-med']
    assert by_id['main-med']['kmh'] == 70
    assert by_id['unrelated-mot']['kmh'] == 30


def test_self_loop_is_a_possible_continuation_even_with_an_exit():
    rows = [road('loop', 1, 'junction', 'junction', ['1']), road('exit', 2, 'junction', 'out', ['1'])]
    graph, _ = edges(rows, {1: [span(50)], 2: [span(30)]}, {}, BOX, DAY)
    assert graph[0]['successors'] == ['exit-med', 'loop-med']


def test_parent_variable_limit_disables_current_child_candidate():
    rows = [road('child', 1, 'a', 'b', ['1'], superstedfesting={
        'veglenkesekvensid': 2, 'startposisjon': .3, 'sluttposisjon': .5, 'retning': 'MOT',
    })]
    graph, _ = edges(rows, {1: [span()], 2: [span()]}, {2: [span(60, start=.4, kind=721)]}, BOX, DAY)
    assert graph[0]['direction_verified']
    assert graph[0]['kmh'] is None
    assert graph[0]['speed_basis'] == 'parent-variable-limit'


def test_exact_dated_direction_rule_can_resolve_a_lane_free_link():
    rows = [road('connector', 1, 'a', 'b', [])]
    rule = dict(span(kind=977), orientation='MED')
    graph, _ = edges(rows, {1: [span(50)]}, {}, BOX, DAY, direction_index={1: [rule]})
    assert [(edge['id'], edge['direction_basis'], edge['kmh']) for edge in graph] == [
        ('connector-med', 'registered-direction-rule', 50),
    ]


@pytest.mark.parametrize('rules', [
    [dict(span(kind=977, end=.5), orientation='MED')],
    [dict(span(kind=977), orientation='MED'), span(kind=977)],
    [span(kind=977)],
])
def test_partial_or_conflicting_restriction_keeps_both_possible_directions(rules):
    rows = [road('connector', 1, 'a', 'b', ['1'])]
    graph, _ = edges(rows, {1: [span(50)]}, {}, BOX, DAY, direction_index={1: rules})
    assert {edge['id'] for edge in graph} == {'connector-med', 'connector-mot'}
    assert all(edge['kmh'] is None and edge['direction_basis'] == 'unresolved-direction-rule' for edge in graph)


@pytest.mark.parametrize('records,expected', [
    ([span(end=.5), span(start=.5)], (70, 'registered-static')),
    ([span(end=.5), span(50, start=.5)], (None, 'change-within-edge')),
    ([span(end=.4), span(start=.5)], (None, 'incomplete-limit')),
    ([span(), span(50, start=.5)], (None, 'conflicting-limits')),
    ([span(), span(60, kind=721)], (None, 'variable-limit')),
    ([span(), span(60, lanes=['2'])], (None, 'field-specific')),
    ([span(), span(60, valid_until='2026-12-10')], (70, 'registered-static')),
    ([span(50, effective_dates=['2026-12-11'])], (None, 'incomplete-limit')),
    ([span(valid_from=None)], (None, 'unresolved-validity')),
    ([span(start=-.1, end=1.1)], (None, 'invalid-placement')),
    ([span(), span(start=None)], (None, 'invalid-placement')),
])
def test_registered_speed_requires_exact_dated_general_coverage(records, expected):
    assert registered_speed(0, 1, records, DAY) == expected


def test_audit_checks_parent_evidence_and_preserves_unknown():
    from app.road_area_audit import expected_limit

    mapping = {'veglenkesekvensid': 2, 'startposisjon': .1, 'sluttposisjon': .2, 'retning': 'MED'}
    lane = road('lane', 1, 'a', 'b', ['1'], superstedfesting=mapping)
    graph, _ = edges([lane], {2: [span(60)]}, {}, BOX, DAY)
    assert expected_limit(graph[0], DAY, []) == (60, 'registered-parent')
    assert expected_limit(graph[0] | {'direction_verified': False}, DAY, []) == (None, 'unresolved-direction')
    conflict, _ = edges([lane], {1: [span(30)], 2: [span(60)]}, {}, BOX, DAY)
    assert expected_limit(conflict[0], DAY, []) == (None, 'parent-unresolved-or-different')


@pytest.mark.parametrize('remaining', [0, 7])
def test_source_budget_is_shared_across_pages_and_series(monkeypatch, tmp_path, remaining):
    def page(total, rows, cursor=None):
        metadata = {'antall': total, 'returnert': len(rows)}
        if cursor:
            metadata['neste'] = {'start': cursor}
        return json.dumps({'metadata': metadata, 'objekter': rows}).encode()

    pages = [
        page(2, [road('first', 1, 'a', 'b', ['1'])], 'next'),
        page(2, [road('second', 2, 'b', 'c', ['1'])]),
        page(0, []), page(0, []), page(0, []),
    ]
    requests, reads, closed = [], [], []

    class Response:
        status = 200
        headers = {}

        def __enter__(self):
            return self

        def __exit__(self, *error):
            closed.append(self)

        def read(self, maximum):
            reads.append(maximum)
            return pages[len(requests) - 1][:maximum]

    def open_request(request, *, timeout):
        requests.append(request.full_url)
        return Response()

    monkeypatch.setattr(road_area_evidence, 'build_opener', lambda *_: SimpleNamespace(open=open_request))
    budget = sum(map(len, pages[:2])) + remaining
    monkeypatch.setattr(road_area_evidence, 'MAX_SOURCE_BYTES', budget)
    path = tmp_path / 'area.zip'
    with pytest.raises(ValueError, match='collection exceeded the source byte limit'):
        road_area_evidence.collect_area(DAY, BOX, path)
    assert not path.exists()
    assert 'start=next' in requests[1]
    assert len(closed) == len(requests) == 2 + bool(remaining)
    assert reads[:2] == [budget + 1, budget - len(pages[0]) + 1]
    if remaining:
        assert reads[2] == remaining + 1
        assert '/105?' in requests[2]

    requests.clear()
    monkeypatch.setattr(road_area_evidence, 'MAX_SOURCE_BYTES', sum(map(len, pages)))
    report = road_area_evidence.collect_area(DAY, BOX, path)
    assert report['network_rows'] == 2 and report['object_counts'] == {105: 0, 721: 0, 977: 0}
    with ZipFile(path) as archive:
        assert archive.read('network-01.json') == pages[1]
        assert archive.read('977-00.json') == pages[-1]
