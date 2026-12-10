"""Opt-in fit of the public 30 November line 26 trip to an isolated workday."""

from contextlib import closing
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from app import road_area_catalogue, route_catalogue, route_reference_storage, route_source
from app.private_storage import database
from test_private_access import headers, login, synthetic_only, users
from test_private_drafts import content, save
from test_private_route_references import CHOICES, paths, review, write_choice
from test_private_workdays import confirm
from test_pdf_import import pdf_bytes


def test_line_26_early_trip_survives_confirmation_and_anchoring(users, monkeypatch):
    from app.private_main import app

    day = date(2026, 11, 30)
    key = 'TRO:ServiceJourney:26_260918101386605_1000'
    with database() as conn:
        stamp = conn.execute("SELECT observed_at FROM public_route_days WHERE line_code='26' AND service_date=%s",
                             (day,)).fetchone()
        if stamp is None:
            pytest.skip('Requires the archived November 2026 public Tromsø catalogue in the isolated database')
        catalogue = route_catalogue.lookup(conn, day, stamp['observed_at'], '26')
    journey = catalogue['journeys'].get(key)
    if not journey or catalogue['provenance']['generation'] != '1795302164876896':
        pytest.skip('Requires the checked NeTEx generation')
    nsr_revision = catalogue['provenance'].get('nsr_revision') or ''
    dated = nsr_revision.startswith('nsr-future-')
    if dated and not nsr_revision.startswith('nsr-future-1795345333303902-'):
        pytest.skip('Requires the checked current-and-future NSR generation')
    monkeypatch.setattr(route_reference_storage, 'now_for', lambda _: stamp['observed_at'])

    first, last = journey['calls'][0], journey['calls'][-1]
    assert first['name'] == 'Pyramiden' and first['departure']['raw_time'] == '05:10:00'
    assert last['name'] == 'Skognesvegen' and last['position'] == 36
    late = catalogue['journeys']['TRO:ServiceJourney:26_260918101386603_1100']['calls']
    assert late[0]['name'] == 'Pyramiden' and late[0]['departure']['raw_time'] == '23:33:00'
    assert late[-1]['name'] == 'Skognesvegen' and late[-1]['arrival']['calendar_time'] == '2026-12-01T00:20:00+01:00'
    facts = content()
    facts.update(service_date=day.isoformat(), physical_bus='1234')
    facts['activities'][0].update(type='trip', raw_code='Trip', trip='0007', line='26', direction=journey['direction'],
                                  start=first['departure']['calendar_time'], end=last['arrival']['calendar_time'],
                                  source_start='05:10', source_end='05:57', from_place=first['name'],
                                  to_place=last['name'], uncertainty=None)
    end = max(datetime.fromisoformat(last['arrival']['utc']), datetime.now(UTC)) + timedelta(hours=1)
    signoff = end.astimezone(route_source.OSLO).isoformat(timespec='seconds')
    facts['activities'].append({'id': str(uuid4()), 'type': 'Sign-off', 'start': signoff, 'end': signoff})

    with closing(TestClient(app)) as client:
        assert client.get('/route-catalogue', params={'service_date': day, 'line_code': '26'}).status_code == 401
        assert login(client, users).status_code == 200
        response, _ = save(client, facts)
        assert response.status_code == 200, response.text
        draft = response.json()
        query, _, activity = paths(draft)
        departure = client.get(query + '&line_code=26').json()
        assert departure['coverage'] == 'complete' and departure['line_code'] == '26'
        assert [[1, 36]] == next(item['matching_ranges'] for item in departure['journeys'] if item['journey_id'] == key)
        command = {'operation_id': str(uuid4()), 'expected_draft_revision': draft['revision'],
                   'expected_route_revision': 0, 'activity_id': activity,
                   'selection': {'line_code': '26', 'journey_id': key, 'source_sha256': departure['provenance']['sha256'],
                                 'start_position': 1, 'end_position': 36, 'field_decisions': CHOICES}}
        response, _ = write_choice(client, draft, 0, body=command)
        assert response.status_code == 200, response.text
        reference = response.json()['reference']
        assert reference['status'] == 'compatible'
        assert reference['position_coordinate_revision'] == catalogue['provenance']['nsr_revision']

        reviewed, decisions = review(client, draft, 1)
        assert reviewed.status_code == 200 and reviewed.json()['blockers'] == []
        response = confirm(client, draft, {**decisions, 'expected_route_revision': 1})
        assert response.status_code == 200, response.text
        plan = response.json()
        path = '/workdays/' + plan['id']
        assert client.get(path + '/route-references').json()['references'] == [reference]
        with database() as conn:
            conn.execute('CREATE TEMP TABLE public_road_area_versions (LIKE public.public_road_area_versions INCLUDING ALL)')
            expired = datetime(2026, 11, 28, 22, tzinfo=UTC)
            conn.execute("INSERT INTO public_road_area_versions VALUES (%s,'tromsoya',%s,%s,%s,%s,'{}','{}')",
                         (day - timedelta(days=2), expired, expired, 'a' * 64, 'b' * 64))
            assert road_area_catalogue.prune_versions(conn, datetime(2026, 11, 29, 23, tzinfo=UTC)) == 1
        assert client.get(path + '/route-references').json()['references'] == [reference]
        view = client.get(path + '/position-coordinates/' + activity).json()
        assert len(view['calls']) == 36
        assert all(call['stop_place_id'] for call in view['calls'])
        if dated:
            assert view['source']['revision'] == reference['position_coordinate_revision']
            assert view['calls'][0]['coordinates']['quay_version'] == '3'
            assert view['calls'][-1]['coordinates']['quay_version'] == '6'
        else:
            assert all(call['coordinates'] is None for call in view['calls'])
        assert client.post(path + '/selection', headers=headers(client), json={
            'operation_id': str(uuid4()), 'expected_revision': 0, 'activity_id': activity,
        }).status_code == 200
        anchor = {'operation_id': str(uuid4()), 'expected_revision': 0, 'activity_id': activity,
                  'route_basis': view['route']['basis'], 'occurrence_id': view['calls'][0]['occurrence_id'],
                  'coordinate_revision': reference['position_coordinate_revision'] if dated else None,
                  'origin': 'manual', 'evidence_at': plan['confirmed_at']}
        response = client.post(path + '/position-anchor', headers=headers(client), json=anchor)
        assert response.status_code == 200, response.text
        assert client.post(path + '/position-anchor', headers=headers(client), json=anchor).json() == response.json()
        gps = {**anchor, 'operation_id': str(uuid4()), 'expected_revision': 1, 'origin': 'gps',
               'occurrence_id': view['calls'][1]['occurrence_id']}
        assert client.post(path + '/position-anchor', headers=headers(client), json=gps).status_code == (200 if dated else 422)
        saved = client.get(path + '/position-anchor').json()['anchor']
        assert saved['origin'] == ('gps' if dated else 'manual')
        assert saved['occurrence_id'] == view['calls'][int(dated)]['occurrence_id']


