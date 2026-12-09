"""Dated limits and authenticated road-area selection in private test storage."""

from datetime import UTC, datetime, timedelta
from contextlib import closing
import json
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app.road_area_catalogue import OSLO, approved_limits, publish, registered_limits
from app import road_situation_source
from app.private_storage import database
from test_private_access import client, login, pytestmark, synthetic_only, users


@pytest.fixture
def clocked_area(monkeypatch):
    from app import road_area_api
    from app.private_main import app

    now = datetime(2061, 3, 13, 11, tzinfo=UTC)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now.astimezone(tz) if tz else now.replace(tzinfo=None)

    monkeypatch.setattr(road_area_api, 'datetime', Clock)
    with closing(TestClient(app)) as client:
        yield client, now


def test_area_uses_only_current_oslo_date_and_latest_observation(clocked_area, users, monkeypatch, tmp_path):
    from app import road_area_api, road_area_evidence
    from app.road_area_catalogue import BOX

    monkeypatch.setattr(road_area_api, 'relevant_situations', lambda *_: ([], None, None))
    client, now = clocked_area
    today = now.astimezone(OSLO).date()
    observed = now - timedelta(minutes=20)
    assert client.get('/road-areas/tromsoya').status_code == 401
    assert login(client, users).status_code == 200
    assert client.get('/road-areas/bogus').status_code == 422
    revisions = []
    try:
        for day, age, listed in ((today, 2, 'first'), (today, 1, 'recent'),
                                  (today - timedelta(days=1), 0, 'yesterday'), (today, 3, 'older')):
            stamp = observed - timedelta(minutes=age)
            revision = uuid4().hex * 2
            revisions.append(revision)
            source = {'sha256': revision, 'revision': revision}
            data = {'tromsoya': {'id': listed, 'revision': revision, 'packages': [{'edges': [{'kmh': None}]}]}}
            publish(day, stamp, stamp, source, data)
            publish(day, stamp, stamp, source, data)
        response = client.get('/road-areas/tromsoya')
        assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
        compressed = client.get('/road-areas/tromsoya', headers={'Accept-Encoding': 'gzip'})
        assert compressed.headers['content-encoding'] == 'gzip' and compressed.json() == response.json()
        identity = client.get('/road-areas/tromsoya', headers={'Accept-Encoding': 'gzip;q=0'})
        assert 'content-encoding' not in identity.headers and identity.json() == response.json()
        assert response.json() == {'status': 'qualified', 'manifest': {'id': 'recent', 'revision': revisions[1], 'packages': [
            {'edges': [{'kmh': None}]},
        ]}, 'confirmed': 0}
        assert client.get('/road-areas/fastlandet').json() == {'status': 'road-unqualified'}
        assert client.get('/road-areas/tromsoya/revision').json() == {'revision': revisions[1]}
        monkeypatch.setattr(road_area_evidence, 'MAX_SOURCE_BYTES', 0)
        path = tmp_path / 'aborted.zip'
        with pytest.raises(ValueError, match='source byte limit'):
            road_area_evidence.collect_area(today, BOX, path)
        assert not path.exists()
        assert client.get('/road-areas/tromsoya').json() == response.json()
        with database() as conn:
            assert conn.execute('SELECT count(*) AS count FROM public_road_area_versions WHERE revision=ANY(%s)',
                                (revisions,)).fetchone()['count'] == len(revisions)
        expired_revision = uuid4().hex * 2
        revisions.append(expired_revision)
        expired = {'id': 'tromsoya', 'checkedAt': observed.isoformat(), 'retrievedAt': observed.isoformat(),
                   'validUntil': (now - timedelta(minutes=1)).isoformat(),
                   'packages': [{'edges': [{'kmh': 30, 'confirmedTransitions': ['next']}]}]}
        source = {'sha256': expired_revision, 'revision': expired_revision}
        publish(today, observed, observed, source, {'tromsoya': expired})
        result = client.get('/road-areas/tromsoya').json()
        assert result['confirmed'] == 0
        assert result['sourceIssue'] == 'nvdb-stale'
        assert result['manifest']['packages'][0]['edges'] == [{'kmh': None}]
        assert datetime.fromisoformat(result['manifest']['validUntil']).date() == today + timedelta(days=1)

        conflict = uuid4().hex * 2
        revisions.append(conflict)
        with pytest.raises(ValueError, match='Conflicting'):
            publish(today, observed, observed, {'sha256': conflict, 'revision': conflict},
                    {'fastlandet': expired, 'tromsoya': expired})
        assert client.get('/road-areas/fastlandet/revision').json() == {'revision': None}
    finally:
        with database() as conn:
            conn.execute('DELETE FROM public_road_area_versions WHERE revision=ANY(%s)', (revisions,))


