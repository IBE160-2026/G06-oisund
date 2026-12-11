"""Owner-scoped last stop and frozen coordinate projection."""
from datetime import timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from pydantic import Field, field_validator
from psycopg.types.json import Jsonb

from . import draft_storage, position_coordinates, quay_catalogue, workday_lifecycle_storage, workday_outcome_storage, workday_storage
from .draft_domain import StrictModel
from .private_storage import database
from .workday_domain import SUPPORTED_TYPES

DRIVING_TYPES = frozenset({'trip', 'deadhead', 'deadhead_car', 'Tomkjøring med CAR', 'CAR'})


router = APIRouter(prefix='/workdays/{identifier}')
MAX_RECEIPTS = 256
MIN_GPS_SAVE_GAP = timedelta(seconds=6)
STALE_ANCHOR = 'Lagret holdepunkt er endret. Hent lagret status.'


class SelectTrip(StrictModel):
    activity_id: UUID
    selection_revision: int = Field(ge=0, strict=True)


class FinishTrip(StrictModel):
    activity_id: UUID
    selection_revision: int = Field(gt=0, strict=True)
    close_shift: bool = Field(default=False, strict=True)


class SaveAnchor(StrictModel):
    operation_id: UUID
    expected_revision: int = Field(ge=0, le=MAX_RECEIPTS, strict=True)
    activity_id: UUID
    route_basis: str = Field(pattern=r'^[a-f0-9]{64}$')
    occurrence_id: str = Field(min_length=1, max_length=200)
    coordinate_revision: str | None = Field(max_length=100)
    origin: Literal['manual', 'gps']
    driving: bool = Field(default=False, strict=True)
    evidence_at: str = Field(min_length=20, max_length=48)
    carried_from_revision: int | None = Field(default=None, gt=0, le=MAX_RECEIPTS, strict=True)
    finish_deadhead: SelectTrip | None = None

    @field_validator('evidence_at')
    @classmethod
    def dated(cls, value):
        if position_coordinates.instant(value) is None:
            raise ValueError('An explicit evidence timestamp is required')
        return value


def access(conn, identifier, request):
    owner = draft_storage.authorized(conn, request)
    return owner, workday_storage.owned(conn, owner, identifier, request)


def coordinate_view(conn, identifier, activity_id):
    row = conn.execute('SELECT reference FROM workday_route_references WHERE workday_id=%s AND activity_id=%s',
                       (identifier, activity_id)).fetchone()
    reference = row['reference'] if row else None
    catalogue = quay_catalogue.load_for_reference(conn, reference) if reference else None
    return position_coordinates.view(reference, activity_id, catalogue, conn=conn)


@router.get('/position-coordinates/{activity_id}')
def coordinates(identifier: UUID, activity_id: UUID, request: Request):
    with database() as conn:
        owner, plan = access(conn, identifier, request)
        if str(activity_id) not in {item['id'] for item in plan['content']['activities']}:
            draft_storage.deny()
        result = coordinate_view(conn, identifier, activity_id)
        state = workday_lifecycle_storage.current(conn, plan)['state']
        workday_storage.owned(conn, owner, identifier, request)
        return {'workday_id': identifier, 'activity_id': activity_id, 'expires_at': plan['expires_at'],
                'terminal': state in ('ended', 'aborted'), **result}


def latest(conn, identifier):
    return conn.execute('SELECT * FROM workday_position_anchors WHERE workday_id=%s', (identifier,)).fetchone()


@router.get('/position-anchor')
def read(identifier: UUID, request: Request):
    with database() as conn:
        owner, plan = access(conn, identifier, request)
        anchor = latest(conn, identifier)
        state = workday_lifecycle_storage.current(conn, plan)['state']
        workday_storage.owned(conn, owner, identifier, request)
        return {'workday_id': identifier, 'expires_at': plan['expires_at'], 'revision': anchor['revision'] if anchor else 0,
                'terminal': state in ('ended', 'aborted'), 'anchor': anchor}


def driving_trip(conn, plan, lifecycle, anchor):
    if lifecycle['state'] != 'active':
        return None
    saved = stored_driving_trip(conn, plan['id'])
    if saved is not None:
        return saved
    # Releases before 2.1 stored their current stop in the workday anchor.
    if anchor is not None and (anchor['saved_at'] >= lifecycle['started_at'] or anchor['origin'] == 'manual'):
        return {'activity_id': anchor['activity_id'], 'selection_revision': anchor['revision'], 'active': True}
    return None


def planned_type(plan, activity):
    return plan['classifications'].get(activity['id'], activity.get('type'))


def can_close_after(plan, activity_id):
    following = False
    for activity in plan['content']['activities']:
        if following and (planned_type(plan, activity) in DRIVING_TYPES or planned_type(plan, activity) not in SUPPORTED_TYPES
                          or planned_type(plan, activity) in {'manual', 'Travel to', 'Travel from'}
                          or not activity.get('start') or not activity.get('end')):
            return False
        if activity['id'] == str(activity_id):
            following = True
    return following


