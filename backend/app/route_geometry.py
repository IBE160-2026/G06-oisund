"""Bounded, directional route geometry from NeTEx ServiceLink projections."""

from itertools import groupby
from math import cos, hypot, radians
import re


NETEX = {'': 'http://www.netex.org.uk/netex', 'gml': 'http://www.opengis.net/gml/3.2'}
MAX_PATH_POINTS = 512
MAX_ROUTE_PATH_POINTS = 8192
MAX_PLATFORM_OFFSET_M = 65


def service_links(shared):
    links = {}
    for link in shared.findall('.//ServiceLink', NETEX):
        identifier = link.get('id')
        if identifier and identifier.startswith('TRO:ServiceLink:'):
            links[identifier] = None if identifier in links else link
    return links


def valid_path(path):
    return (isinstance(path, (list, tuple)) and 2 <= len(path) <= MAX_PATH_POINTS
            and all(
                isinstance(point, (list, tuple)) and len(point) == 2
                and type(point[0]) in (int, float) and type(point[1]) in (int, float)
                and 67 <= point[0] <= 72 and 14 <= point[1] <= 24
                for point in path
            ) and any(point != path[0] for point in path[1:]))


def only_child(element, path):
    candidates = element.findall(path, NETEX)
    return candidates[0] if len(candidates) == 1 else None


def refers_to(reference, identifier, element):
    return (reference is not None and element is not None and reference.get('ref') == identifier
            and reference.get('version') in (None, 'any', element.get('version')))


def line_string(link):
    line = only_child(link, 'projections/LinkSequenceProjection/gml:LineString')
    if line is None or line.get('srsName') != '4326' or line.get('srsDimension') != '2':
        return None
    positions = only_child(line, 'gml:posList')
    if positions is None or positions.get('srsDimension') != '2':
        return None
    values = (positions.text or '').split(maxsplit=MAX_PATH_POINTS * 2)
    if not 4 <= len(values) <= MAX_PATH_POINTS * 2 or len(values) % 2:
        return None
    # Current Entur data counts ordinates. GML also defines a tuple count.
    if positions.get('count') not in (str(len(values)), str(len(values) // 2)):
        return None
    try:
        coordinates = [float(value) for value in values]
    except ValueError:
        return None
    path = tuple(point for point, _ in groupby(zip(coordinates[::2], coordinates[1::2], strict=True)))
    return path if valid_path(path) else None


def pattern_paths(pattern, calls, links, stops):
    ordered = pattern.findall('linksInSequence/ServiceLinkInJourneyPattern', NETEX)
    if len(ordered) != len(calls) - 1 or [link.get('order') for link in ordered] != [
        str(position) for position in range(1, len(calls))
    ]:
        return {}
    paths = {}
    total = 0
    for index, item in enumerate(ordered):
        previous, current = calls[index:index + 2]
        reference = only_child(item, 'ServiceLinkRef')
        if reference is None:
            continue
        identifier = reference.get('ref')
        link = links.get(identifier)
        if not refers_to(reference, identifier, link):
            continue
        origin, destination = previous['scheduled_stop_point_id'], current['scheduled_stop_point_id']
        if not (refers_to(only_child(link, 'FromPointRef'), origin, stops.get(origin))
                and refers_to(only_child(link, 'ToPointRef'), destination, stops.get(destination))):
            continue
        path = line_string(link)
        if path:
            total += len(path)
            if total > MAX_ROUTE_PATH_POINTS:
                return {}
            paths[current['occurrence_id']] = path
    return paths


def bounds_path(path, origin, destination):
    if not origin or not destination or not valid_path(path):
        return False

    def near(point, platform):
        latitude, longitude = platform['latitude'], platform['longitude']
        return 111_195 * hypot(latitude - point[0], (longitude - point[1]) * cos(radians(latitude))) <= MAX_PLATFORM_OFFSET_M

    return near(path[0], origin) and near(path[-1], destination)


def frozen_paths(conn, reference, code):
    paths = reference.get('route_paths')
    if isinstance(paths, dict):
        return paths
    digest = (reference.get('provenance') or {}).get('sha256')
    if conn is None or not isinstance(digest, str) or not re.fullmatch(r'[a-f0-9]{64}', digest):
        return {}
    # Pre-upgrade references can borrow paths only from the exact archived day,
    # journey and stop sequence. Keep the original reference hash unchanged.
    row = conn.execute(
        """SELECT journeys->%s AS journey FROM public_route_days
           WHERE service_date=%s AND line_code=%s AND provenance->>'sha256'=%s""",
        (reference['journey_id'], reference['service_date'], code, digest),
    ).fetchone()
    current = row['journey'] if row else None
    if (not isinstance(current, dict)
            or any(current.get(key) != reference.get(key) for key in (
                'line_id', 'journey_id', 'pattern_id', 'pattern_version', 'journey_version', 'calls'
            ))):
        return {}
    paths = current.get('route_paths')
    return paths if isinstance(paths, dict) else {}