def test_stale_road_situation_explains_unconfirmed_registered_limits(clocked_area, users, monkeypatch):
    from app import road_area_api

    client, now = clocked_area
    assert login(client, users).status_code == 200
    revision = uuid4().hex * 2
    stamp = now - timedelta(minutes=2)
    end = now + timedelta(hours=1)
    source = {'sha256': revision, 'revision': revision}
    manifest = {'id': 'tromsoya', 'revision': revision, 'registeredInteriors': True,
                'checkedAt': stamp.isoformat(), 'retrievedAt': stamp.isoformat(), 'validUntil': end.isoformat(),
                'packages': [{'edges': [{'id': 'bridge', 'kmh': None, 'registeredKmh': 60}]}]}
    try:
        publish(now.date(), stamp, stamp, source, {'tromsoya': manifest})
        monkeypatch.setattr(road_area_api, 'relevant_situations', lambda *_: ([], None, None))
        stale = client.get('/road-areas/tromsoya').json()
        assert stale['sourceIssue'] == 'situation-stale' and stale['confirmed'] == 0
        monkeypatch.setattr(road_area_api, 'relevant_situations', lambda *_: ([], now + timedelta(minutes=4), None))
        fresh = client.get('/road-areas/tromsoya').json()
        assert 'sourceIssue' not in fresh
        assert fresh['manifest']['packages'][0]['edges'][0]['kmh'] == 60
    finally:
        with database() as conn:
            conn.execute('DELETE FROM public_road_area_versions WHERE revision=%s', (revision,))


def test_pilot_chooses_a_coherent_publication_and_connects_area_edges(clocked_area, users, monkeypatch):
    from app import road_area_api
    from app.road_area_catalogue import AREAS

    monkeypatch.setattr(road_area_api, 'relevant_situations', lambda *_: ([], None, None))
    client, now = clocked_area
    day = now.date()
    def edge(number):
        return {'id': str(number), 'kmh': None, 'shape': [[18.9, 69.6], [19, 69.6]],
                'successors': [str(number + 1)] if number < 4 else []}

    assert client.get('/road-areas/pilot').status_code == 401
    assert login(client, users).status_code == 200
    assert client.get('/road-areas/pilot').json() == {'status': 'road-unqualified'}
    revisions = [uuid4().hex * 2 for _ in range(2)]
    try:
        for index, revision in enumerate(revisions):
            observed = now - timedelta(minutes=2 - index)
            source = {'sha256': revision, 'revision': revision}
            batch = {area: {'id': area, 'profile': 'NVDB-AREA-1', 'revision': revision, 'path': [],
                            'packages': [{'edges': [edge(number), edge(number + 1)]}]}
                     for number, area in enumerate(AREAS, 1)}
            if index == 1:
                batch.pop('kvaloya')
            publish(day, observed, observed, source, batch)
        result = client.get('/road-areas/pilot').json()
        assert result['status'] == 'qualified'
        manifest = result['manifest']
        assert manifest['revision'] == revisions[0]
        assert len(manifest['packages']) == 1
        actual = {e['id']: e for e in manifest['packages'][0]['edges']}
        assert actual == {str(number): edge(number) for number in range(1, 5)}
        assert client.get('/road-areas/pilot/revision').json() == {'revision': revisions[0]}
        assert client.get('/road-areas/fastlandet/revision').json() == {'revision': revisions[1]}
    finally:
        with database() as conn:
            conn.execute('DELETE FROM public_road_area_versions WHERE revision=ANY(%s)', (revisions,))


