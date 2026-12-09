"""Owner-scoped untimed driving on the published field catalogue."""

from datetime import date, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import AwareDatetime, Field
from psycopg.types.json import Jsonb

from . import draft_storage, position_coordinates, quay_catalogue, route_catalogue
from .draft_domain import StrictModel
from .driving_notice_api import project_notices
from .private_storage import database
from .route_reference_api import JourneyId, LineCode, SourceDigest
from .route_reference_storage import now_for

router = APIRouter()

FIELD_DAYS = """
WITH published AS (
    SELECT * FROM public_route_days WHERE provenance->>'manifest_revision'='tromso-city'
), field_days AS (
    SELECT * FROM published WHERE service_date >= (SELECT max(service_date)-13 FROM published)
)
"""


class Start(StrictModel):
    id: UUID
    service_date: date
    line_code: str = Field(max_length=3)
    journey_id: JourneyId
    source_sha256: SourceDigest
    position: int = Field(ge=1, le=250, strict=True)
    automatic: bool = Field(default=False, strict=True)


class Progress(StrictModel):
    id: UUID
    position: int = Field(ge=1, le=250, strict=True)
    expected_progress_at: AwareDatetime | None = None


class Reanchor(StrictModel):
    id: UUID
    occurrence_id: str = Field(min_length=1, max_length=500)
    expected_progress_at: AwareDatetime


class Finish(StrictModel):
    id: UUID


def calls_for(conn, identifier, reference):
    data = quay_catalogue.load_for_reference(conn, reference)
    return position_coordinates.view(reference, identifier, data, conn=conn)['calls']


def reference_for(conn, identifier, code, day, journey_id, digest):
    row = conn.execute(FIELD_DAYS + """
        SELECT provenance, journeys->%s AS journey FROM field_days
        WHERE line_code=%s AND service_date=%s AND provenance->>'sha256'=%s
        """, (journey_id, code, day, digest)).fetchone()
    if not row or not row['journey']:
        raise HTTPException(409, 'Feltkatalogen er endret. Velg traseen på nytt.')
    journey, provenance = row['journey'], row['provenance']
    return {**journey, 'activity_id': str(identifier), 'decision_revision': 1,
            'status': 'compatible', 'start_position': 1, 'end_position': len(journey['calls']),
            'provenance': provenance, 'position_coordinate_revision': provenance.get('nsr_revision')}


@router.get('/test-trip/lines')
def lines(request: Request):
    with database() as conn:
        draft_storage.authorized(conn, request)
        rows = conn.execute(FIELD_DAYS + "SELECT DISTINCT line_code FROM field_days WHERE journeys <> '{}'::jsonb").fetchall()
        found = {row['line_code'] for row in rows}
        return {'lines': [line for line in route_catalogue.CODES if line in found]}


def ranked_variants(conn, line_code):
    rows = conn.execute(FIELD_DAYS + """,
        departures AS (
            SELECT service_date, provenance->>'sha256' AS source_sha256, j.key AS journey_id,
                   j.value->>'pattern_id' AS pattern_id, j.value->>'direction' AS direction,
                   j.value->>'headsign' AS destination, stops.sequence
            FROM field_days CROSS JOIN LATERAL jsonb_each(journeys) j
            CROSS JOIN LATERAL (
                SELECT jsonb_agg(jsonb_build_array(
                    coalesce(nullif(call->>'quay_id', ''), call->>'scheduled_stop_point_id'), call->>'name'
                ) ORDER BY occurrence) AS sequence
                FROM jsonb_array_elements(j.value->'calls') WITH ORDINALITY AS c(call, occurrence)
            ) stops
            WHERE line_code=%s
        ), ranked AS (
            SELECT DISTINCT ON (direction, sequence) *,
                   count(*) OVER (PARTITION BY direction, sequence) AS departure_count
            FROM departures
            ORDER BY direction, sequence, service_date DESC, journey_id
        )
        SELECT service_date, source_sha256, journey_id, pattern_id, direction, destination, sequence
        FROM ranked ORDER BY departure_count DESC, direction, destination, sequence
        """, (line_code,)).fetchall()
    for row in rows:
        row['stops'] = [name for _, name in row.pop('sequence')]
    return rows


@router.get('/test-trip/variants')
def variants(line_code: LineCode, request: Request):
    with database() as conn:
        draft_storage.authorized(conn, request)
        return {'variants': ranked_variants(conn, line_code)}


