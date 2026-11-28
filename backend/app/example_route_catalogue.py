"""Build the local January 2030 timetable from the versioned example PDFs."""

from argparse import ArgumentParser
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from hashlib import sha256
import json
import os
from pathlib import Path

from psycopg.types.json import Jsonb

from . import import_route_matching, route_catalogue
from .pdf_import import parse_document
from .private_import import interpret
from .private_storage import database

MANIFEST = 'local-shift-examples-v1'
COUNTS = (15, 8, 2, 5, 1, 6, 9, 11, 0)


def stop_rows(document):
    rows = []
    for source in document['provenance']['source_rows']:
        fields = source['fields']
        if 'label' in fields:
            rows.append([])
            if fields['origin'] and fields['start']:
                rows[-1].append((fields['origin'], fields['start']))
        elif 'origin' in fields:
            rows[-1].append((fields['origin'], fields['start']))
        elif 'destination' in fields:
            rows[-1].append((fields['destination'], fields['end']))
    return rows


def local_times(day, activity, stops):
    start = datetime.fromisoformat(activity['start_instant'])
    end = datetime.fromisoformat(activity['end_instant'])
    previous = start
    for name, value in stops:
        hour, minute = map(int, value.split(':'))
        candidate = datetime.combine(day, start.timetz()).replace(hour=0, minute=0) + timedelta(hours=hour, minutes=minute)
        if candidate < previous:
            candidate += timedelta(days=1)
        if candidate < previous or candidate > end:
            raise ValueError(f'Unproven PDF stop time for {name}')
        yield name, candidate
        previous = candidate
    if previous != end:
        raise ValueError('Last stop does not preserve PDF end time')


def timed(day, stamp):
    return {'raw_time': stamp.strftime('%H:%M:%S'), 'raw_day_offset': None,
            'day_offset': (stamp.date() - day).days, 'calendar_time': stamp.isoformat(),
            'utc': stamp.astimezone(UTC).isoformat()}


def build_calls(day, activity, stops, pattern, extra, quays, journey_id, headsign):
    rows = [(name, stamp, quay) for (name, stamp), quay in zip(local_times(day, activity, stops), pattern['quays'], strict=True)]
    if rows[0][1] != datetime.fromisoformat(activity['start_instant']):
        raise ValueError('First stop does not preserve PDF start time')
    if extra:
        initial = rows[0][1]
        added = [(name, initial + timedelta(seconds=delta), quay) for name, quay, delta in extra]
        if sorted(added, key=lambda item: item[1]) != added or not initial < added[0][1] < added[-1][1] < rows[1][1]:
            raise ValueError('Extra demonstration stops must be ordered between the first two PDF stops')
        rows[1:1] = added
    calls = []
    for position, (name, stamp, quay) in enumerate(rows, 1):
        parents = {record['stop_place_id'] for record in quays[quay]['versions']} if quay else set()
        call_time = timed(day, stamp)
        calls.append({'position': position, 'occurrence_id': f'{journey_id}/{position}',
                      'scheduled_stop_point_id': f'TRO:ScheduledStopPoint:local-example-{quay or position}',
                      'stop_place_id': next(iter(parents)) if len(parents) == 1 else None,
                      'quay_id': quay, 'name': name, 'headsign': headsign,
                      'arrival': call_time if position > 1 else None,
                      'departure': call_time if position < len(rows) else None,
                      'boarding': position < len(rows), 'alighting': position > 1})
    return calls


