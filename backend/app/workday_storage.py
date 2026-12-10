"""Owner-serialized confirmation, independent snapshots and bounded retry metadata."""
from uuid import uuid4

from fastapi import HTTPException
from psycopg.types.json import Jsonb

from . import auth, draft_storage, route_reference_storage
from .private_storage import database
from .draft_domain import DraftContent
from .route_reference_storage import REVIEW_PROJECTION
from .workday_domain import SUPPORTED_TYPES, assessment


def split_review_revision(value):
    if value is not None and value >= REVIEW_PROJECTION:
        return value - REVIEW_PROJECTION, True
    return value, False


def presentation(conn, row):
    content = DraftContent.model_validate(row['content'])
    directions = conn.execute(
        """SELECT reference FROM workday_route_references
           WHERE workday_id=%s AND reference->>'selection_mode'='automatic'
             AND reference->>'status'='compatible'
             AND reference#>>'{field_decisions,direction,mode}'='source'""",
        (row['id'],),
    ).fetchall()
    projected = route_reference_storage.effective_content(content, [item['reference'] for item in directions])
    return {'id': row['id'], 'source_draft_id': row['source_draft_id'],
            'source_revision': row['source_revision'], 'confirmed_at': row['confirmed_at'],
            'final_end': row['final_end'], 'expires_at': row['expires_at'], 'state': 'confirmed',
            'draft': projected.model_dump(mode='json'),
            'acknowledgements': row['acknowledgements'], 'classifications': row['classifications'],
            'unknowns': assessment(content, row['classifications'], row['assessment_policy_version'])['unknowns']}


def owned(conn, owner, identifier, request):
    row = conn.execute('SELECT * FROM workdays WHERE id=%s AND owner=%s FOR UPDATE', (identifier, owner)).fetchone()
    auth.session(conn, request)
    if not row:
        draft_storage.deny()
    if not conn.execute('SELECT %s > clock_timestamp() AS live', (row['expires_at'],)).fetchone()['live']:
        raise HTTPException(410, 'Planen er utløpt.')
    return row


def require_mutable(conn, plan):
    row = conn.execute('SELECT state FROM workday_lifecycles WHERE workday_id=%s', (plan['id'],)).fetchone()
    if row and row['state'] in {'ended', 'aborted'}:
        raise HTTPException(409, 'Skiftet er avsluttet. Planen er skrivebeskyttet.')


def review(request, body):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        source = draft_storage.owned(conn, owner, body.draft_id, request)
        if source['revision'] != body.expected_revision:
            raise HTTPException(409, 'Utkastet er endret. Last inn og gjennomgå den lagrede versjonen.')
        if source['confirmed']:
            raise HTTPException(409, 'Utkastet har allerede en bekreftet plan. Åpne planen.')
        route_revision = route_reference_storage.route_revision(conn, source['id'])
        expected, projected_import = split_review_revision(body.expected_route_revision)
        if expected is not None:
            if expected != route_revision:
                raise HTTPException(409, route_reference_storage.ROUTE_CHANGED)
        elif route_revision and route_reference_storage.current_references(conn, source):
            raise HTTPException(409, route_reference_storage.ROUTE_CHANGED)
        count = conn.execute('SELECT count(*) AS n FROM workday_operations WHERE owner=%s AND workday_id IS NULL AND expires_at > clock_timestamp()', (owner,)).fetchone()['n']
        if count >= 200:
            raise HTTPException(429, 'For mange uavklarte bekreftelser.')
        content = DraftContent.model_validate(source['content'])
        legacy_import = content.import_metadata is not None and not projected_import
        if not legacy_import:
            content = route_reference_storage.effective_content(content, route_reference_storage.current_references(conn, source))
        facts = assessment(content, policy_version=3)
        if facts['expires_at'] and not conn.execute('SELECT %s > clock_timestamp() AS live', (facts['expires_at'],)).fetchone()['live']:
            facts['blockers'].append('Planens slutt + sju dager er allerede utløpt. Rett og lagre tidspunktet.')
        # Bind the view the driver reviewed to this operation. Ordinary stored
        # revisions continue to mean the projected view for pre-existing retries.
        stored_revision = route_revision + (REVIEW_PROJECTION if legacy_import else 0)
        row = conn.execute('INSERT INTO workday_operations(id,owner,draft_id,expected_revision,expires_at,assessment_policy_version,route_revision) '
                           'SELECT %s,%s,id,revision,expires_at,3,%s FROM drafts WHERE id=%s AND expires_at > clock_timestamp() RETURNING id,expires_at',
                           (uuid4(), owner, stored_revision, body.draft_id)).fetchone()
        if not row:
            raise HTTPException(410, 'Utkastet er utløpt.')
        auth.session(conn, request)
        return {**facts, 'operation_id': row['id'], 'operation_expires_at': row['expires_at'],
                'draft_id': source['id'], 'revision': source['revision'], 'draft': content,
                'supported_types': list(SUPPORTED_TYPES)}