def current(conn, owner, *, lock=False):
    query = 'SELECT * FROM private_test_trips WHERE owner=%s AND expires_at>clock_timestamp()'
    return conn.execute(query + (' FOR UPDATE' if lock else ''), (owner,)).fetchone()


def presentation(conn, row):
    if not row:
        return {'trip': None}
    reference = row['reference']
    return {'trip': {key: row[key] for key in ('id', 'line_code', 'position', 'progress_at', 'expires_at')} |
            {key: reference[key] for key in ('direction', 'headsign')}
            | {'calls': calls_for(conn, row['id'], reference), 'position_confirmed': not reference.get('awaiting_position', False)}}


@router.get('/test-trip')
def read(request: Request):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        return presentation(conn, current(conn, owner))


@router.post('/test-trip')
def start(body: Start, request: Request):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        conn.execute('SELECT id FROM accounts WHERE id=%s FOR UPDATE', (owner,))
        existing = current(conn, owner)
        if existing:
            if existing['id'] != body.id:
                raise HTTPException(409, 'En testtur er allerede aktiv. Åpne den fra Dagen din.')
            return presentation(conn, existing)
        reference = reference_for(conn, body.id, body.line_code, body.service_date, body.journey_id, body.source_sha256)
        position = 1 if body.automatic else body.position
        if not 1 <= position <= reference['end_position']:
            raise HTTPException(422, 'Velg et startstopp i traseen.')
        if body.automatic:
            reference['awaiting_position'] = True
        now = now_for(conn)
        row = conn.execute("""
            INSERT INTO private_test_trips VALUES (%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT(owner) DO UPDATE SET id=EXCLUDED.id, line_code=EXCLUDED.line_code, reference=EXCLUDED.reference,
                position=EXCLUDED.position, progress_at=EXCLUDED.progress_at, expires_at=EXCLUDED.expires_at RETURNING *
            """, (owner, body.id, body.line_code, Jsonb(reference), position, now, now+timedelta(days=7))).fetchone()
        return presentation(conn, row)


@router.post('/test-trip/progress')
def progress(body: Progress, request: Request):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        row = current(conn, owner, lock=True)
        if not row or row['id'] != body.id:
            draft_storage.deny()
        require_progress(row, body.expected_progress_at)
        if body.position > row['reference']['end_position']:
            raise HTTPException(422, 'Holdeplassen finnes ikke i testturen.')
        if body.position > row['position'] or row['reference'].get('awaiting_position'):
            row = save_progress(conn, owner, body.position)
        return {key: row[key] for key in ('id', 'position', 'progress_at')}


def require_progress(row, expected: datetime | None):
    if expected is not None and row['progress_at'] != expected:
        raise HTTPException(409, 'Holdeplassprogresjonen er endret. Kontroller gjeldende stopp.')


def save_progress(conn, owner, position):
    return conn.execute("UPDATE private_test_trips SET position=%s, progress_at=clock_timestamp(), "
                        "reference=reference-'awaiting_position' "
                        'WHERE owner=%s RETURNING *', (position, owner)).fetchone()


@router.post('/test-trip/reanchor')
def reanchor(body: Reanchor, request: Request):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        row = current(conn, owner, lock=True)
        if not row or row['id'] != body.id:
            draft_storage.deny()
        require_progress(row, body.expected_progress_at)
        call = next((item for item in calls_for(conn, row['id'], row['reference'])
                     if item['occurrence_id'] == body.occurrence_id), None)
        if not call or not call['quay_id'] or not call['stop_place_id']:
            raise HTTPException(422, 'Velg en holdeplass med bekreftet plattform på testturen.')
        return presentation(conn, save_progress(conn, owner, call['position']))


@router.post('/test-trip/finish')
def finish(body: Finish, request: Request):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        conn.execute('DELETE FROM private_test_trips WHERE owner=%s AND id=%s', (owner, body.id))
        return presentation(conn, current(conn, owner))


@router.get('/test-trip/{identifier}/notices')
def driving_notices(identifier: UUID, request: Request):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        row = current(conn, owner)
        if not row or row['id'] != identifier:
            draft_storage.deny()
        # This test run did not take the dated departure chosen as its template.
        route = {**row['reference'], 'journey_id': None}
        result = project_notices(conn, owner, {'type': 'trip', 'line': row['line_code']}, route)
        return {'workday_id': identifier, 'activity_id': identifier, **result}