def morning_pdf(day, code, origin, start, finish):
    # Synthetic roster with the official public trip's exact matching fields.
    lines = [
        'Synthetic Employer - Origin Skift: TEST',
        f'Date: {day:%d/%m/%Y %a} Synthetic Driver',
        'Division: Example',
        'Skift start: 07:35 Origin Arb.tid: 0h45 Utstrekk: 0h45',
        'Skift slutt: 08:20 Destination Tillegg: 25,00%0h00',
        'Vogn 960005',
        'Sign-on 07:35 07:39',
        f'413 / {code} 1.0 km',
        f'{origin} {start}',
        f'Skipper Arnesens veg {finish}',
        'Sign-off 08:15 08:16',
    ]
    stream = '\n'.join(f'BT /F1 9 Tf 20 {810 - index * 16} Td ({line}) Tj ET'
                       for index, line in enumerate(lines)).encode('latin-1')
    return pdf_bytes([
        b'<< /Type /Catalog /Pages 2 0 R >>',
        b'<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 841] '
        b'/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        f'<< /Length {len(stream)} >>\nstream\n'.encode() + stream + b'\nendstream',
    ])


@pytest.mark.parametrize(('calendar_day', 'code', 'origin', 'start', 'finish', 'count', 'quay'), [
    (3, '1002', 'Olavsvern', '07:40', '08:13', 35, 'NSR:Quay:96858'),
    (4, '1006', 'Sandvikeidet kryss', '07:42', '08:14', 34, 'NSR:Quay:89746'),
    (4, '1008', 'Sandvik kryss', '07:44', '08:13', 32, 'NSR:Quay:89664'),
    (4, '1012', 'Tromsøsvingen', '07:53', '08:12', 17, 'NSR:Quay:88875'),
])
def test_413_morning_import_freezes_order_and_first_stop(
    users, calendar_day, code, origin, start, finish, count, quay,
):
    from app.private_main import app

    day = date(2026, 12, calendar_day)
    with database() as conn:
        catalogue = route_catalogue.lookup(conn, day, datetime.now(UTC), '413')
        source = catalogue['provenance'] or {}
        if source.get('generation') != '1795302164876896' or not source.get('nsr_revision', '').startswith(
            'nsr-future-1795345333303902-'
        ):
            pytest.skip('Requires the dated December 2026 route and NSR generations in the isolated database')
        field_quays = route_catalogue.FIELD_413_UNSCHEDULED_QUAYS
        records = conn.execute('SELECT quay_id FROM public_quay_versions WHERE revision=%s AND quay_id=ANY(%s)',
                               (source['nsr_revision'], sorted(field_quays))).fetchall()
        assert {record['quay_id'] for record in records} == field_quays
    assert catalogue['coverage'] == 'complete'
    assert len(catalogue['journeys']) == 8
    assert not field_quays.intersection(call['quay_id'] for item in catalogue['journeys'].values()
                                       for call in item['calls'])
    journey, = (item for item in catalogue['journeys'].values() if item['private_code'] == code)

    with closing(TestClient(app)) as client:
        assert login(client, users).status_code == 200
        upload = client.post('/imports/pdf', content=morning_pdf(day, code, origin, start, finish), headers={
            **headers(client), 'Content-Type': 'application/pdf', 'Accept': 'application/vnd.bussassistent.pdf-preview+json',
        })
        assert upload.status_code == 200, upload.text
        facts = upload.json()
        match, = facts.pop('entur_matches')
        assert (match['outcome'], match['direction'], match['journey_id'], match['start_position'], match['end_position']) == (
            'matched', 'Inngående', journey['journey_id'], 1, count,
        )
        trip = next(item for item in facts['activities'] if item['type'] == 'trip')
        assert trip['direction'] is None
        if code in ('1002', '1006'):
            trip['direction'] = 'inbound'
        # Keep the workday editable when this archived test is run later.
        if datetime.now(route_source.OSLO).date() > day:
            signoff = (datetime.now(route_source.OSLO) + timedelta(hours=1)).isoformat(timespec='seconds')
            facts['activities'][-1].update(start=signoff, end=signoff)
        response, _ = save(client, facts)
        assert response.status_code == 200, response.text
        draft = response.json()
        activity = next(item['id'] for item in draft['draft']['activities'] if item['type'] == 'trip')
        assert next(item['direction'] for item in draft['draft']['activities'] if item['id'] == activity) == trip['direction']
        resolved = client.post(f"/drafts/{draft['id']}/route-references/resolve", params={'revision': draft['revision']},
                               headers=headers(client))
        assert resolved.status_code == 200, resolved.text
        routes = resolved.json()
        reference, = routes['references']
        assert reference['selection_mode'] == 'automatic'
        reviewed, command = review(client, draft, routes['route_revision'])
        assert reviewed.status_code == 200 and reviewed.json()['blockers'] == []
        assert next(item['direction'] for item in reviewed.json()['draft']['activities'] if item['id'] == activity) == 'Inngående'
        response = confirm(client, draft, {**command, 'expected_route_revision': routes['route_revision']})
        assert response.status_code == 200, response.text
        plan = response.json()
        path = '/workdays/' + plan['id']
        reopened = client.get(path)
        assert reopened.status_code == 200, reopened.text
        for saved_plan in (plan, reopened.json()):
            assert next(item['direction'] for item in saved_plan['draft']['activities'] if item['id'] == activity) == 'Inngående'
        if code in ('1002', '1006'):
            # Preserve an already confirmed plan from before the direction repair.
            index = next(i for i, item in enumerate(plan['draft']['activities']) if item['id'] == activity)
            field = ['activities', str(index), 'direction']
            with database() as conn:
                conn.execute("UPDATE workdays SET content=jsonb_set(content,%s,'\"inbound\"'::jsonb) WHERE id=%s",
                             (field, plan['id']))
            existing = client.get(path).json()
            receipt = client.get('/workday-operations/' + command['operation_id']).json()
            assert existing == plan == receipt['result']
            with database() as conn:
                stored = conn.execute('SELECT content#>>%s AS direction FROM workdays WHERE id=%s',
                                      (field, plan['id'])).fetchone()
            assert stored['direction'] == 'inbound'
        projection = client.get(path + '/position-coordinates/' + activity).json()
        calls = projection['calls']
        assert projection['route']['compatible']
        assert [call['position'] for call in calls] == list(range(1, count + 1))
        assert [call['occurrence_id'] for call in calls] == [call['occurrence_id'] for call in journey['calls']]
        assert (calls[0]['name'], calls[0]['quay_id'], calls[-1]['name']) == (origin, quay, 'Skipper Arnesens veg')
        assert all(call['coordinates'] and call['stop_place_id'] for call in calls)
        anchor = client.post(path + '/position-anchor', headers=headers(client), json={
            'operation_id': str(uuid4()), 'expected_revision': 0, 'activity_id': activity,
            'route_basis': projection['route']['basis'], 'occurrence_id': calls[0]['occurrence_id'],
            'coordinate_revision': calls[0]['coordinates']['revision'], 'origin': 'manual',
            'driving': True, 'evidence_at': plan['confirmed_at'],
        })
        assert anchor.status_code == 200, anchor.text
        saved_anchor = client.get(path + '/position-anchor').json()['anchor']
        assert saved_anchor['revision'] == anchor.json()['accepted_revision'] == 1
        assert saved_anchor['quay_id'] == quay and saved_anchor['occurrence_id'] == calls[0]['occurrence_id']
