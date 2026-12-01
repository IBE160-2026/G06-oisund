import asyncio
import logging
from threading import Event, Lock
from contextlib import asynccontextmanager, suppress
from uuid import UUID
from datetime import date
from typing import Annotated

import psycopg
from fastapi import FastAPI, HTTPException, Request, Response, Query
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from . import auth
from . import draft_storage
from . import workday_storage
from . import workday_bus_storage, workday_selection_storage, workday_lifecycle_storage
from .workday_selection_domain import SaveSelection, SelectionRecord, SelectionReceipt
from .workday_lifecycle_domain import StartWorkday, LifecycleRecord, StartReceipt
from .workday_lifecycle_domain import CloseWorkday
from .workday_outcome_domain import SaveOutcome, OutcomeRecord, OutcomeReceipt, WorkdayRecap
from . import workday_outcome_storage
from . import workday_notice_storage
from . import automatic_notice_api, automatic_notice_ingestion
from . import test_trip_api, driving_resume_api
from . import position_anchor_api, road_area_api, road_reference_api, route_reference_api, route_source, weather
from .workday_notice_domain import SaveNotice, NoticeCommand, NoticeRecord, NoticeList, NoticeReceipt, AccountNoticeCommand, SaveAccountNotice, AccountNoticeList
from .notice_reader_domain import NoticeReader
from .workday_bus_domain import SaveBus, BusRecord, BusReceipt
from .workday_domain import ConfirmRequest, ReviewRequest, Review, WorkdayRecord, WorkdayList, WorkdayOperation, DeleteWorkdayRequest, DeletedWorkday
from . import private_import
from .draft_time import LocalTime, TimeResolution, resolve as resolve_time
from .draft_domain import DeleteDraft, DeletedDraft, DraftContent, DraftList, DraftRecord, IssueOperation, IssuedOperation, OperationResult, SaveDraft
from .private_storage import cleanup, database


maintenance_log = logging.getLogger('private.maintenance')
cleanup_lock = Lock()
cleanup_state = {'status': 'not-run', 'consecutive_failures': 0}


def cleanup_health():
    with cleanup_lock:
        return dict(cleanup_state)


def run_cleanup():
    try:
        cleanup()
    except psycopg.Error:
        with cleanup_lock:
            cleanup_state.update(status='failed', consecutive_failures=min(99, cleanup_state['consecutive_failures'] + 1))
        maintenance_log.warning('private_cleanup_failed')
        return False
    with cleanup_lock:
        cleanup_state.update(status='ok', consecutive_failures=0)
    maintenance_log.info('private_cleanup_ok')
    return True


async def maintenance():
    while True:
        await asyncio.sleep(3600)
        await asyncio.to_thread(run_cleanup)


@asynccontextmanager
async def lifespan(app):
    auth.configuration()
    if not run_cleanup():
        # Startup still refuses to serve when initial cleanup cannot run.
        raise RuntimeError('Private startup cleanup unavailable') from None
    await asyncio.to_thread(route_source.at_launch)
    task = asyncio.create_task(maintenance())
    stop_notices = Event()
    notice_task = asyncio.create_task(automatic_notice_ingestion.periodic(stop_notices)) if automatic_notice_ingestion.enabled() else None
    try:
        yield
    finally:
        stop_notices.set()
        await private_import.shutdown()
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
        if notice_task:
            await notice_task