def test_daily_refresh_requires_the_current_box_and_package_format(clocked_area):
    from app.road_area_catalogue import AREAS, BOX, PACKAGE_FORMAT, PREVIOUS_PACKAGE_FORMAT, current_day_ready

    _, now = clocked_area
    day = now.astimezone(OSLO).date()
    wrong_box, legacy, previous, current, later = (uuid4().hex * 2 for _ in range(5))
    manifests = {area: {'id': area, 'registeredFixed': True} for area in AREAS}
    try:
        previous_box = [18.70, 69.54, 19.14, 69.77]
        observed = now - timedelta(minutes=2)
        publish(day, observed, observed, {'sha256': wrong_box, 'revision': wrong_box, 'box': previous_box,
                                         'package_format': PACKAGE_FORMAT}, manifests)
        assert not current_day_ready(now)
        observed += timedelta(minutes=1)
        old_source = {'sha256': legacy, 'revision': legacy, 'box': BOX, 'review': None}
        publish(day, observed, observed, old_source, manifests)
        assert not current_day_ready(now)
        observed += timedelta(seconds=10)
        previous_source = {**old_source, 'revision': previous, 'package_format': PREVIOUS_PACKAGE_FORMAT}
        publish(day, observed, observed, previous_source, manifests)
        assert not current_day_ready(now)
        new_source = {**old_source, 'revision': current, 'package_format': PACKAGE_FORMAT}
        with pytest.raises(ValueError, match='Conflicting'):
            publish(day, observed, observed, new_source | {'sha256': current}, manifests)
        with pytest.raises(ValueError, match='Conflicting'):
            publish(day, observed, observed, new_source | {'review': {'changed': True}}, manifests)
        publish(day, observed, observed, new_source, manifests)
        assert current_day_ready(now)
        with pytest.raises(ValueError, match='Conflicting'):
            publish(day, observed, observed, previous_source, manifests)
        observed += timedelta(seconds=10)
        publish(day, observed, observed, old_source | {'revision': later}, manifests)
        assert not current_day_ready(now)
    finally:
        with database() as conn:
            conn.execute('DELETE FROM public_road_area_versions WHERE revision=ANY(%s)',
                         ([wrong_box, legacy, previous, current, later],))


