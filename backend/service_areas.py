"""Polygon service areas: validation + point-in-polygon (pure, no dependencies).

Canonical storage shape (collection ``service_areas``)::

    {"name": str, "polygon": [[lng, lat], ...], "active": bool,
     "created_by": str, "created_at": str, "updated_by": str, "updated_at": str}

The polygon is a single closed ring in GeoJSON coordinate order
``[longitude, latitude]``; the first point is repeated as the last point.
Input may be that ring directly or a GeoJSON ``Polygon`` geometry
(``{"type": "Polygon", "coordinates": [ring]}``) / ``Feature`` wrapping one.
Holes (extra rings) are rejected rather than silently ignored.

Known limitation: polygons crossing the antimeridian (+/-180 longitude) are
not handled; ray casting treats coordinates as a flat plane. That is fine for
Norwegian service areas.
"""
from __future__ import annotations

import math

MAX_POLYGON_POINTS = 500
# ~1e-12 deg^2 rejects degenerate (collinear / zero-area) rings while still
# accepting any real-world area (1e-6 deg is roughly 0.1 m).
_MIN_AREA_DEG2 = 1e-12
_BOUNDARY_EPS = 1e-9


def _ring_from_input(raw):
    """Extract the outer ring from a list or GeoJSON Polygon/Feature."""
    if isinstance(raw, dict):
        geo_type = raw.get("type")
        if geo_type == "Feature":
            return _ring_from_input(raw.get("geometry"))
        if geo_type == "Polygon":
            rings = raw.get("coordinates")
            if not isinstance(rings, list) or not rings:
                raise ValueError("GeoJSON Polygon mangler coordinates")
            if len(rings) > 1:
                raise ValueError("Polygon med hull (flere ringer) støttes ikke")
            return rings[0]
        raise ValueError("polygon må være en liste av [lng, lat]-punkter eller GeoJSON Polygon")
    return raw


def signed_area_deg2(ring) -> float:
    """Shoelace signed area in square degrees (sign = winding direction)."""
    total = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        total += x1 * y2 - x2 * y1
    return total / 2.0


def normalize_polygon(raw) -> list:
    """Validate ``raw`` and return a closed ring ``[[lng, lat], ...]``.

    Raises ValueError with a user-facing (Norwegian) message on any problem:
    fewer than 3 unique points, coordinates out of range / non-finite,
    too many points, or zero area. Consecutive duplicate points are dropped
    and the ring is closed if it is not already.
    """
    ring = _ring_from_input(raw)
    if not isinstance(ring, (list, tuple)):
        raise ValueError("polygon må være en liste av [lng, lat]-punkter")
    if len(ring) > MAX_POLYGON_POINTS + 1:  # +1 allows the closing point
        raise ValueError(f"polygon kan ha maks {MAX_POLYGON_POINTS} punkter")

    points = []
    for point in ring:
        if not isinstance(point, (list, tuple)) or len(point) != 2:
            raise ValueError("Hvert polygonpunkt må være [lng, lat]")
        lng, lat = point
        if isinstance(lng, bool) or isinstance(lat, bool) \
                or not isinstance(lng, (int, float)) or not isinstance(lat, (int, float)):
            raise ValueError("Polygonkoordinater må være tall [lng, lat]")
        lng, lat = float(lng), float(lat)
        if not (math.isfinite(lng) and math.isfinite(lat)):
            raise ValueError("Polygonkoordinater må være endelige tall")
        if not -180.0 <= lng <= 180.0:
            raise ValueError("Lengdegrad (lng) må være mellom -180 og 180")
        if not -90.0 <= lat <= 90.0:
            raise ValueError("Breddegrad (lat) må være mellom -90 og 90")
        if points and points[-1] == [lng, lat]:
            continue  # consecutive duplicate (incl. an early closing point)
        points.append([lng, lat])

    # Drop an explicit closing point for the uniqueness/area checks.
    if len(points) > 1 and points[0] == points[-1]:
        points.pop()
    if len(points) > MAX_POLYGON_POINTS:
        raise ValueError(f"polygon kan ha maks {MAX_POLYGON_POINTS} punkter")
    if len({(lng, lat) for lng, lat in points}) < 3:
        raise ValueError("polygon må ha minst 3 unike punkter")

    closed = points + [list(points[0])]
    if abs(signed_area_deg2(closed)) <= _MIN_AREA_DEG2:
        raise ValueError("polygon må ha areal større enn 0 (punktene kan ikke ligge på en linje)")
    return closed


def _on_segment(px, py, x1, y1, x2, y2) -> bool:
    cross = (px - x1) * (y2 - y1) - (py - y1) * (x2 - x1)
    if abs(cross) > _BOUNDARY_EPS:
        return False
    return (min(x1, x2) - _BOUNDARY_EPS <= px <= max(x1, x2) + _BOUNDARY_EPS
            and min(y1, y2) - _BOUNDARY_EPS <= py <= max(y1, y2) + _BOUNDARY_EPS)


def point_in_polygon(lng: float, lat: float, polygon) -> bool:
    """Ray casting; points on an edge or vertex count as inside.

    ``polygon`` is a ring of ``[lng, lat]`` points, closed or not.
    Malformed stored polygons return False instead of raising, so one bad
    document can never break booking for everyone.
    """
    try:
        ring = [[float(p[0]), float(p[1])] for p in polygon]
    except (TypeError, ValueError, IndexError):
        return False
    if len(ring) < 3:
        return False
    if ring[0] != ring[-1]:
        ring = ring + [list(ring[0])]

    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        if _on_segment(lng, lat, x1, y1, x2, y2):
            return True
        # Standard ray casting: count crossings of the horizontal ray to +inf.
        if (y1 > lat) != (y2 > lat):
            x_cross = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
            if lng < x_cross:
                inside = not inside
    return inside