def stored_driving_trip(conn, identifier):
    return conn.execute(
        'SELECT activity_id, selection_revision, active FROM workday_driving_trips WHERE workday_id=%s',
        (identifier,),
    ).fetchone()


def save_driving_trip(conn, identifier, activity_id, revision, active):
    conn.execute(
        'INSERT INTO workday_driving_trips(workday_id,activity_id,selection_revision,active) VALUES (%s,%s,%s,%s) '
        'ON CONFLICT(workday_id) DO UPDATE SET activity_id=EXCLUDED.activity_id, '
        'selection_revision=EXCLUDED.selection_revision, active=EXCLUDED.active',
        (identifier, activity_id, revision, active),
    )


@router.get('/driving-trip')
def read_driving_trip(identifier: UUID, request: Request):
    with database() as conn:
        owner, plan = access(conn, identifier, request)
        lifecycle = workday_lifecycle_storage.current(conn, plan)
        trip = driving_trip(conn, plan, lifecycle, latest(conn, identifier))
        workday_storage.owned(conn, owner, identifier, request)
        return {'workday_id': identifier, 'trip': trip}


@router.post('/driving-trip')
def select_driving_trip(identifier: UUID, body: SelectTrip, request: Request):
    with database() as conn:
        owner, plan = access(conn, identifier, request)
        workday_storage.require_mutable(conn, plan)
        lifecycle = workday_lifecycle_storage.current(conn, plan)
        if lifecycle['state'] != 'active':
            raise HTTPException(409, 'Skiftet må være startet og aktivt.')
        previous = driving_trip(conn, plan, lifecycle, latest(conn, identifier))
        if previous and previous['active'] and previous['activity_id'] == body.activity_id:
            return {'workday_id': identifier, 'trip': previous}
        revision = previous['selection_revision'] if previous else 0
        if body.selection_revision != revision:
            raise HTTPException(409, 'Aktiv tur er endret. Hent lagret turstatus.')
        activity = next((item for item in plan['content']['activities'] if item['id'] == str(body.activity_id)), None)
        if activity is None or planned_type(plan, activity) not in DRIVING_TYPES:
            raise HTTPException(422, 'Velg en planlagt kjøreetappe.')
        save_driving_trip(conn, identifier, body.activity_id, revision + 1, True)
        workday_storage.owned(conn, owner, identifier, request)
        return {'workday_id': identifier, 'trip': driving_trip(conn, plan, lifecycle, None)}


@router.post('/driving-trip/finish')
def finish_driving_trip(identifier: UUID, body: FinishTrip, request: Request):
    with database() as conn:
        owner, plan = access(conn, identifier, request)
        lifecycle = workday_lifecycle_storage.current(conn, plan)
        trip = (stored_driving_trip(conn, identifier) if lifecycle['state'] == 'ended' and body.close_shift
                else driving_trip(conn, plan, lifecycle, latest(conn, identifier)))
        if trip is None or trip['activity_id'] != body.activity_id or trip['selection_revision'] != body.selection_revision:
            raise HTTPException(409, 'Aktiv tur er endret. Hent lagret turstatus.')
        if body.close_shift and not can_close_after(plan, body.activity_id):
            raise HTTPException(422, 'Det gjenstår eller kan gjenstå kjøring i planen.')
        if lifecycle['state'] == 'active':
            workday_storage.require_mutable(conn, plan)
            if trip['active']:
                save_driving_trip(conn, identifier, body.activity_id, body.selection_revision, False)
                workday_outcome_storage.record_outcome(conn, identifier, body.activity_id, 'completed')
            if body.close_shift:
                workday_outcome_storage.close_shift(conn, plan, 'ended')
        workday_storage.owned(conn, owner, identifier, request)
        return {'workday_id': identifier, 'trip': {**trip, 'active': False},
                **({'shift_closed': True} if body.close_shift else {})}


def operation(conn, operation_id):
    return conn.execute('SELECT o.*,w.owner FROM workday_position_anchor_operations o '
                        'JOIN workdays w ON w.id=o.workday_id WHERE o.id=%s', (operation_id,)).fetchone()


def accepted(row):
    return {'operation_id': row['id'], 'workday_id': row['workday_id'],
            'accepted_revision': row['anchor_revision'], 'accepted_at': row['accepted_at']}


@router.get('/position-anchor/operations/{operation_id}')
def lookup(identifier: UUID, operation_id: UUID, request: Request):
    with database() as conn:
        owner, _ = access(conn, identifier, request)
        prior = operation(conn, operation_id)
        if not prior or prior['owner'] != owner or prior['workday_id'] != identifier:
            draft_storage.deny()
        workday_storage.owned(conn, owner, identifier, request)
        return accepted(prior)


