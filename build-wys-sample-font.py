"""Build a personal-use tracing font from the WYS unlined glyph chart.

Input: the 911×668 glyph chart from
https://www.mianfeiziti.com/thread-1150547.htm (Easy小课堂, 2025).
Requires Python packages contourpy, fonttools, numpy, pillow and scipy.
"""

import argparse
from io import BytesIO
from pathlib import Path
from string import ascii_letters

import numpy as np
from contourpy import contour_generator
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import newTable
from fontTools.ttLib.tables._k_e_r_n import KernTable_format_0
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter


FONT_NAME = 'WYS Sample Tracing'
POSTSCRIPT_NAME = 'WYSSampleTracing-Regular'
UNITS_PER_PIXEL = 20.5
ROWS = (
    (1, 'ABCDEFGHIJ'), (92, 'KLMNOPQRST'), (183, 'UVWXYZ'),
    (289, 'abcdefghi'), (380, 'klmnopqrst'), (471, 'uvwxyz'), (577, '0123456789'),
)

# Supplement the chart with basic punctuation in the same slanted style.
# Each tuple is one pen stroke in pixel units, measured up from the baseline.
MARKS = {
    '!': [[(7, 25), (3, 8)], [(2, 1)]],
    '"': [[(4, 25), (2, 19)], [(10, 25), (8, 19)]],
    '#': [[(8, 25), (3, 0)], [(17, 25), (12, 0)], [(1, 9), (19, 9)], [(3, 17), (21, 17)]],
    '$': [[(17, 20), (13, 23), (7, 22), (4, 18), (5, 14), (15, 10), (16, 5), (12, 1), (5, 1), (1, 4)], [(12, 27), (7, -3)]],
    '%': [[(4, 1), (21, 24)], [(9, 24), (5, 23), (3, 19), (5, 16), (9, 17), (11, 21), (9, 24)],
          [(18, 9), (14, 8), (12, 4), (14, 1), (18, 2), (20, 6), (18, 9)]],
    '&': [[(19, 1), (8, 14), (7, 19), (10, 23), (14, 24), (17, 21), (15, 17),
           (7, 13), (2, 8), (2, 4), (5, 1), (10, 1), (16, 5), (20, 12)]],
    "'": [[(5, 25), (3, 19)]],
    '(': [[(11, 26), (7, 22), (4, 17), (2, 11), (2, 5), (4, -1), (6, -4)]],
    ')': [[(5, 26), (8, 21), (9, 15), (8, 9), (6, 3), (1, -4)]],
    '*': [[(5, 14), (15, 23)], [(3, 23), (13, 14)], [(10, 25), (8, 12)]],
    '+': [[(10, 17), (8, 1)], [(1, 9), (17, 9)]],
    ',': [[(5, 2), (4, -2), (1, -5)]],
    '-': [[(2, 9), (10, 9)]],
    '.': [[(3, 1)]],
    '/': [[(2, -2), (18, 27)]],
    ':': [[(4, 13)], [(2, 1)]],
    ';': [[(5, 13)], [(4, 2), (3, -2), (0, -5)]],
    '<': [[(16, 19), (2, 10), (14, 1)]],
    '=': [[(2, 13), (16, 13)], [(1, 5), (15, 5)]],
    '>': [[(4, 19), (17, 10), (2, 1)]],
    '?': [[(2, 19), (5, 23), (9, 25), (14, 24), (17, 21), (16, 17), (12, 14), (8, 10), (7, 7)], [(6, 1)]],
    '@': [[(19, 9), (19, 16), (15, 17), (11, 15), (8, 11), (8, 7), (11, 5), (15, 7),
           (18, 13), (17, 7), (19, 5), (23, 8), (25, 14), (24, 20), (19, 24), (12, 24),
           (6, 21), (2, 15), (1, 8), (3, 2), (7, -1), (14, -2), (20, 0)]],
    '[': [[(12, 27), (6, 27), (1, -4), (7, -4)]],
    '\\': [[(4, 27), (14, -2)]],
    ']': [[(7, 27), (13, 27), (8, -4), (2, -4)]],
    '^': [[(3, 15), (11, 25), (17, 15)]],
    '_': [[(1, -4), (17, -4)]],
    '`': [[(4, 25), (8, 20)]],
    '{': [[(13, 27), (9, 25), (7, 21), (6, 15), (3, 11), (6, 7), (6, 0), (8, -3), (11, -5)]],
    '|': [[(7, 26), (4, -5)]],
    '}': [[(5, 27), (9, 25), (10, 20), (9, 15), (12, 11), (8, 7), (7, 0), (4, -4), (1, -5)]],
    '~': [[(1, 7), (4, 10), (7, 11), (11, 8), (14, 7), (17, 8), (19, 11)]],
    '–': [[(1, 9), (16, 9)]], '—': [[(1, 9), (25, 9)]],
    '‘': [[(6, 25), (3, 22), (3, 19)]], '’': [[(6, 25), (6, 22), (3, 19)]],
    '“': [[(6, 25), (3, 22), (3, 19)], [(12, 25), (9, 22), (9, 19)]],
    '”': [[(6, 25), (6, 22), (3, 19)], [(12, 25), (12, 22), (9, 19)]],
    '…': [[(2, 1)], [(8, 1)], [(14, 1)]],
}