def test_registered_node_transitions_require_source_and_geometric_continuity(clocked_area, monkeypatch):
    from app import road_area_catalogue as catalogue
    from app.road_area_evidence import edges
    from test_road_area_evidence import road, span

    _, now = clocked_area
    observed = now - timedelta(minutes=1)
    day = now.astimezone(OSLO).date()

    def link(name, sequence, origin, destination, start, end, **changes):
        return road(name, sequence, origin, destination, ['1', '2'],
                    geometri={'srid': 4326, 'wkt': f'LINESTRING ({start}, {end})'}, **changes)

    approach = link('approach', 1, 'a', 'j', '69.680 18.924', '69.681 18.924', sluttposisjon=.5)
    through = link('through', 1, 'j', 'b', '69.681 18.924', '69.682 18.924', startposisjon=.5)
    exit_road = link('exit', 2, 'j', 'c', '69.681 18.924', '69.681 18.929')
    source = {1: [span(40, end=.5), span(30, start=.5)], 2: [span(50)]}
    graph, rejected = edges([approach, through, exit_road], source, {}, catalogue.BOX, day)
    assert not rejected
    monkeypatch.setattr(catalogue, 'read_source', lambda *args, **kw: (day, observed, observed, graph, []))
    raw = b'frozen registered limit objects and directed network'
    prepared = catalogue.prepare_bytes(raw, b'', now=now)
    by_id = {edge['id']: edge for edge in prepared[4]['tromsoya']['packages'][0]['edges']}
    assert by_id['approach-med']['successors'] == ['exit-med', 'through-med']
    assert by_id['approach-med']['confirmedTransitions'] == ['through-med']
    assert by_id['through-mot']['confirmedTransitions'] == ['approach-mot']
    assert 'confirmedTransitions' not in by_id['exit-mot']

    review = {
        'source_sha256': prepared[3]['sha256'], 'effective_date': day.isoformat(),
        'checked_at': now.isoformat(), 'valid_until': (now + timedelta(hours=1)).isoformat(),
        'limits': {
            'approach-med': {'kmh': 40, 'basis': 'registered', 'evidence': 'Dated approach evidence'},
            'exit-med': {'kmh': 50, 'basis': 'registered', 'evidence': 'Dated exit evidence'},
        },
        'transitions': {'approach-med': {'exit-med': 'Reviewed directional sign at the exit'}},
    }
    reviewed = catalogue.prepare_bytes(raw, json.dumps(review).encode(), now=now)
    reviewed_edges = {edge['id']: edge for edge in reviewed[4]['tromsoya']['packages'][0]['edges']}
    assert reviewed_edges['approach-med']['confirmedTransitions'] == ['exit-med']
    assert reviewed_edges['through-mot']['confirmedTransitions'] == ['approach-mot']

    target = next(edge for edge in graph if edge['id'] == 'through-med')
    origin = next(edge for edge in graph if edge['id'] == 'approach-med')
    registered = registered_limits(graph)
    assert 'approach-med' not in catalogue.registered_transitions(graph, registered, {'through-med': 30})
    for invalid in ({'shape': [[18.926, 69.681], *target['shape'][1:]]},
                    {'from': 'unconnected'}, {'start': .51},
                    {'speed_basis': 'incomplete-limit'}):
        variant = [{**edge, **invalid} if edge is target else edge for edge in graph]
        assert origin['id'] not in catalogue.registered_transitions(variant, registered, {})

    variable, _ = edges([approach, through, exit_road], source, {1: [span(30, start=.5, kind=721)]},
                        catalogue.BOX, day)
    assert not catalogue.registered_transitions(variable, registered_limits(variable), {})


def test_registered_numbered_road_requires_a_unique_through_connection():
    from app.road_area_catalogue import BOX, registered_transitions
    from app.road_area_evidence import edges
    from test_road_area_evidence import DAY, road, span

    def link(name, sequence, origin, destination, start, end):
        return road(name, sequence, origin, destination, ['1'], typeVeg_sosi='Enkel bilveg',
                    detaljnivå='Vegtrase', vegsystemreferanse={'kortform': 'FV862 S1D1 m100'},
                    geometri={'srid': 4326, 'wkt': f'LINESTRING ({start}, {end})'})

    approach = link('regular', 1, 'a', 'j', '69.680 18.924', '69.681 18.924')
    continuation = link('continuation', 2, 'j', 'b', '69.681 18.924', '69.682 18.924')
    competing = link('connector', 3, 'j', 'c', '69.681 18.924', '69.682 18.925')
    speeds = {1: [span(60)], 2: [span(50)], 3: [span(30)]}
    for rows, expected in (([approach, continuation], {'regular-med': {'continuation-med'}}),
                           ([approach, continuation, competing], {})):
        graph, _ = edges(rows, speeds, {}, BOX, DAY)
        assert registered_transitions(graph, registered_limits(graph), {}) == expected