def operation(conn, owner, identifier, request):
    metadata = conn.execute('SELECT draft_id,workday_id FROM workday_operations WHERE id=%s AND owner=%s', (identifier, owner)).fetchone()
    if not metadata:
        draft_storage.deny()
    # Match maintenance's source/plan-before-operation lock ordering. Accepted
    # retries never depend on a surviving source draft.
    source = None
    plan = None
    if metadata['workday_id']:
        plan = owned(conn, owner, metadata['workday_id'], request)
    else:
        source = draft_storage.owned(conn, owner, metadata['draft_id'], request)
    row = conn.execute('SELECT * FROM workday_operations WHERE id=%s AND owner=%s FOR UPDATE', (identifier, owner)).fetchone()
    auth.session(conn, request)
    if not row:
        draft_storage.deny()
    if not conn.execute('SELECT %s > clock_timestamp() AS live', (row['expires_at'],)).fetchone()['live']:
        raise HTTPException(410, 'Bekreftelsesforsøket er utløpt.')
    return row, source, plan


def confirm(request, identifier, body):
    payload = body.model_dump(mode='json')
    if body.expected_route_revision is None:
        del payload['expected_route_revision']
    payload['acknowledgements'] = sorted(payload['acknowledgements'])
    digest = draft_storage.fingerprint(identifier, payload)
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        op, source, plan = operation(conn, owner, body.operation_id, request)
        if op['draft_id'] != identifier or op['expected_revision'] != body.expected_revision:
            raise HTTPException(409, 'Bekreftelsesforsøket gjelder en annen versjon.')
        if plan:
            if op['payload_hash'] != digest:
                raise HTTPException(409, 'Bekreftelsesforsøket har andre beslutninger.')
            result = presentation(conn, plan)
            owned(conn, owner, plan['id'], request)
            return result
        if source['revision'] != body.expected_revision:
            raise HTTPException(409, 'Utkastet er endret. Gjennomgå den lagrede versjonen på nytt.')
        route_revision, legacy_import = split_review_revision(op['route_revision'])
        if route_reference_storage.route_revision(conn, identifier) != (route_revision or 0):
            raise HTTPException(409, route_reference_storage.ROUTE_CHANGED)
        route_references = route_reference_storage.current_references(conn, source) if route_revision else []
        expected, _ = split_review_revision(body.expected_route_revision)
        if (expected is not None and expected != route_revision) or (route_references and expected is None):
            raise HTTPException(409, route_reference_storage.ROUTE_CHANGED)
        content = DraftContent.model_validate(source['content'])
        if not legacy_import:
            content = route_reference_storage.effective_content(content, route_references)
        decisions = {str(key): value for key, value in body.classifications.items()}
        facts = assessment(content, decisions, op['assessment_policy_version'])
        if facts['blockers'] or set(decisions) != set(facts['classifications_required']):
            raise HTTPException(422, 'Rett blokkeringene og klassifiser alle ukjente aktivitetstyper.')
        if set(body.acknowledgements) != {item['id'] for item in facts['unknowns']}:
            raise HTTPException(422, 'Alle oppførte ukjente opplysninger må gjennomgås og godtas for denne versjonen.')
        if source['confirmed'] or conn.execute('SELECT id FROM workdays WHERE source_draft_id=%s', (identifier,)).fetchone():
            raise HTTPException(409, 'Utkastet har allerede en bekreftet plan. Åpne planen.')
        auth.session(conn, request)
        row = conn.execute('INSERT INTO workdays(id,owner,source_draft_id,source_revision,final_end,expires_at,content,acknowledgements,classifications,assessment_policy_version) '
                           'SELECT %s,%s,id,revision,%s,%s,%s,%s,%s,%s FROM drafts WHERE id=%s AND owner=%s AND revision=%s '
                           'AND expires_at > clock_timestamp() AND %s > clock_timestamp() '
                           'AND EXISTS (SELECT 1 FROM workday_operations WHERE id=%s AND expires_at > clock_timestamp()) RETURNING *',
                           (uuid4(), owner, facts['final_end'], facts['expires_at'], Jsonb(content.model_dump(mode='json')),
                            Jsonb(sorted(body.acknowledgements)), Jsonb(decisions), op['assessment_policy_version'], identifier, owner, body.expected_revision,
                            facts['expires_at'], body.operation_id)).fetchone()
        if not row:
            raise HTTPException(410, 'Utkastet, forsøket eller planens frist er utløpt.')
        route_reference_storage.freeze(conn, row['id'], route_references)
        conn.execute('UPDATE drafts SET confirmed=true WHERE id=%s', (identifier,))
        accepted = conn.execute('UPDATE workday_operations SET workday_id=%s,payload_hash=%s,expires_at=%s WHERE id=%s '
                                'AND expires_at > clock_timestamp() AND %s > clock_timestamp() '
                                'AND EXISTS (SELECT 1 FROM drafts WHERE id=%s AND revision=%s AND expires_at > clock_timestamp()) RETURNING id',
                                (row['id'], digest, row['expires_at'], body.operation_id, row['expires_at'], identifier, body.expected_revision)).fetchone()
        if not accepted:
            raise HTTPException(410, 'Utkastet, forsøket eller planens frist er utløpt.')
        result = presentation(conn, row)
        auth.session(conn, request)
        return result


