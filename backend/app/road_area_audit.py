"""Audit every directed link in a dated road package against NVDB and DATEX.

Capture DATEX with road_situation_source --fetch. Supply an authenticated
/road-areas/pilot JSON response captured at the same time with --response to
check the published payload. Without it, audit the payload built from the
receipts by the same code used by the endpoint.
"""

import argparse
from collections import Counter
import csv
from datetime import datetime
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile

from . import road_area_api as api, road_area_catalogue as catalogue, road_situation_source as situations
from .road_area_evidence import registered_speed


NAMED_ROADS = {'Ramfjordnesvegen', 'Innlandsvegen', 'Solstrandvegen'}


def corridor(name, road_reference):
    if name in NAMED_ROADS:
        return name
    reference = road_reference or ''
    section = re.match(r'^EV8 S([234])D1 m([0-9]+)', reference)
    if section and (section[1] != '4' or int(section[2]) <= 291):
        return 'E8 to Innlandsvegen'
    return ''


def expected_limit(edge, day, active, now=None):
    if not edge['direction_verified']:
        return None, 'unresolved-direction'
    evidence = edge['speed_evidence']
    speed, basis = registered_speed(edge['start'], edge['end'], evidence, day)
    parent = edge['parent_evidence']
    if parent:
        placement = parent['placement']
        if placement.get('retning') in ('MED', 'MOT') and parent['speed_basis'] != 'invalid-placement':
            inherited, parent_basis = registered_speed(
                placement['startposisjon'], placement['sluttposisjon'], parent['speed_evidence'], day,
            )
        else:
            inherited, parent_basis = None, 'invalid-placement'
        if speed is None and basis == 'incomplete-limit' and not evidence and parent_basis == 'registered-static':
            speed, basis = inherited, 'registered-parent'
        elif speed is not None and speed != inherited:
            return None, 'parent-unresolved-or-different'
    if speed is not None and any(situations.affects_edge(
            event, edge['road_reference'], edge['shape'], now=now, registered=True) for event in active):
        return None, 'active-situation'
    return speed, basis


def inspect(raw, capture, now, response=None):
    day, _, _, source, areas = catalogue.prepare_bytes(raw, b'', now=now)
    if now.astimezone(catalogue.OSLO).date() != day or capture.get('url') != situations.url():
        raise ValueError('Audit time and DATEX scope must match the NVDB package')
    _, _, _, graph, pages = catalogue.read_source(raw, now)
    with ZipFile(BytesIO(raw)) as archive:
        network = catalogue.read_series(archive, [page for page in pages if page['file'].startswith('network-')], 'network', day)
    names = {row['referanse']: (row.get('adresse') or {}).get('navn', '') for row in network}

    snapshot = situations.parse(capture['geojson'].encode(), capture['http_date'], now)
    lease = situations.instant(snapshot['observed_at']) + situations.LEASE
    if now >= lease:
        raise ValueError('The DATEX evidence expired before the audit time')
    pilot = api.pilot_row([{'revision': area['revision'], 'manifest': area, 'review': None} for area in areas.values()])
    if pilot is None:
        raise ValueError('The areas do not form a complete pilot response')
    bounds, roads = pilot['manifest']['situationBounds'], pilot['manifest']['roadNumbers']
    relevant = [event for event in situations.bounded_events(snapshot['events'])
                if situations.affects(event, None, bounds)
                or event['bounds'] is None and event['road'] in roads]
    active = situations.active(relevant, now)
    manifest, _, _ = api.effective_manifest(pilot, active, lease, situations.next_change(relevant, now), now)
    if response is not None:
        captured = response['manifest']
        if response['status'] != 'qualified' or captured['revision'] != manifest['revision']:
            raise ValueError('Published response does not match the package inputs and audit time')
        manifest = captured

    edges = manifest['packages'][0]['edges']
    published = {edge['id']: edge for edge in edges}
    graph_ids = {edge['id'] for edge in graph}
    if len(published) != len(edges) or set(published) - graph_ids:
        raise ValueError('Published response contains duplicate or unsupported links')

    for edge in graph:
        name = names[edge['reference']]
        actual = published.get(edge['id'])
        expected, basis = expected_limit(edge, day, active, now)
        status = 'missing' if actual is None else 'match'
        if actual is not None and (actual['kmh'] != expected or actual['shape'] != edge['shape']
                                   or actual['from'] != str(edge['from']) or actual['to'] != str(edge['to'])
                                   or actual['successors'] != edge['successors']
                                   or any(actual.get(key, False) != edge.get(key, False)
                                          for key in ('elevations', 'splitStart', 'splitEnd'))):
            status = 'mismatch'
        yield {'edge': edge['id'], 'corridor': corridor(name, edge['road_reference']), 'road': edge['road_reference'],
               'name': name, 'from': edge['from'], 'to': edge['to'], 'expected_kmh': expected,
               'published_kmh': actual['kmh'] if actual is not None else None, 'basis': basis, 'status': status,
               'nvdb_sha256': source['sha256'], 'datex_sha256': snapshot['sha256']}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path, help='dated NVDB evidence archive')
    parser.add_argument('situations', type=Path, help='DATEX envelope saved by the fetch command')
    parser.add_argument('output', type=Path, help='CSV output with one row per directed link')
    parser.add_argument('--at', type=datetime.fromisoformat, required=True, help='timezone-aware replay time')
    parser.add_argument('--response', type=Path, help='optional captured JSON from /road-areas/pilot')
    args = parser.parse_args()
    if args.at.utcoffset() is None:
        parser.error('--at must include a UTC offset')
    rows = list(inspect(catalogue.read_bounded(args.archive, catalogue.MAX_ARCHIVE),
                        json.loads(args.situations.read_text(encoding='utf-8-sig')), args.at,
                        json.loads(args.response.read_text(encoding='utf-8-sig')) if args.response else None))
    with args.output.open('x', encoding='utf-8', newline='') as file:
        writer = csv.DictWriter(file, rows[0])
        writer.writeheader()
        writer.writerows(rows)
    counts = Counter(row['status'] for row in rows)
    print(json.dumps({'links': len(rows), 'status': counts, 'numeric': sum(row['published_kmh'] is not None for row in rows)}))
    return int(counts['match'] != len(rows))


if __name__ == '__main__':
    raise SystemExit(main())