def test_generated_split_reaches_authenticated_pilot_with_directed_transitions(clocked_area, users, monkeypatch):
    from app import road_area_api, road_area_catalogue as catalogue
    from app.road_area_evidence import edges
    from test_road_area_evidence import road, span

    client, now = clocked_area
    observed = now - timedelta(minutes=1)
    day = now.astimezone(OSLO).date()
    row = road('split', 1, 'a', 'b', ['1', '2'], lengde=200,
               geometri={'srid': 4326, 'kvalitet': {'nøyaktighet': 20},
                         'wkt': 'LINESTRING Z (69.681 18.924 10, 69.683 18.924 20)'})
    graph, _ = edges([row], {1: [span(50, end=.5), span(30, start=.5)]}, {}, catalogue.BOX, day)
    monkeypatch.setattr(catalogue, 'read_source', lambda *args, **kw: (day, observed, observed, graph, []))
    monkeypatch.setattr(road_area_api, 'relevant_situations', lambda *_: ([], now + timedelta(minutes=3), None))
    prepared = catalogue.prepare_bytes(uuid4().bytes, b'', now=now)
    revision = prepared[3]['revision']
    try:
        publish(*prepared)
        assert login(client, users).status_code == 200
        response = client.get('/road-areas/pilot').json()
        manifest = response['manifest']
        assert response['confirmed'] == 4
        by_id = {edge['id']: edge for edge in manifest['packages'][0]['edges']}
        for direction, arrival, onward, before, after, z in (
                ('med', 1, 2, 50, 30, [10, 15]), ('mot', 2, 1, 30, 50, [20, 15])):
            origin = by_id[f'split-part-{arrival}-{direction}']
            target = by_id[f'split-part-{onward}-{direction}']
            assert (origin['kmh'], target['kmh']) == (before, after)
            assert origin['confirmedTransitions'] == origin['successors'] == [target['id']]
            assert origin['splitEnd'] and target['splitStart']
            assert origin['elevations'] == pytest.approx(z)
            assert origin['shape'][-1] == target['shape'][0]
        assert client.get('/road-areas/pilot/revision').json()['revision'] == manifest['revision']
    finally:
        with database() as conn:
            conn.execute('DELETE FROM public_road_area_versions WHERE revision=%s', (revision,))


def test_only_exact_direction_and_reviewed_limit_is_published():
    now = datetime(2026, 11, 30, 10, tzinfo=UTC)
    day = now.date()
    digest = 'e' * 64
    graph = [{'id': 'road-med', 'direction_verified': True, 'kmh': 70, 'speed_basis': 'registered-static',
              'successors': ['unsigned-med']},
             {'id': 'road-mot', 'direction_verified': False, 'kmh': None, 'speed_basis': 'unresolved-direction'},
             {'id': 'unsigned-med', 'direction_verified': True, 'kmh': None, 'speed_basis': 'incomplete-limit',
              'speed_evidence': [], 'parent_evidence': None}]
    review = {'source_sha256': digest, 'effective_date': day.isoformat(), 'checked_at': now.isoformat(),
              'valid_until': (now + timedelta(hours=6)).isoformat(), 'limits': {
                  'road-med': {'kmh': 70, 'basis': 'registered', 'evidence': 'Synthetic exact dated test'},
                  'unsigned-med': {'kmh': 50, 'basis': 'urban-default', 'evidence': 'Synthetic unsigned urban test'},
              }, 'transitions': {'road-med': {'unsigned-med': 'Synthetic dated exact-node observation'}}}
    elapsed = now - timedelta(minutes=5)
    end = now + timedelta(hours=13)
    assert approved_limits(None, digest, day, elapsed, end, now, graph)[2] == {}
    assert approved_limits(review, digest, day, elapsed, end, now, graph)[2:] == (
        {'road-med': 70, 'unsigned-med': 50}, {'road-med': ['unsigned-med']},
    )
    with pytest.raises(ValueError, match='exact'):
        approved_limits(review, '0' * 64, day, elapsed, end, now, graph)
    review['limits']['road-med']['kmh'] = 60
    with pytest.raises(ValueError, match='Unsupported'):
        approved_limits(review, digest, day, elapsed, end, now, graph)
    review.pop('transitions')
    review['limits'] = {'road-mot': {'kmh': 30, 'basis': 'temporary', 'evidence': 'Synthetic order'}}
    with pytest.raises(ValueError, match='Unsupported'):
        approved_limits(review, digest, day, elapsed, end, now, graph)
    review['limits'] = {'road-med': {'kmh': 30, 'basis': 'temporary', 'evidence': 'Synthetic order'}}
    with pytest.raises(ValueError, match='directional placement'):
        approved_limits(review, digest, day, elapsed, end, now, graph)
    proof = {'segment': 'road-med', 'starts_at': elapsed.isoformat(),
             'ends_at': (now + timedelta(hours=6)).isoformat(), 'record_revisions': {'order-1': 'f' * 64}}
    review['limits']['road-med']['restriction'] = proof
    assert approved_limits(review, digest, day, elapsed, end, now, graph)[2] == {'road-med': 30}
    proof['starts_at'] = (now + timedelta(hours=1)).isoformat()
    proof['ends_at'] = (now + timedelta(hours=2)).isoformat()
    assert approved_limits(review, digest, day, elapsed, end, now, graph)[2] == {'road-med': 30}
    proof['ends_at'] = elapsed.isoformat()
    with pytest.raises(ValueError, match='exact validity'):
        approved_limits(review, digest, day, elapsed, end, now, graph)