def lookup(request, identifier):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        _, _, plan = operation(conn, owner, identifier, request)
        result = presentation(conn, plan) if plan else None
        auth.session(conn, request)
        if plan:
            owned(conn, owner, plan['id'], request)
        return {'state': 'accepted' if plan else 'pending', 'result': result}


def read(request, identifier):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        plan = owned(conn, owner, identifier, request)
        result = presentation(conn, plan)
        auth.session(conn, request)
        owned(conn, owner, identifier, request)
        return result


def listing(request, cursor=None):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        rows = conn.execute(
            """SELECT w.id, w.source_draft_id, w.source_revision, w.content->>'service_date' AS service_date,
                      w.expires_at, coalesce(l.state, 'confirmed') AS state
               FROM workdays w LEFT JOIN workday_lifecycles l ON l.workday_id=w.id
               WHERE w.owner=%s AND w.expires_at > clock_timestamp() AND (%s::uuid IS NULL OR w.id > %s)
               ORDER BY w.id LIMIT 51""", (owner, cursor, cursor),
        ).fetchall()
        auth.session(conn, request)
        final_now = conn.execute('SELECT clock_timestamp() AS now').fetchone()['now']
        scanned_cursor = rows[-1]['id'] if len(rows) > 50 else None
        rows = [row for row in rows if row['expires_at'] > final_now]
        return {'workdays': rows[:50], 'next_cursor': rows[49]['id'] if len(rows) > 50 else scanned_cursor}


def deletion(conn, owner, identifier, request):
    row = conn.execute('SELECT * FROM workday_deletions WHERE id=%s AND owner=%s FOR UPDATE', (identifier, owner)).fetchone()
    auth.session(conn, request)
    if row and not conn.execute('SELECT %s > clock_timestamp() AS live', (row['expires_at'],)).fetchone()['live']:
        raise HTTPException(410, 'Slettingsforsøket er utløpt.')
    return row


def deletion_result(row):
    return {'operation_id': row['id'], 'deleted_id': row['workday_id'], 'source_revision': row['source_revision']}


def deletion_lookup(request, identifier):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        row = deletion(conn, owner, identifier, request)
        if not row:
            draft_storage.deny()
        auth.session(conn, request)
        return deletion_result(row)


def delete(request, identifier, body):
    with database() as conn:
        owner = draft_storage.authorized(conn, request)
        accepted = deletion(conn, owner, body.operation_id, request)
        if accepted:
            if accepted['workday_id'] != identifier or accepted['source_revision'] != body.source_revision:
                raise HTTPException(409, 'Slettingsforsøket gjelder en annen plan eller versjon.')
            auth.session(conn, request)
            return deletion_result(accepted)
        plan = owned(conn, owner, identifier, request)
        if plan['source_revision'] != body.source_revision:
            raise HTTPException(409, 'Planversjonen stemmer ikke. Åpne planen på nytt.')
        receipt = conn.execute('INSERT INTO workday_deletions(id,owner,workday_id,source_revision,expires_at) VALUES (%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING *',
                               (body.operation_id, owner, identifier, body.source_revision, plan['expires_at'])).fetchone()
        if not receipt:
            draft_storage.deny()
        auth.session(conn, request)
        # Recheck the live deadline at acceptance, after receipt insertion. A
        # failed predicate raises inside the transaction and rolls back both.
        removed = conn.execute('DELETE FROM workdays WHERE id=%s AND owner=%s AND source_revision=%s AND expires_at > clock_timestamp() RETURNING id',
                               (identifier, owner, body.source_revision)).fetchone()
        if not removed:
            raise HTTPException(410, 'Planen er utløpt.')
        if not conn.execute('SELECT %s > clock_timestamp() AS live', (plan['expires_at'],)).fetchone()['live']:
            raise HTTPException(410, 'Planen er utløpt.')
        auth.session(conn, request)
        return deletion_result(receipt)
