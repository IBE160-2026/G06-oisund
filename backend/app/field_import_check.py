"""Read-only operator smoke check for a field PDF and the active route catalogue."""

import json
import sys

from . import import_route_matching, position_coordinates, quay_catalogue
from .pdf_import import MAX_BYTES, ImportFailure, extract_pdf
from .private_import import interpret
from .private_storage import database


def check(data):
    content = interpret(extract_pdf(data))
    with database() as conn:
        conn.execute('SET TRANSACTION READ ONLY')
        now = conn.execute('SELECT clock_timestamp() AS now').fetchone()['now']
        sample = conn.execute("""
            SELECT min(service_date) AS first_date, max(service_date) AS last_date, count(*) AS dated_lines,
                   array_agg(DISTINCT line_code ORDER BY line_code) AS lines,
                   min(observed_at) AS oldest_observation, max(observed_at) AS newest_observation,
                   array_agg(DISTINCT provenance->>'generation') AS generations,
                   array_agg(DISTINCT provenance->>'nsr_revision') AS nsr_revisions
            FROM public_route_days WHERE provenance->>'manifest_revision'='tromso-city'
            """).fetchone()
        days, output = {}, []
        indices = {activity.id: index for index, activity in enumerate(content.activities, 1)}
        for activity in import_route_matching.imported_trips(content):
            outcome, match = import_route_matching.activity_match(conn, content, activity, now, days)
            result = import_route_matching.summary(activity.id, outcome, match)
            del result['activity_id']
            result.update(activity=indices[activity.id], line=activity.line, trip=activity.trip)
            if match:
                day, journey, first, last = match
                reference = {**journey, 'activity_id': str(activity.id), 'decision_revision': 1,
                             'start_position': first, 'end_position': last, 'status': 'compatible',
                             'provenance': day['provenance'],
                             'position_coordinate_revision': day['provenance'].get('nsr_revision')}
                calls = position_coordinates.view(reference, activity.id, quay_catalogue.load_for_reference(conn, reference))['calls']
                result.update(qualified_platforms=sum(call['coordinates'] is not None for call in calls),
                              first_quay=calls[0]['quay_id'] if calls else None,
                              last_quay=calls[-1]['quay_id'] if calls else None)
            output.append(result)
    return {'catalogue': sample, 'service_date': content.service_date, 'activities': len(content.activities), 'trips': output}


def main():
    data = sys.stdin.buffer.read(MAX_BYTES + 1)
    if not data or len(data) > MAX_BYTES:
        raise SystemExit('Send én prøve-PDF på maksimalt 10 MiB via stdin.')
    try:
        result = check(data)
    except ImportFailure:
        raise SystemExit('Prøve-PDF-en kunne ikke tolkes.') from None
    print(json.dumps(result, default=str, ensure_ascii=False))
    if any(trip['outcome'] != 'matched' for trip in result['trips']):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