def test_situation_keeps_only_unresolved_stretch_unknown(clocked_area, users, monkeypatch):
    client, now = clocked_area
    retention_clock = datetime.now(UTC)
    day = now.astimezone(OSLO).date()
    observed = now - timedelta(seconds=20)
    revision, snapshot_hash, amended_hash = (uuid4().hex * 2 for _ in range(3))
    source = {'sha256': revision, 'revision': revision}
    near = [[18.94, 69.66], [18.95, 69.66]]
    far = [[18.90, 69.61], [18.91, 69.61]]
    reviewed = [
        {'id': 'unresolved', 'kmh': 60, 'roadReference': 'FV862 S1D1 m42', 'shape': near},
        {'id': 'temporary', 'kmh': 30, 'roadReference': 'FV862 S1D1 m55', 'shape': near,
         'temporaryRestriction': {'start': observed.isoformat(), 'end': (now + timedelta(minutes=10)).isoformat(),
                                  'records': {'synthetic-record': 'e' * 64}}},
        {'id': 'other', 'kmh': None, 'registeredKmh': 50, 'roadReference': 'FV862 S1D1 m2000', 'shape': far},
    ]
    area = {'id': 'tromsoya', 'revision': revision, 'checkedAt': observed.isoformat(),
            'retrievedAt': observed.isoformat(), 'validUntil': (now + timedelta(minutes=20)).isoformat(),
            'roadNumbers': ['F862'], 'registeredInteriors': True, 'packages': [{'edges': reviewed}],
            'temporaryBoundaries': [observed.isoformat(), (now + timedelta(minutes=10)).isoformat()]}
    event = {'record': 'synthetic-record', 'situation': 'synthetic-roadwork', 'road': 'F862', 'point': False,
             'bounds': [18.94, 69.657, 18.952, 69.663], 'start': observed.isoformat(), 'end': None,
             'speed_management': True, 'revision': 'e' * 64}
    try:
        publish(day, observed, observed, source, {'tromsoya': area})
        road_situation_source.publish({'observed_at': observed.isoformat(), 'sha256': snapshot_hash,
                                       'url': road_situation_source.url(), 'events': [event]}, retention_clock)
        assert login(client, users).status_code == 200
        response = client.get('/road-areas/tromsoya').json()
        assert response['confirmed'] == 2
        assert [edge['kmh'] for edge in response['manifest']['packages'][0]['edges']] == [None, 30, 50]
        assert all('roadReference' not in edge and 'temporaryRestriction' not in edge
                   for edge in response['manifest']['packages'][0]['edges'])
        derived = response['manifest']['revision']
        assert derived != revision
        lease = (observed + road_situation_source.LEASE).isoformat()
        assert response['manifest']['situationLeaseUntil'] == lease
        assert client.get('/road-areas/tromsoya/revision').json() == {'revision': derived, 'situationLeaseUntil': lease}
        road_situation_source.publish({'observed_at': (now - timedelta(seconds=10)).isoformat(),
                                       'sha256': amended_hash, 'url': road_situation_source.url(),
                                       'events': [{**event, 'revision': 'f' * 64}]}, retention_clock)
        amended = client.get('/road-areas/tromsoya').json()['manifest']
        assert [edge['kmh'] for edge in amended['packages'][0]['edges']] == [None, None, 50]
        assert amended['revision'] != derived
        # Simulate a pre-upgrade snapshot with valid stored bounds and linework
        # outside today's geometry budget, even for a previously reviewed record.
        monkeypatch.setattr(road_situation_source, 'MAX_EVENT_POINTS', 1)
        legacy_hash = uuid4().hex * 2
        try:
            road_situation_source.publish({
                'observed_at': (now - timedelta(seconds=5)).isoformat(), 'sha256': legacy_hash,
                'url': road_situation_source.url(), 'events': [event | {'linework': [near]}],
            }, retention_clock)
            masked = client.get('/road-areas/tromsoya').json()['manifest']
            assert [edge['kmh'] for edge in masked['packages'][0]['edges']] == [None, None, 50]
            assert client.get('/road-areas/tromsoya/revision').json()['revision'] == masked['revision']
        finally:
            with database() as conn:
                conn.execute('DELETE FROM public_road_situation_snapshots WHERE sha256=%s', (legacy_hash,))
    finally:
        with database() as conn:
            conn.execute('DELETE FROM public_road_area_versions WHERE revision=%s', (revision,))
            conn.execute('DELETE FROM public_road_situation_snapshots WHERE sha256=ANY(%s)',
                         ([snapshot_hash, amended_hash],))