def outline(ink, threshold, baseline, scale):
    """Trace filled contours, keeping the holes in letters such as a, B and O."""
    contours, rings = contour_generator(z=ink, fill_type='OuterOffset').filled(
        threshold, float(ink.max()) + 1
    )
    if not contours:
        raise ValueError('Empty glyph')
    left = min(points[:, 0].min() for points in contours)
    right = max(points[:, 0].max() for points in contours)
    padding = 32
    pen = TTGlyphPen(None)
    for points, offsets in zip(contours, rings):
        for start, end in zip(offsets[:-1], offsets[1:]):
            path = points[start:end - 1]
            if len(path) < 3:
                continue
            mapped = [(round((x - left) * scale + padding), round((baseline - y) * scale))
                      for x, y in path]
            mids = [(round((x + mapped[i - 1][0]) / 2), round((y + mapped[i - 1][1]) / 2))
                    for i, (x, y) in enumerate(mapped)]
            pen.moveTo(mids[0])
            for i, point in enumerate(mapped):
                next_mid = mids[(i + 1) % len(mapped)]
                if point != next_mid and mids[i] != next_mid:
                    pen.qCurveTo(point, next_mid)
                elif mids[i] != next_mid:
                    pen.lineTo(next_mid)
            pen.closePath()
    return pen.glyph(), (round((right - left) * scale) + padding * 2, padding)


def vector_marks(strokes):
    resolution = 4
    baseline = 32 * resolution
    bitmap = Image.new('L', (42 * resolution, 54 * resolution))
    pen = ImageDraw.Draw(bitmap)
    for stroke in strokes:
        points = [((x + 6) * resolution, baseline - y * resolution) for x, y in stroke]
        width = 8 if len(points) > 1 else 10
        if len(points) > 1:
            pen.line(points, fill=255, width=width, joint='curve')
        for x, y in (points[0], points[-1]):
            radius = (width - 1) / 2
            pen.ellipse((x - radius, y - radius, x + radius, y + radius), fill=255)
    return outline(gaussian_filter(np.asarray(bitmap, dtype=float), 0.7),
                   127, baseline, UNITS_PER_PIXEL / resolution)


def lowercase_j():
    # Trace the textbook photo. Its second line and baseline are 74 px apart.
    scale = 328 / 74
    baseline = 160
    left, right, padding = 138, 249, 32
    glyph_pen = TTGlyphPen(None)
    pen = TransformPen(Cu2QuPen(glyph_pen, max_err=1, reverse_direction=True),
                       (scale, 0, 0, -scale, padding - left * scale, baseline * scale))

    pen.moveTo((203, 108))
    pen.curveTo((211, 103), (220, 94), (228, 86))
    pen.curveTo((232, 85), (237, 85), (240, 88))
    pen.curveTo((232, 118), (219, 167), (208, 200))
    pen.curveTo((200, 226), (187, 239), (165, 238))
    pen.curveTo((151, 237), (139, 228), (139, 215))
    pen.curveTo((138, 211), (140, 206), (144, 205))
    pen.curveTo((149, 204), (148, 211), (152, 217))
    pen.curveTo((157, 225), (164, 227), (172, 225))
    pen.curveTo((184, 223), (190, 213), (196, 199))
    pen.curveTo((205, 173), (213, 132), (222, 106))
    pen.curveTo((215, 110), (210, 112), (203, 110))
    pen.closePath()

    pen.moveTo((232, 53))
    pen.curveTo((232, 48), (237, 43), (242, 43))
    pen.curveTo((246, 43), (249, 46), (249, 50))
    pen.curveTo((249, 55), (244, 60), (238, 60))
    pen.curveTo((234, 60), (232, 57), (232, 53))
    pen.closePath()

    return glyph_pen.glyph(), (round((right - left) * scale) + padding * 2, padding)


