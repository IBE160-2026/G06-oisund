"""Authenticated, dated lookups for the Tromsø road network."""

from datetime import datetime, time, timedelta
import gzip
from hashlib import sha256
import json
from typing import Literal

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response

from . import draft_storage, road_situation_source
from .private_storage import database
from .road_area_catalogue import AREAS, FIXED_LIMIT_MAX_AGE, MAX_AREA_EDGES, MAX_AREA_VERTICES, OSLO


router = APIRouter(prefix='/road-areas')
Area = Literal['kvaloya', 'tromsoya', 'fastlandet', 'pilot']


def area_rows(conn, area, day, columns):
    if area != 'pilot':
        return conn.execute(
            f'''SELECT {columns} FROM public_road_area_versions WHERE effective_date=%s AND area_id=%s
                ORDER BY observed_at DESC, checked_at DESC LIMIT 1''', (day, area),
        ).fetchall()
    return conn.execute(
        f'''WITH publication AS (
                SELECT observed_at, checked_at, revision FROM public_road_area_versions
                WHERE effective_date=%s AND area_id=ANY(%s)
                GROUP BY observed_at, checked_at, revision HAVING count(*)=%s
                ORDER BY observed_at DESC, checked_at DESC LIMIT 1
            )
            SELECT {columns} FROM public_road_area_versions
            JOIN publication USING (observed_at, checked_at, revision)
            WHERE effective_date=%s AND area_id=ANY(%s) ORDER BY area_id''',
        (day, list(AREAS), len(AREAS), day, list(AREAS)),
    ).fetchall()


def active_area_rows(conn, area, now, columns):
    day = now.date()
    rows = area_rows(conn, area, day, columns)
    if rows:
        return rows
    rows = area_rows(conn, area, day - timedelta(days=1),
                     columns + ", manifest->'registeredFixed' AS fixed, manifest->>'validUntil' AS candidate_until")
    return rows if rows and all(row['fixed'] is True and now < datetime.fromisoformat(row['candidate_until'])
                                for row in rows) else []


def joint_values(items, name):
    return sorted({value for item in items for value in (item.get(name) or ())})


def joint_bounds(bounds):
    if not all(bounds):
        return None
    return [min(box[0] for box in bounds), min(box[1] for box in bounds),
            max(box[2] for box in bounds), max(box[3] for box in bounds)]


def pilot_row(rows):
    if len(rows) != len(AREAS):
        return None
    manifests = [row['manifest'] for row in rows]
    first = manifests[0]
    for name in ('retrievedAt', 'checkedAt', 'validFrom', 'validUntil', 'profile', 'uncertaintyM', 'registeredFixed'):
        if any(item.get(name) != first.get(name) for item in manifests):
            return None
    edges = {}
    for manifest in manifests:
        for edge in manifest['packages'][0]['edges']:
            if edges.setdefault(edge['id'], edge) != edge:
                return None
    if not edges or len(edges) > MAX_AREA_EDGES or sum(len(edge['shape']) for edge in edges.values()) > MAX_AREA_VERTICES:
        return None
    revision = rows[0]['revision']
    combined = {
        **first, 'id': 'pilot',
        'roadNumbers': joint_values(manifests, 'roadNumbers') if all(item.get('roadNumbers') is not None for item in manifests) else None,
        'situationBounds': joint_bounds([item.get('situationBounds') for item in manifests]),
        'registeredInteriors': any(item.get('registeredInteriors') for item in manifests),
        'packages': [{'id': 'pilot', 'revision': revision, 'edges': list(edges.values())}],
    }
    if any('temporaryBoundaries' in manifest for manifest in manifests):
        combined['temporaryBoundaries'] = joint_values(manifests, 'temporaryBoundaries')
    return {**rows[0], 'manifest': combined}



def relevant_situations(conn, area_bounds, roads, now):
    events, lease = road_situation_source.latest(conn, now)
    relevant = [event for event in events
                if road_situation_source.affects(event, None, area_bounds or road_situation_source.FIELD)
                or event['bounds'] is None and (roads is None or event['road'] in roads)]
    return road_situation_source.active(relevant, now), lease, road_situation_source.next_change(relevant, now)


def effective_revision(base, current_situations, boundaries, now, registered_ready, upcoming, legacy_review):
    crossed = sum(datetime.fromisoformat(value) <= now for value in boundaries or ())
    if not current_situations and not crossed and not registered_ready and upcoming is None and not legacy_review:
        return base
    geometry_policy = ['explicit-road-datex', any(
        start <= now < end for event in current_situations
        for start, end in road_situation_source.bridge_daytime_intervals(event, now)
    )] if current_situations else None
    material = json.dumps([base, current_situations, crossed, registered_ready,
                           upcoming.isoformat() if upcoming else None, legacy_review, geometry_policy],
                          sort_keys=True, separators=(',', ':'))
    return sha256(material.encode()).hexdigest()


@router.get('/{area}')
def road_area(area: Area, request: Request):
    now = datetime.now(OSLO)
    with database() as conn:
        draft_storage.authorized(conn, request)
        rows = active_area_rows(conn, area, now, "revision, manifest, source->'review'->'limits' AS review")
        row = pilot_row(rows) if area == 'pilot' else next(iter(rows), None)
        if row is None:
            return {'status': 'road-unqualified'}
        current_situations, lease, upcoming = relevant_situations(
            conn, row['manifest'].get('situationBounds'), row['manifest'].get('roadNumbers'), now,
        )
    manifest, confirmed, source_issue = effective_manifest(row, current_situations, lease, upcoming, now)
    response = JSONResponse({'status': 'qualified', 'manifest': manifest, 'confirmed': confirmed,
                             **({'sourceIssue': source_issue} if source_issue else {})},
                            headers={'Vary': 'Accept-Encoding'})
    encodings = request.headers.get('accept-encoding', '').lower().split(',')
    # This response contains only public road data and no session or owner fields.
    if any(value.strip() == 'gzip' for value in encodings):
        return Response(gzip.compress(response.body, compresslevel=3), media_type='application/json',
                        headers={'Content-Encoding': 'gzip', 'Vary': 'Accept-Encoding'})
    return response


