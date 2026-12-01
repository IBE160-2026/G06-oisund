from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field

from . import auth, workday_bus_storage, workday_lifecycle_storage, workday_storage
from .draft_domain import StrictModel
from .private_storage import database
from .workday_lifecycle_domain import LifecycleRecord

router = APIRouter()


class ResumeState(StrictModel):
    workday_id: UUID | None
    revision: int = Field(ge=0, strict=True, le=9007199254740991)


def require_driving(conn, plan):
    lifecycle = workday_lifecycle_storage.current(conn, plan)
    if lifecycle['state'] != 'active':
        raise HTTPException(409, 'Skiftet er ikke aktivt.')
    workday_bus_storage.require_known(conn, plan)
    return lifecycle


def stored(conn, session):
    return conn.execute(
        'SELECT workday_id,revision FROM session_driving_resume WHERE session_hash=%s',
        (session['token_hash'],),
    ).fetchone() or {'workday_id': None, 'revision': 0}


@router.get('/driving-resume', response_model=ResumeState)
def read_resume(request: Request):
    with database() as conn:
        session = auth.session(conn, request)
        value = stored(conn, session)
        if value['workday_id'] is not None:
            try:
                plan = workday_storage.owned(conn, session['owner'], value['workday_id'], request)
                require_driving(conn, plan)
            except HTTPException as error:
                if error.status_code not in {404, 409, 410}:
                    raise
                value = conn.execute(
                    'UPDATE session_driving_resume SET workday_id=NULL, revision=revision+1 '
                    'WHERE session_hash=%s RETURNING workday_id,revision', (session['token_hash'],),
                ).fetchone()
        auth.session(conn, request)
        return value


@router.post('/driving-resume', response_model=ResumeState)
def write_resume(body: ResumeState, request: Request):
    with database() as conn:
        session = auth.session(conn, request)
        value = stored(conn, session)
        if body.revision != value['revision']:
            raise HTTPException(409, 'Gjenopptaksvalget er endret.')
        if body.workday_id is not None:
            plan = workday_storage.owned(conn, session['owner'], body.workday_id, request)
            require_driving(conn, plan)
        auth.session(conn, request)
        return conn.execute(
            'INSERT INTO session_driving_resume(session_hash,workday_id,revision) VALUES (%s,%s,1) '
            'ON CONFLICT(session_hash) DO UPDATE SET workday_id=EXCLUDED.workday_id,'
            'revision=session_driving_resume.revision+1 RETURNING workday_id,revision',
            (session['token_hash'], body.workday_id),
        ).fetchone()


@router.get('/workdays/{identifier}/driving-access', response_model=LifecycleRecord)
def driving_access(identifier: UUID, request: Request):
    with database() as conn:
        session = auth.session(conn, request)
        plan = workday_storage.owned(conn, session['owner'], identifier, request)
        return require_driving(conn, plan)