def add_kerning(font, cmap, metrics):
    # Measure ink edges rather than the full bounding box of long hooks such as f and g.
    source = BytesIO()
    font.save(source)
    source.seek(0)
    raster_font = ImageFont.truetype(source, size=1000)
    profiles = {}
    for character in ascii_letters:
        bitmap = Image.new('L', (900, 1070))
        ImageDraw.Draw(bitmap).text((0, 710), character, font=raster_font, fill=255, anchor='ls')
        ink = np.asarray(bitmap) > 75
        profiles[character] = (
            ink.any(axis=1), ink.argmax(axis=1),
            bitmap.width - 1 - ink[:, ::-1].argmax(axis=1),
        )

    pairs = {}
    for first, (first_rows, _, right_edge) in profiles.items():
        first_name = cmap[ord(first)]
        advance = metrics[first_name][0]
        for second, (second_rows, left_edge, _) in profiles.items():
            # Keep clear of strokes just above and below one another as well.
            clearances = []
            for shift in range(-16, 17, 8):
                shared_rows = first_rows & np.roll(second_rows, shift)
                if shared_rows.any():
                    gaps = advance + np.roll(left_edge, shift) - right_edge
                    clearances.append(gaps[shared_rows].min())
            if clearances and min(clearances) > 115:
                adjustment = min(220, int(min(clearances)) - 73)
                pairs[first_name, cmap[ord(second)]] = -adjustment

    subtable = KernTable_format_0()
    subtable.coverage = 1
    subtable.kernTable = pairs
    kern = newTable('kern')
    kern.version = 0
    kern.kernTables = [subtable]
    font.font['kern'] = kern


def build(chart, destination):
    pixels = np.asarray(Image.open(chart).convert('L'), dtype=float)
    if pixels.shape != (668, 911):
        raise ValueError('Expected the 911×668 unlined glyph chart')
    glyphs = {'.notdef': TTGlyphPen(None).glyph(), 'space': TTGlyphPen(None).glyph()}
    metrics = {'.notdef': (500, 0), 'space': (220, 0)}
    cmap = {32: 'space', 160: 'space'}

    def add(character, traced):
        name = f'uni{ord(character):04X}'
        glyphs[name], metrics[name] = traced
        cmap[ord(character)] = name

    for top, characters in ROWS:
        for column, character in enumerate(characters):
            left = 1 + 91 * column
            crop = pixels[top + 20:top + 82, left + 12:left + 82]
            # The chart has pale labels and a watermark. Threshold below grey to
            # retain only the dark writing strokes, including their antialiasing.
            ink = np.maximum(184 - crop, 0)
            baseline = 35.5 if character.isdigit() else 39.5
            add(character, outline(gaussian_filter(ink, 0.61), 39, baseline, UNITS_PER_PIXEL))

    # The glyph chart repeats g. Use the textbook's lowercase j instead.
    add('j', lowercase_j())
    for character, strokes in MARKS.items():
        add(character, vector_marks(strokes))

    font = FontBuilder(1000, isTTF=True)
    font.setupGlyphOrder(list(glyphs))
    font.setupCharacterMap(cmap)
    font.setupGlyf(glyphs)
    font.setupHorizontalMetrics(metrics)
    font.setupHorizontalHeader(ascent=710, descent=-355)
    font.setupNameTable({
        'familyName': FONT_NAME, 'styleName': 'Regular', 'psName': POSTSCRIPT_NAME,
        'fullName': FONT_NAME + ' Regular', 'uniqueFontIdentifier': 'WYSSampleTracing-Regular-1.0',
        'version': 'Version 1.2',
        'description': 'Personal tracing font drawn from a WYS handwriting sample. Textbook j and supplemental punctuation.',
        'copyright': 'Reference letterforms: Easy小课堂, 2025.',
    })
    font.setupOS2(version=4, sTypoAscender=710, sTypoDescender=-355,
                  usWinAscent=710, usWinDescent=355, sxHeight=328, sCapHeight=656)
    font.setupPost()
    add_kerning(font, cmap, metrics)
    font.save(destination)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('chart', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    build(args.chart, args.destination)
