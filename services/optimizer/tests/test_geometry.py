"""Step 6: the 2D geometry helpers (metres, +Y down, rotation clockwise from +X, position = centre)."""

import math

from app.solver.geometry import Rect, circle_overlaps_rect, point_to_rect_distance, rects_overlap, table_overlaps


def test_point_distance_axis_aligned():
    rect = Rect(10, 10, 4, 2)  # spans x 8..12, y 9..11
    assert point_to_rect_distance(10, 10, rect) == 0  # inside
    assert point_to_rect_distance(12, 11, rect) == 0  # on the corner
    assert point_to_rect_distance(15, 10, rect) == 3
    assert point_to_rect_distance(10, 14, rect) == 3
    assert math.isclose(point_to_rect_distance(15, 14, rect), math.hypot(3, 3))


def test_rotation_is_clockwise_from_plus_x_with_y_down():
    # A thin 4 x 1 bar turned 45 degrees clockwise points down-right (towards +X and +Y).
    bar = Rect(0, 0, 4, 1, 45)
    assert point_to_rect_distance(1.4, 1.4, bar) == 0  # on the long axis
    assert point_to_rect_distance(-1.4, -1.4, bar) == 0
    assert point_to_rect_distance(1.4, -1.4, bar) > 1.4  # the other diagonal is off the bar


def test_quarter_turn_swaps_width_and_height():
    bar = Rect(0, 0, 4, 2, 90)  # now 2 wide and 4 tall
    assert math.isclose(point_to_rect_distance(0, 3, bar), 1)
    assert math.isclose(point_to_rect_distance(3, 0, bar), 2)


def test_rect_overlap_separate_touching_overlapping_and_rotated():
    a = Rect(0, 0, 4, 4)
    assert not rects_overlap(a, Rect(10, 0, 4, 4))
    assert not rects_overlap(a, Rect(4, 0, 4, 4))  # sharing an edge is not an overlap
    assert rects_overlap(a, Rect(3, 0, 4, 4))
    assert rects_overlap(a, Rect(0, 0, 1, 1))  # contained
    diamond = Rect(3.2, 0, 2, 2, 45)  # corner reaches x = 3.2 - 1.414 = 1.79: inside a's edge at x = 2
    assert rects_overlap(a, diamond)
    assert not rects_overlap(a, Rect(4.0, 0, 2, 2, 45))  # corner reaches x = 2.59 > 2


def test_rect_overlap_depends_on_the_rotation_direction():
    square = Rect(0, 0, 2, 2)  # x, y in -1..1
    # A thin bar centred at (2, 2) turned 45 degrees clockwise runs down-right through (0.59, 0.59)..(3.41, 3.41):
    # it reaches the square. Turned the other way it would run from (0.59, 3.41) to (3.41, 0.59) and miss it.
    assert rects_overlap(square, Rect(2, 2, 4, 0.5, 45))
    assert not rects_overlap(square, Rect(2, 2, 4, 0.5, -45))
    assert math.isclose(point_to_rect_distance(0.59, 0.59, Rect(2, 2, 4, 0.5, 45)), 0, abs_tol=1e-2)


def test_circle_overlap():
    rect = Rect(10, 0, 2, 2)  # x 9..11
    assert not circle_overlaps_rect(6, 0, 3, rect)  # reaches x = 9: touching only
    assert circle_overlaps_rect(6.5, 0, 3, rect)


def _table(shape="round", x=0.0, y=0.0, w=2.4, h=2.4, rot=0):
    return {"shape": shape, "position": {"x": x, "y": y}, "dimensions": {"width": w, "height": h}, "rotationDegrees": rot}


def _obj(x, y, w, h, rot=0):
    return {"position": {"x": x, "y": y}, "dimensions": {"width": w, "height": h}, "rotationDegrees": rot}


def test_table_footprints_round_and_rectangular():
    wall = _obj(5, 0, 2, 10)  # x 4..6
    assert not table_overlaps(_table(x=2.7), wall)  # circle radius 1.2 reaches x = 3.9
    assert table_overlaps(_table(x=3.0), wall)  # reaches x = 4.2
    long_table = _table("long", x=0, y=0, w=6, h=1)
    assert table_overlaps(long_table, _obj(2.5, 0, 1, 1))  # long side reaches x = 3
    assert not table_overlaps(_table("long", 0, 0, 6, 1, rot=90), _obj(2.5, 0, 1, 1))  # turned: now 1 wide, 6 tall