def remap(previous, route_view):
    return [call for call in route_view['calls'] if previous['quay_id'] == call['quay_id']]


@router.post('/position-anchor')
def save(identifier: UUID, body: SaveAnchor, request: Request):
    payload = body.model_dump(mode='json')
    if not body.driving:
        payload.pop('driving')
    if body.finish_deadhead is None:
        payload.pop('finish_deadhead')
    digest = draft_storage.fingerprint(identifier, payload)
    with database() as conn:
        owner, plan = access(conn, identifier, request)
        prior = operation(conn, body.operation_id)
        if prior:
            if prior['owner'] != owner:
                draft_storage.deny()
            if prior['workday_id'] != identifier or prior['payload_hash'] != digest:
                raise HTTPException(409, 'Lagringsforsøket har annet innhold.')
            workday_storage.owned(conn, owner, identifier, request)
            return accepted(prior)
        workday_storage.require_mutable(conn, plan)
        previous = latest(conn, identifier)
        if body.expected_revision != (previous['revision'] if previous else 0):
            raise HTTPException(409, STALE_ANCHOR)
        route_view = coordinate_view(conn, identifier, body.activity_id)
        route = route_view['route']
        call = next((value for value in route_view['calls'] if value['occurrence_id'] == body.occurrence_id), None)
        if not route or not route['compatible'] or route['basis'] != body.route_basis or not call:
            raise HTTPException(422, 'Velg en forekomst i den bekreftede kjøringen.')
        point = call['coordinates']
        quay, parent = call['quay_id'], call['stop_place_id']
        if (not position_coordinates.public_id(quay, 'quay') or not position_coordinates.public_id(parent, 'stop_place')
                or body.coordinate_revision != (point['revision'] if point else None)
                or (body.origin == 'gps' and not point)):
            raise HTTPException(422, 'Holdeplassen har ingen bekreftet plattformkobling for dette lagringsforsøket.')
        lifecycle = workday_lifecycle_storage.current(conn, plan)
        trip = driving_trip(conn, plan, lifecycle, previous)
        if body.driving:
            state = lifecycle['state']
            if state != 'active' and not (state == 'confirmed' and body.origin == 'manual'):
                raise HTTPException(409, 'Skiftet må være startet og aktivt.')
            if body.origin == 'gps' and (trip is None or not trip['active'] or trip['activity_id'] != body.activity_id):
                raise HTTPException(409, 'Bekreft turen manuelt før GPS-anslaget kan lagres.')
        else:
            if trip and trip['active'] and trip['activity_id'] != body.activity_id:
                raise HTTPException(409, 'Bekreft turbyttet i Dagen din.')
            selection = conn.execute('SELECT activity_id FROM workday_selections WHERE workday_id=%s',
                                     (identifier,)).fetchone()
            if not selection or selection['activity_id'] != body.activity_id:
                raise HTTPException(409, 'Valgt aktivitet er endret. Åpne den valgte aktiviteten igjen.')
        if body.finish_deadhead:
            expected = body.finish_deadhead
            if (lifecycle['state'] != 'active' or not trip or not trip['active']
                    or trip['activity_id'] != expected.activity_id or trip['selection_revision'] != expected.selection_revision):
                raise HTTPException(409, 'Aktiv tur er endret. Hent lagret turstatus.')
            driving = [item for item in plan['content']['activities'] if planned_type(plan, item) in DRIVING_TYPES]
            pair = next(((current, following) for current, following in zip(driving, driving[1:])
                         if current['id'] == str(expected.activity_id)), None)
            if (not body.driving or body.origin != 'manual' or body.carried_from_revision is not None
                    or not pair or planned_type(plan, pair[0]) == 'trip' or planned_type(plan, pair[1]) != 'trip'
                    or pair[1]['id'] != str(body.activity_id) or call['position'] != route['start_position'] or not point):
                raise HTTPException(422, 'Bekreft første stopp på ruteturen som følger tomkjøringen.')
        now = conn.execute('SELECT clock_timestamp() AS now').fetchone()['now']
        evidence = position_coordinates.instant(body.evidence_at)
        if not plan['confirmed_at'] - timedelta(seconds=5) <= evidence <= now + timedelta(seconds=5):
            raise HTTPException(422, 'Tidspunktet for holdepunktet kunne ikke bekreftes.')
        if previous and evidence < (previous['asserted_at'] or previous['evidence_at']):
            raise HTTPException(409, STALE_ANCHOR)
        if body.carried_from_revision is not None:
            choices = remap(previous, route_view) if previous else []
            if (body.origin != 'manual' or not previous or body.carried_from_revision != previous['revision']
                    or previous['activity_id'] == body.activity_id or len(choices) != 1 or choices[0] != call
                    or previous['stop_place_id'] != parent or not point
                    or previous['coordinate_revision'] != point['revision']
                    or previous['mapping_revision'] != point['mapping_revision']
                    or previous['quay_version'] != point['quay_version']
                    or previous['stop_place_version'] != point['stop_place_version']):
                raise HTTPException(409, 'Det lagrede holdepunktet må velges manuelt i denne kjøringen.')
        new_driving_leg = body.driving and body.origin == 'gps' and (not previous or previous['activity_id'] != body.activity_id)
        if previous and body.origin == 'gps' and not new_driving_leg:
            before = next((value['position'] for value in route_view['calls']
                           if value['occurrence_id'] == previous['occurrence_id']), None)
            if (previous['activity_id'] != body.activity_id or previous['route_basis'] != body.route_basis
                    or before is None or before >= call['position']
                    or any(not value['coordinates'] for value in route_view['calls']
                           if before <= value['position'] <= call['position'])):
                raise HTTPException(409, 'Velg en ny forekomst manuelt før GPS-anslaget kan lagres.')
            if previous['origin'] == 'gps' and evidence - previous['evidence_at'] < MIN_GPS_SAVE_GAP:
                raise HTTPException(429, 'Det er for kort tid siden forrige GPS-holdepunkt ble lagret.')
        if not previous and body.origin == 'gps' and not new_driving_leg:
            raise HTTPException(409, 'Velg en forekomst manuelt før GPS-anslaget kan lagres.')
        if body.expected_revision >= MAX_RECEIPTS:
            raise HTTPException(429, 'Grensen for holdepunkt i denne arbeidsdagen er nådd.')
        revision = body.expected_revision + 1
        workday_storage.owned(conn, owner, identifier, request)
        receipt = conn.execute('INSERT INTO workday_position_anchor_operations '
                               '(id,workday_id,payload_hash,anchor_revision,accepted_at) VALUES(%s,%s,%s,%s,%s) '
                               'ON CONFLICT(id) DO NOTHING RETURNING *',
                               (body.operation_id, identifier, digest, revision, now)).fetchone()
        if not receipt:
            draft_storage.deny()
        fields = ('workday_id', 'activity_id', 'revision', 'route_revision', 'route_basis', 'source_version',
                  'coordinate_revision', 'mapping_revision', 'quay_version', 'stop_place_version', 'service_date',
                  'journey_id', 'pattern_id', 'occurrence_id', 'quay_id', 'stop_place_id', 'origin',
                  'evidence_at', 'asserted_at', 'saved_at', 'carried_from')
        asserted = evidence if body.origin == 'manual' else None
        carried = None
        if body.carried_from_revision is not None:
            # Preserve the offered evidence alongside the new assertion, with
            # at most one prior source and no nested handoff history.
            carried_fields = ('activity_id', 'revision', 'route_revision', 'route_basis', 'source_version',
                              'coordinate_revision', 'mapping_revision', 'quay_version', 'stop_place_version',
                              'service_date', 'journey_id', 'pattern_id', 'occurrence_id', 'quay_id',
                              'stop_place_id', 'origin', 'evidence_at')
            carried = Jsonb(jsonable_encoder({field: previous[field] for field in carried_fields}))
        conn.execute(f'INSERT INTO workday_position_anchors ({",".join(fields)}) VALUES '
                     f'({",".join(["%s"] * len(fields))}) ON CONFLICT(workday_id) DO UPDATE SET '
                     + ','.join(f'{field}=EXCLUDED.{field}' for field in fields[1:]),
                     (identifier, body.activity_id, revision, route['decision_revision'], route['basis'],
                      route['source_version'], body.coordinate_revision, point['mapping_revision'] if point else None,
                      point['quay_version'] if point else None, point['stop_place_version'] if point else None,
                      route['service_date'], route['journey_id'], route['pattern_id'], call['occurrence_id'],
                      quay, parent, body.origin, evidence, asserted, now, carried))
        if body.driving and body.origin == 'manual' and lifecycle['state'] == 'active':
            if body.finish_deadhead:
                workday_outcome_storage.record_outcome(conn, identifier, body.finish_deadhead.activity_id, 'completed')
            save_driving_trip(conn, identifier, body.activity_id, max(revision, (trip['selection_revision'] + 1) if trip else 1), True)
        elif body.driving and body.origin == 'gps':
            # Persist the selection revision when continuing a legacy anchor.
            conn.execute(
                'INSERT INTO workday_driving_trips(workday_id,activity_id,selection_revision,active) VALUES (%s,%s,%s,true) '
                'ON CONFLICT(workday_id) DO NOTHING',
                (identifier, body.activity_id, trip['selection_revision']),
            )
        workday_storage.owned(conn, owner, identifier, request)
        return accepted(receipt)