app = FastAPI(title='Privat arbeidsrom', lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
from . import driving_notice_api

app.include_router(automatic_notice_api.router)
app.include_router(driving_notice_api.router)
app.include_router(route_reference_api.router)
app.include_router(test_trip_api.router)
app.include_router(driving_resume_api.router)
app.include_router(position_anchor_api.router)
app.include_router(road_reference_api.router)
app.include_router(road_area_api.router)
app.include_router(weather.router)
app.add_middleware(CORSMiddleware, allow_origins=[auth.configuration()], allow_credentials=True,
                   allow_methods=['GET', 'POST'], allow_headers=['Content-Type', 'X-CSRF-Token'], expose_headers=['Date'])


@app.middleware('http')
async def boundary(request, call_next):
    try:
        if request.method not in {'GET', 'HEAD', 'OPTIONS'}:
            await asyncio.to_thread(auth.check_mutation, request)
            if request.url.path == '/imports/pdf':
                response = await call_next(request)
                response.headers['Cache-Control'] = 'no-store'
                response.headers['Pragma'] = 'no-cache'
                response.headers['X-Content-Type-Options'] = 'nosniff'
                return response
            # Consume incrementally before JSON decoding; Content-Length is untrusted.
            body = bytearray()
            async for chunk in request.stream():
                limit = 1048576 if request.url.path == '/drafts' or request.url.path.startswith('/drafts/') else 32768 if '/notices' in request.url.path else 4096
                if len(body) + len(chunk) > limit:
                    raise HTTPException(413, 'Forespørselen er for stor.')
                body.extend(chunk)
            request._body = bytes(body)
        response = await call_next(request)
    except HTTPException as error:
        response = JSONResponse({'detail': error.detail}, status_code=error.status_code, headers=error.headers)
    except psycopg.Error:
        response = JSONResponse({'detail': 'Tjenesten er utilgjengelig.'}, status_code=503)
    response.headers['Cache-Control'] = 'no-store'
    response.headers['Pragma'] = 'no-cache'
    response.headers['X-Content-Type-Options'] = 'nosniff'
    return response


@app.exception_handler(RequestValidationError)
async def validation_error(request, error):
    # FastAPI's default validation response echoes invalid inputs, including passwords.
    return JSONResponse({'detail': 'Kontroller feltene.'}, status_code=422)


def cookie(response, name, value, age):
    response.set_cookie(name, value, max_age=age, httponly=True, secure=auth.secure_cookies(), samesite='strict', path='/')


def presentation(row):
    return {'account_id': row['owner'], 'created_at': row['created_at'], 'expires_at': row['expires_at']}


@app.get('/health')
def health():
    with database() as conn:
        conn.execute('SELECT 1')
    return {'status': 'ok', 'mode': 'private-local', 'cleanup': cleanup_health()}


@app.get('/auth/csrf')
def csrf(response: Response):
    token = auth.csrf_token()
    cookie(response, auth.CSRF, token, 3600)
    return {'csrf_token': token}


class Credentials(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    username: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=256)


@app.post('/auth/login')
def login(body: Credentials, request: Request, response: Response):
    token, row = auth.authenticate(body.username.strip().casefold(), body.password, auth.admission_source(request))
    # Revoke the existing browser session when changing identity.
    with database() as conn:
        auth.revoke_browser(conn, request)
    cookie(response, auth.SESSION, token, 14 * 86400)
    return presentation(row)


@app.get('/auth/session')
def current(request: Request):
    with database() as conn:
        return presentation(auth.session(conn, request))


@app.get('/accounts/{identifier}')
def profile(identifier: UUID, request: Request):
    with database() as conn:
        owner = auth.session(conn, request)['owner']
        if owner != identifier:
            raise HTTPException(404, 'Tilgangen ble avvist.')
        return {'account_id': owner}


@app.post('/auth/logout')
def logout(request: Request, response: Response):
    with database() as conn:
        auth.revoke_browser(conn, request)
    response.delete_cookie(auth.SESSION, path='/', httponly=True, secure=auth.secure_cookies(), samesite='strict')
    return {'revoked': True}


class PasswordChange(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=12, max_length=256)
    confirmation: str = Field(min_length=12, max_length=256)


@app.post('/auth/password/change')
def change_password(body: PasswordChange, request: Request, response: Response):
    auth.change_password(request, body.current_password, body.new_password, body.confirmation)
    response.delete_cookie(auth.SESSION, path='/', httponly=True, secure=auth.secure_cookies(), samesite='strict')
    return {'changed': True}


class PasswordRecovery(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    username: str = Field(max_length=100)
    code: str = Field(max_length=256)
    new_password: str = Field(min_length=12, max_length=256)
    confirmation: str = Field(min_length=12, max_length=256)


@app.post('/auth/password/recover')
def recover_password(body: PasswordRecovery, request: Request, response: Response):
    from .password_recovery import redeem
    redeem(request, body.username, body.code, body.new_password, body.confirmation)
    response.delete_cookie(auth.SESSION, path='/', httponly=True, secure=auth.secure_cookies(), samesite='strict')
    return {'changed': True}


@app.get('/drafts', response_model=DraftList)
def drafts(request: Request, cursor: UUID | None = None):
    return draft_storage.listing(request, cursor)


@app.post('/imports/pdf', response_model=DraftContent | dict)
async def import_pdf(request: Request):
    content = await private_import.preview(request)
    if request.headers.get('accept') == 'application/vnd.bussassistent.pdf-preview+json':
        return content.model_dump(mode='json') | {'entur_matches': await asyncio.to_thread(private_import.route_matches, request, content)}
    return content


@app.get('/drafts/{identifier}', response_model=DraftRecord)
def draft(identifier: UUID, request: Request):
    return draft_storage.read(request, identifier)


@app.post('/draft-operations', response_model=IssuedOperation)
def issue_operation(body: IssueOperation, request: Request):
    return draft_storage.issue(request, body.draft_id)


@app.get('/draft-operations/{identifier}', response_model=OperationResult)
def find_operation(identifier: UUID, request: Request):
    return draft_storage.lookup(request, identifier)


@app.post('/drafts', response_model=DraftRecord)
def create_draft(body: SaveDraft, request: Request):
    return draft_storage.save(request, None, body)


@app.post('/drafts/{identifier}', response_model=DraftRecord)
def update_draft(identifier: UUID, body: SaveDraft, request: Request):
    return draft_storage.save(request, identifier, body)


@app.post('/drafts/{identifier}/delete', response_model=DeletedDraft)
def delete_draft(identifier: UUID, body: DeleteDraft, request: Request):
    return draft_storage.delete(request, identifier, body)


@app.get('/draft-deletions/{identifier}', response_model=DeletedDraft)
def find_deletion(identifier: UUID, request: Request):
    return draft_storage.deletion_lookup(request, identifier)


@app.post('/draft-times/resolve', response_model=TimeResolution)
def local_time(body: LocalTime, request: Request):
    with database() as conn:
        draft_storage.authorized(conn, request)
        try:
            result = resolve_time(body)
        except (ValueError, OverflowError):
            raise HTTPException(422, 'Kontroller dato og klokkeslett.') from None
        auth.session(conn, request)
        return result


@app.post('/workday-reviews', response_model=Review)
def review_workday(body: ReviewRequest, request: Request):
    return workday_storage.review(request, body)


@app.post('/drafts/{identifier}/confirm', response_model=WorkdayRecord)
def confirm_workday(identifier: UUID, body: ConfirmRequest, request: Request):
    return workday_storage.confirm(request, identifier, body)


@app.get('/workday-operations/{identifier}', response_model=WorkdayOperation)
def find_workday_operation(identifier: UUID, request: Request):
    return workday_storage.lookup(request, identifier)


@app.get('/workdays', response_model=WorkdayList)
def workdays(request: Request, cursor: UUID | None = None):
    return workday_storage.listing(request, cursor)


@app.get('/workdays/{identifier}', response_model=WorkdayRecord)
def workday(identifier: UUID, request: Request):
    return workday_storage.read(request, identifier)


@app.post('/workdays/{identifier}/delete', response_model=DeletedWorkday)
def delete_workday(identifier: UUID, body: DeleteWorkdayRequest, request: Request):
    return workday_storage.delete(request, identifier, body)


@app.get('/workday-deletions/{identifier}', response_model=DeletedWorkday)
def find_workday_deletion(identifier: UUID, request: Request):
    return workday_storage.deletion_lookup(request, identifier)


@app.get('/workdays/{identifier}/physical-bus', response_model=BusRecord)
def physical_bus(identifier: UUID, request: Request):
    return workday_bus_storage.read(request, identifier)


@app.post('/workdays/{identifier}/physical-bus', response_model=BusReceipt)
def save_physical_bus(identifier: UUID, body: SaveBus, request: Request):
    return workday_bus_storage.save(request, identifier, body)


@app.get('/workday-bus-operations/{identifier}', response_model=BusReceipt)
def find_bus_operation(identifier: UUID, request: Request):
    return workday_bus_storage.lookup(request, identifier)


@app.get('/workdays/{identifier}/selection', response_model=SelectionRecord)
def activity_selection(identifier: UUID, request: Request):
    return workday_selection_storage.read(request, identifier)


@app.post('/workdays/{identifier}/selection', response_model=SelectionReceipt)
def save_activity_selection(identifier: UUID, body: SaveSelection, request: Request):
    return workday_selection_storage.save(request, identifier, body)


@app.get('/workday-selection-operations/{identifier}', response_model=SelectionReceipt)
def find_selection_operation(identifier: UUID, request: Request):
    return workday_selection_storage.lookup(request, identifier)


@app.get('/workdays/{identifier}/outcomes', response_model=OutcomeRecord)
def activity_outcomes(identifier: UUID, request: Request):
    return workday_outcome_storage.read(request, identifier)


@app.post('/workdays/{identifier}/outcome', response_model=OutcomeReceipt)
def save_activity_outcome(identifier: UUID, body: SaveOutcome, request: Request):
    return workday_outcome_storage.save(request, identifier, body)


@app.get('/workday-outcome-operations/{identifier}', response_model=OutcomeReceipt)
def find_outcome_operation(identifier: UUID, request: Request):
    return workday_outcome_storage.lookup(request, identifier, 'outcome')


@app.post('/workdays/{identifier}/close', response_model=StartReceipt)
def close_workday(identifier: UUID, body: CloseWorkday, request: Request):
    return workday_outcome_storage.save(request, identifier, body, close=True)


@app.get('/workday-close-operations/{identifier}', response_model=StartReceipt)
def find_close_operation(identifier: UUID, request: Request):
    return workday_outcome_storage.lookup(request, identifier, 'close')


@app.get('/workdays/{identifier}/recap', response_model=WorkdayRecap)
def workday_recap(identifier: UUID, request: Request):
    return workday_outcome_storage.read(request, identifier, recap=True)


@app.get('/workdays/{identifier}/lifecycle', response_model=LifecycleRecord)
def workday_lifecycle(identifier: UUID, request: Request):
    return workday_lifecycle_storage.read(request, identifier)


@app.post('/workdays/{identifier}/start', response_model=StartReceipt)
def start_workday(identifier: UUID, body: StartWorkday, request: Request):
    return workday_lifecycle_storage.save(request, identifier, body)


@app.get('/workday-start-operations/{identifier}', response_model=StartReceipt)
def find_start_operation(identifier: UUID, request: Request):
    return workday_lifecycle_storage.lookup(request, identifier)


@app.get('/workdays/{identifier}/notice-reader', response_model=NoticeReader)
def notice_reader(identifier: UUID, request: Request, line: Annotated[str | None, Query(min_length=1, max_length=100)] = None, calendar_date: date | None = None):
    return workday_notice_storage.reader(request, identifier, line, calendar_date)


@app.get('/notices', response_model=AccountNoticeList)
def account_notices(request: Request, cursor: UUID | None = None):
    return workday_notice_storage.read(request, cursor=cursor)


@app.get('/notices/{notice_id}', response_model=NoticeRecord)
def account_notice(notice_id: UUID, request: Request):
    return workday_notice_storage.read(request, notice_id=notice_id)


class NoticeAdmission(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


@app.post('/notice-operations', response_model=IssuedOperation)
def issue_notice_operation(body: NoticeAdmission, request: Request):
    return workday_notice_storage.issue(request)


@app.post('/notices', response_model=NoticeReceipt)
def create_account_notice(body: SaveAccountNotice, request: Request):
    return workday_notice_storage.save(request, None, body)


@app.post('/notices/{notice_id}', response_model=NoticeReceipt)
def edit_account_notice(notice_id: UUID, body: SaveAccountNotice, request: Request):
    return workday_notice_storage.save(request, None, body, notice_id)


@app.post('/notices/{notice_id}/check', response_model=NoticeReceipt)
def check_account_notice(notice_id: UUID, body: AccountNoticeCommand, request: Request):
    return workday_notice_storage.save(request, None, body, notice_id, 'check')


@app.post('/notices/{notice_id}/end', response_model=NoticeReceipt)
def end_account_notice(notice_id: UUID, body: AccountNoticeCommand, request: Request):
    return workday_notice_storage.save(request, None, body, notice_id, 'end')


@app.get('/workdays/{identifier}/notices', response_model=NoticeList)
def notices(identifier: UUID, request: Request, cursor: UUID | None = None):
    return workday_notice_storage.read(request, identifier, cursor=cursor)


@app.get('/workdays/{identifier}/notices/{notice_id}', response_model=NoticeRecord)
def notice(identifier: UUID, notice_id: UUID, request: Request):
    return workday_notice_storage.read(request, identifier, notice_id)


@app.post('/workdays/{identifier}/notices', response_model=NoticeReceipt)
def create_notice(identifier: UUID, body: SaveNotice, request: Request):
    return workday_notice_storage.save(request, identifier, body)


@app.post('/workdays/{identifier}/notices/{notice_id}', response_model=NoticeReceipt)
def edit_notice(identifier: UUID, notice_id: UUID, body: SaveNotice, request: Request):
    return workday_notice_storage.save(request, identifier, body, notice_id)


@app.post('/workdays/{identifier}/notices/{notice_id}/check', response_model=NoticeReceipt)
def check_notice(identifier: UUID, notice_id: UUID, body: NoticeCommand, request: Request):
    return workday_notice_storage.save(request, identifier, body, notice_id, 'check')


@app.post('/workdays/{identifier}/notices/{notice_id}/end', response_model=NoticeReceipt)
def end_notice(identifier: UUID, notice_id: UUID, body: NoticeCommand, request: Request):
    return workday_notice_storage.save(request, identifier, body, notice_id, 'end')


@app.get('/workday-notice-operations/{identifier}', response_model=NoticeReceipt)
def find_notice_operation(identifier: UUID, request: Request):
    return workday_notice_storage.lookup(request, identifier)