def effective_manifest(row, current_situations, lease, upcoming, now):
    day = now.astimezone(OSLO).date()
    manifest = row['manifest']
    manifest.pop('roadNumbers', None)
    manifest.pop('situationBounds', None)
    legacy_review = 'temporaryBoundaries' not in manifest and isinstance(row['review'], dict)
    boundaries = manifest.pop('temporaryBoundaries', ())
    has_registered_limits = manifest.pop('registeredInteriors', False)
    registered_ready = bool(has_registered_limits and lease)
    manifest['revision'] = effective_revision(row['revision'], current_situations, boundaries, now, registered_ready,
                                              upcoming, legacy_review)
    review = row['review'] or {}
    edges = manifest['packages'][0]['edges']
    budget = road_situation_source.GeometryBudget(road_situation_source.MAX_LOOKUP_WORK)
    geometry_results = {}
    event_geometry = {event['record']: road_situation_source.geometry_groups(event) for event in current_situations}
    for edge in edges:
        road = edge.pop('roadReference', None)
        registered = edge.pop('registeredKmh', None)
        registered_until = edge.pop('registeredUntil', None)
        restriction = edge.pop('temporaryRestriction', None)
        using_registered = (edge['kmh'] is None and registered_ready and registered is not None
                            and (not registered_until or now < datetime.fromisoformat(registered_until)))
        if using_registered:
            edge['kmh'] = registered
        if edge['kmh'] is None:
            continue
        reviewed = restriction['records'] if restriction else {}
        unavailable = (not restriction and review.get(edge.get('id'), {}).get('basis') == 'temporary'
                       or restriction and not datetime.fromisoformat(restriction['start']) <= now < datetime.fromisoformat(restriction['end']))
        affected = False
        if current_situations and not unavailable:
            shape = tuple(map(tuple, edge['shape']))
            key = (road_situation_source.road_number(road), min(shape, shape[::-1]),
                   tuple(sorted(reviewed.items())), using_registered)
            if key not in geometry_results:
                edge_bounds = road_situation_source.bounds(shape)
                geometry_results[key] = any(
                    road_situation_source.affects_edge(event, road, shape, edge_bounds=edge_bounds,
                                                      budget=budget, reviewed=reviewed,
                                                      now=now, registered=using_registered,
                                                      groups=event_geometry[event['record']])
                    for event in current_situations
                    if event['bounds'] is None or road_situation_source.affects(event, road, edge_bounds)
                )
            affected = geometry_results[key]
        if unavailable or affected:
            edge['kmh'] = None
            edge.pop('confirmedTransitions', None)
    confirmed = sum(edge['kmh'] is not None for edge in edges)
    source_issue = 'situation-stale' if has_registered_limits and not lease and not confirmed else None
    if confirmed:
        checked, observed, valid_until = (datetime.fromisoformat(manifest[key]) for key in ('checkedAt', 'retrievedAt', 'validUntil'))
        max_age = FIXED_LIMIT_MAX_AGE if manifest.get('registeredFixed') and not review else timedelta(days=1)
        if not (timedelta() <= now - checked <= max_age
                and timedelta() <= now - observed <= timedelta(days=7) and now < valid_until):
            for edge in edges:
                edge['kmh'] = None
                edge.pop('confirmedTransitions', None)
            confirmed = 0
            source_issue = 'nvdb-stale'
        else:
            next_boundary = next((datetime.fromisoformat(value) for value in boundaries
                                  if datetime.fromisoformat(value) > now), None)
            manifest['validUntil'] = min(stamp for stamp in (valid_until, next_boundary, upcoming) if stamp is not None).isoformat()
            if registered_ready:
                manifest['situationLeaseUntil'] = lease.isoformat()
    if not confirmed and 'validUntil' in manifest:
        manifest['validUntil'] = datetime.combine(day + timedelta(days=1), time(), OSLO).isoformat()
    return manifest, confirmed, source_issue


@router.get('/{area}/revision')
def road_area_revision(area: Area, request: Request):
    now = datetime.now(OSLO)
    with database() as conn:
        draft_storage.authorized(conn, request)
        rows = active_area_rows(conn, area, now,
                                """revision, manifest->'roadNumbers' AS roads,
                                   manifest->'temporaryBoundaries' AS boundaries,
                                   manifest->'registeredInteriors' AS registered, manifest->'situationBounds' AS extent,
                                   jsonb_typeof(source->'review'->'limits') = 'object' AS reviewed""")
        row = next(iter(rows), None)
        if area == 'pilot' and len(rows) == len(AREAS):
            row = {**rows[0], 'roads': joint_values(rows, 'roads') if all(item['roads'] is not None for item in rows) else None,
                   'boundaries': joint_values(rows, 'boundaries') if any(item['boundaries'] is not None for item in rows) else None,
                   'extent': joint_bounds([item['extent'] for item in rows]),
                   'registered': any(item['registered'] for item in rows)}
        if row is None:
            return {'revision': None}
        events, lease, upcoming = relevant_situations(conn, row['extent'], row['roads'], now)
        registered_ready = bool(row['registered'] and lease)
        revision = effective_revision(row['revision'], events, row['boundaries'], now, registered_ready, upcoming,
                                      row['boundaries'] is None and bool(row['reviewed']))
    return {'revision': revision, **({'situationLeaseUntil': lease.isoformat()} if registered_ready else {})}