def build(root):
    source_bytes = (root / 'Rutegrunnlag-2030.json').read_bytes()
    basis = json.loads(source_bytes)
    if basis['manifest'] != MANIFEST:
        raise ValueError('Unexpected example catalogue revision')
    timetable = defaultdict(dict)
    parsed = {}
    digest = sha256(source_bytes)
    for index, count in enumerate(COUNTS, 1):
        file = root / f'Eksempel-{index}-anonymisert.pdf'
        raw = file.read_bytes()
        digest.update(raw)
        document = parse_document(raw)
        parsed[index] = interpret(document)
        if parsed[index].service_date.strftime('%Y-%m') != '2030-01':
            raise ValueError(f'Unexpected service month in {file.name}')
        rows = stop_rows(document)
        trips = [item for item in document['activities'] if item['kind'] == 'trip']
        if len(trips) != count:
            raise ValueError(f'Unexpected passenger trip count in {file.name}')
        day = parsed[index].service_date
        for item in trips:
            line, code = item['line'], item['trip_id']
            shift = document['header']['shift_id']
            stops = rows[item['source_order'] - 1]
            pattern = basis['patterns']['|'.join([line, *(name for name, _ in stops)])]
            key = f'{shift}/{line}/{code}'
            journey_id = f'TRO:ServiceJourney:local-example-{shift}-{line}-{code}-{item["source_order"]}'
            pattern_id = 'TRO:JourneyPattern:local-example-' + sha256(repr((line, pattern)).encode()).hexdigest()[:24]
            headsign = pattern['destination']
            calls = build_calls(day, item, stops, pattern, basis['extra_demo_stops'].get(key), basis['quays'], journey_id, headsign)
            timetable[day, line][journey_id] = {
                'journey_id': journey_id, 'journey_version': MANIFEST, 'pattern_id': pattern_id, 'pattern_version': MANIFEST,
                'line_id': route_catalogue.LINE_IDS.get(line, route_catalogue.EXAMPLE_LINE_ID), 'route_id': None,
                'private_code': code, 'direction': pattern['direction'], 'headsign': headsign, 'service_date': day.isoformat(),
                'calendar': {'service_date': day.isoformat()}, 'calls': calls,
            }
    return basis, parsed, timetable, digest.hexdigest()


def publish(root):
    if os.environ.get('PRIVATE_LOOPBACK_DEVELOPMENT') != '1':
        raise SystemExit('Eksempelkatalogen støttes bare i et lokalt loopback-miljø.')
    basis, parsed, timetable, digest = build(root)
    platform = basis['platform_source']
    observed = datetime.fromisoformat(basis['observed_at'])
    provenance = {'provider': 'Lokalt eksempelgrunnlag', 'generation': '1', 'sha256': digest,
                  'observed_at': observed.isoformat(), 'timezone': 'Europe/Oslo', 'line_publication': None,
                  'manifest_revision': MANIFEST, 'nsr_revision': platform['revision'],
                  'platform_reference_generation': basis['route_generation']}
    with database() as conn:
        for quay, record in basis['quays'].items():
            conn.execute('INSERT INTO public_quay_versions VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING',
                         (platform['revision'], quay, Jsonb(platform), Jsonb(record)))
        for (day, code), journeys in timetable.items():
            inserted = conn.execute("""
                INSERT INTO public_route_days VALUES (%s,%s,%s,%s,%s)
                ON CONFLICT(service_date,line_code) DO UPDATE SET observed_at=EXCLUDED.observed_at,
                    provenance=EXCLUDED.provenance, journeys=EXCLUDED.journeys
                WHERE public_route_days.provenance->>'manifest_revision'=%s RETURNING service_date
                """, (day, code, observed, Jsonb(provenance), Jsonb(journeys), MANIFEST)).fetchone()
            if not inserted:
                raise ValueError('Example loader refuses to replace a different dated source')
        now = conn.execute('SELECT clock_timestamp() AS now').fetchone()['now']
        for index, content in parsed.items():
            summaries = import_route_matching.summaries(conn, content, now)
            matched = sum(row['outcome'] == 'matched' for row in summaries)
            if matched != COUNTS[index - 1] or matched != len(summaries):
                raise ValueError(f'Example {index}: expected {COUNTS[index - 1]}, found {matched}')
            print(f'Eksempel {index} · {content.service_date} · {matched}/{COUNTS[index - 1]} rutetreff')


if __name__ == '__main__':
    cli = ArgumentParser(description=__doc__)
    cli.add_argument('root', type=Path, nargs='?', default=Path('/fixtures'))
    publish(cli.parse_args().root)