def test_registered_limits_are_local_and_keep_unresolved_rules_unknown():
    common = {'direction_verified': True, 'speed_basis': 'registered-static', 'kmh': 50}
    graph = [
        common | {'id': 'junction', 'successors': ['turn', 'main'], 'unresolved_at_start': True},
        common | {'id': 'main', 'kmh': 80},
        common | {'id': 'turn', 'direction_verified': False},
        common | {'id': 'lane', 'kmh': None, 'speed_basis': 'incomplete-limit',
                  'speed_evidence': [], 'parent_evidence': common},
        common | {'id': 'variable', 'kmh': None, 'speed_basis': 'variable-limit',
                  'parent_evidence': common},
        common | {'id': 'incomplete', 'kmh': None, 'speed_basis': 'incomplete-limit',
                  'speed_evidence': [{'id': 1}], 'parent_evidence': common},
    ]
    assert registered_limits(graph) == {'junction': 50, 'main': 80, 'lane': 50}



def test_midnight_selects_complete_previous_package_until_expiry():
    from app.road_area_api import active_area_rows

    midnight = datetime(2026, 12, 3, tzinfo=OSLO)
    previous = midnight.date() - timedelta(days=1)
    today = midnight.date()
    old = {'fixed': True, 'candidate_until': (midnight + timedelta(hours=2)).isoformat(), 'revision': 'a'}
    new = {'revision': 'b'}

    class Connection:
        def __init__(self):
            self.data = {previous: [old]}

        def execute(self, _, args):
            return self.data.get(args[0], [])

    class Rows(list):
        def fetchall(self):
            return self

    class QueryConnection(Connection):
        def execute(self, sql, args):
            return Rows(super().execute(sql, args))

    conn = QueryConnection()
    assert active_area_rows(conn, 'tromsoya', midnight, 'revision') == [old]
    assert active_area_rows(conn, 'tromsoya', midnight + timedelta(hours=2), 'revision') == []
    conn.data[today] = [new]
    assert active_area_rows(conn, 'tromsoya', midnight, 'revision') == [new]
