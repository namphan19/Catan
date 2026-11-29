"""Turn the raw Tripo images (data/raw/tripo/out/*.png, .jpg or .webp) into 2D game assets.

    python -I tools/art/build.py            # writes packages/client/public/assets/art2d/...

terrain  t-<id>.png  -> art2d/terrain/<id>.webp   pointy-top hex cut-out (alpha), bevelled rim
sea      t-sea.png   -> art2d/terrain/sea.webp    made seamless (offset blend) for the SVG pattern
pieces   p-<id>.png  -> art2d/piece/<id>.webp     trimmed; "white" pieces become neutral grey
                                                  so the board can tint them with a multiply filter
wardens  p-warden-sheet -> art2d/piece/warden-<1..3>[-tint].webp  three ranks on one sheet, see warden_sheet()
cards    c-/d-.png   -> art2d/card/<id>.webp      card ratio 5:7 (resources c-, development d-)
icons    i-<id>.png  -> art2d/icon/<id>.webp      goods icons, 128px with an ink outline
harbor   t-harbor    -> art2d/terrain/harbor.webp shallow water for the 2D harbor tiles
ui       ui-<id>.png -> art2d/ui/<id>.webp        button badges (Tripo website art)
chrome   x-<id>.png  -> art2d/ui/<id>.webp        dialog paper: paper tile, sheet (9-slice), flourish, seal
"""
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'data', 'raw', 'tripo', 'out')
DST = os.path.join(ROOT, 'packages', 'client', 'public', 'assets', 'art2d')
TINTED = {'settlement', 'city', 'warden', 'caravan', 'cog', 'warship', 'cog-top', 'warship-top', 'landing'}  # player-coloured at runtime
# Mirrored so every building is seen from the same side as the settlement (long face left,
# end face right) - PO: pieces looked rotated in two directions.
MIRROR = {'city'}

HEX_H = 512
HEX_W = round(HEX_H * 3 ** 0.5 / 2)  # 443


def save(img, kind, name, **kw):
    os.makedirs(os.path.join(DST, kind), exist_ok=True)
    path = os.path.join(DST, kind, name + '.webp')
    img.save(path, 'WEBP', method=6, **kw)
    print(f'{kind}/{name}.webp {img.size[0]}x{img.size[1]} {os.path.getsize(path) // 1024} KB')


def hex_mask(w, h, inset=0.0, ss=4):
    """Anti-aliased pointy-top hex mask; inset in pixels."""
    W, H, i = w * ss, h * ss, inset * ss
    pts = [(W / 2, i), (W - i, H / 4 + i / 2), (W - i, 3 * H / 4 - i / 2), (W / 2, H - i), (i, 3 * H / 4 - i / 2), (i, H / 4 + i / 2)]
    m = Image.new('L', (W, H), 0)
    ImageDraw.Draw(m).polygon(pts, fill=255)
    return m.resize((w, h), Image.LANCZOS)


def terrain(src, name):
    img = Image.open(src).convert('RGB')
    s = img.size[1]
    cw = round(s * 3 ** 0.5 / 2)
    left = (img.size[0] - cw) // 2
    img = img.crop((left, 0, left + cw, s)).resize((HEX_W, HEX_H), Image.LANCZOS)
    outer = hex_mask(HEX_W, HEX_H)
    # Bevel: light from the upper left. A rim band lit on top-left edges, shaded bottom-right.
    rim = ImageChops.subtract(outer, hex_mask(HEX_W, HEX_H, inset=9))
    grad = Image.linear_gradient('L').resize((HEX_W, HEX_H)).rotate(45, expand=False, fillcolor=128)  # 0 top-left .. 255 bottom-right
    light = Image.new('RGB', img.size, (255, 246, 222))
    dark = Image.new('RGB', img.size, (40, 28, 18))
    lit = ImageChops.multiply(rim, ImageOps.invert(grad)).point(lambda v: int(v * 0.55))
    shade = ImageChops.multiply(rim, grad).point(lambda v: int(v * 0.6))
    img = Image.composite(light, img, lit)
    img = Image.composite(dark, img, shade)
    # Thin ink edge.
    edge = ImageChops.subtract(outer, hex_mask(HEX_W, HEX_H, inset=2)).point(lambda v: int(v * 0.7))
    img = Image.composite(Image.new('RGB', img.size, (59, 47, 47)), img, edge)
    img.putalpha(outer)
    save(img, 'terrain', name, quality=84)


def sea(src, size=1024):
    """Seamless sea for the board's SVG pattern.

    1. Flatten the lighting: the generated image is brighter top-left and darker bottom-right,
       so repeated tiles read as a grid of squares. Subtract a heavy blur (the light gradient)
       and add back its mean colour: the wave detail stays, the gradient goes.
    2. Four-way offset blend with smooth sin^2 windows: every point mixes the image shifted by
       (0|w/2, 0|h/2); each copy's wrap-around seam sits where its weight is 0, so there is no
       seam at the border and no hard cross in the middle (the old min()-mask left one)."""
    import numpy as np

    img = Image.open(src).convert('RGB').resize((size, size), Image.LANCZOS)
    a = np.asarray(img, dtype=np.float32)
    low = np.asarray(img.filter(ImageFilter.GaussianBlur(size // 10)), dtype=np.float32)
    a = a - low + low.reshape(-1, 3).mean(axis=0)

    w = h = size
    wx = np.sin(np.pi * np.arange(w) / w) ** 2
    wy = np.sin(np.pi * np.arange(h) / h) ** 2
    wx, wy = wx[None, :, None], wy[:, None, None]
    sx = np.roll(a, w // 2, axis=1)
    sy = np.roll(a, h // 2, axis=0)
    sxy = np.roll(sx, h // 2, axis=0)
    out = a * wx * wy + sx * (1 - wx) * wy + sy * wx * (1 - wy) + sxy * (1 - wx) * (1 - wy)
    # Blending four copies softens contrast a little: stretch it back around the mean.
    mean = out.reshape(-1, 3).mean(axis=0)
    out = (out - mean) * 1.15 + mean
    save(Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)), 'terrain', 'sea', quality=80)


def piece(src, name):
    img = clear_plain_background(Image.open(src))
    alpha = img.getchannel('A').point(lambda v: 0 if v < 12 else v)
    img.putalpha(alpha)
    img = img.crop(alpha.getbbox())
    if name in MIRROR:
        img = ImageOps.mirror(img)
    if name in TINTED:
        lum = img.convert('L')
        hist = sorted(v for v, a in zip(lum.getdata(), img.getchannel('A').getdata()) if a > 200)
        hi = hist[int(len(hist) * 0.97)] if hist else 255
        lo = hist[int(len(hist) * 0.03)] if hist else 0
        # Stretch the shading: lit faces -> 255 (exact player colour), shaded faces -> ~45%,
        # so the plain block shapes keep readable faces after the multiply tint.
        span = max(hi - lo, 1)
        lum = lum.point(lambda v: max(0, min(255, int(115 + (v - lo) * 140 / span))))
        img = Image.merge('RGBA', (lum, lum, lum, img.getchannel('A')))
    img.thumbnail((300, 300), Image.LANCZOS)
    # Thin ink outline (like the vector art) so plain pieces stand out on busy terrain.
    pad = 8
    canvas = Image.new('RGBA', (img.width + 2 * pad, img.height + 2 * pad), (0, 0, 0, 0))
    canvas.paste(img, (pad, pad), img)
    edge = canvas.getchannel('A').point(lambda v: 255 if v > 90 else 0).filter(ImageFilter.MaxFilter(7))
    edge = edge.filter(ImageFilter.GaussianBlur(0.8))
    ink = Image.new('RGBA', canvas.size, INK + (0,))
    ink.putalpha(edge)
    img = Image.alpha_composite(ink, canvas)
    save(img, 'piece', name, quality=90)


def clear_checker_sheet(img):
    """Cut-out for painted art whose "transparent" checkerboard is baked into the pixels and whose object is
    itself partly grey (steel), so a plain light-grey key would eat it. The checker is dead neutral
    (saturation 1-2) and comes in patches; painted steel is slightly warm. Steps:
    1. light neutral pixels connected to the image border;
    2. enclosed checker patches (coronet gaps): dead neutral pixels in big patches;
    3. checker cells caught between feathers: dead neutral, right next to red paint;
    4. enclosed holes framed by steel are flat highlights on the helm: they go back to the object;
    5. along the red plume's outline, blends of red paint and checker fade out by how red they are."""
    import numpy as np
    rgb = img.convert('RGB')
    im = np.array(rgb).astype(float)
    r, g, b = im[..., 0], im[..., 1], im[..., 2]
    lum = im.mean(2)
    sat = im.max(2) - im.min(2)
    H, W = lum.shape

    def box(a, rad):
        p = np.pad(a, rad + 1, mode='edge')
        s = p.cumsum(0).cumsum(1)
        k = 2 * rad + 1
        return (s[k:, k:] - s[:-k, k:] - s[k:, :-k] + s[:-k, :-k])[:H, :W] / (k * k)

    def grow(mask, size):
        return np.array(Image.fromarray(mask.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(size))) > 0

    cand = ((sat <= 10) & (lum >= 115) & (lum <= 230)).astype(np.uint8) * 255
    m = ImageOps.expand(Image.fromarray(cand, 'L'), 3, fill=255)
    ImageDraw.floodfill(m, (0, 0), 128)
    bg = (np.array(m) == 128)[3:-3, 3:-3]
    grey = (sat <= 5) & (lum >= 128) & (lum <= 214)
    bg |= box(grey.astype(float), 5) >= 0.8
    red = (r > 50) & (g < r * 0.5) & (b < r * 0.55)
    bg |= grow(red, 13) & grey & (box(grey.astype(float), 2) >= 0.5)
    bg = grow(bg, 3) & (sat <= 12)  # the blended rim of the cells too, never coloured paint

    colour = sat > 40
    lab = ImageOps.expand(Image.fromarray(bg.astype(np.uint8) * 255, 'L'), 1, fill=255)
    ImageDraw.floodfill(lab, (0, 0), 0)  # drop the outer background, keep enclosed holes
    enc = np.array(lab)[1:-1, 1:-1] > 0
    work = Image.fromarray(enc.astype(np.uint8) * 255, 'L').copy()  # fromarray is read-only
    pick = [255 if v == 100 else 0 for v in range(256)]  # (a lambda in point() is traced, not called)
    ys, xs = np.nonzero(enc)
    for y, x in zip(ys.tolist(), xs.tolist()):
        if work.getpixel((x, y)) != 255:
            continue
        ImageDraw.floodfill(work, (x, y), 100)
        x0, y0, x1, y1 = work.point(pick).getbbox()
        x0, y0, x1, y1 = max(x0 - 6, 0), max(y0 - 6, 0), min(x1 + 6, W), min(y1 + 6, H)
        comp = np.array(work.crop((x0, y0, x1, y1))) == 100
        ring = np.array(Image.fromarray(comp.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(9))) > 0
        ring &= ~comp
        if not ring.any() or colour[y0:y1, x0:x1][ring].mean() < 0.35:
            bg[y0:y1, x0:x1][comp] = False
        ImageDraw.floodfill(work, (x, y), 0)

    obj = Image.fromarray((~bg).astype(np.uint8) * 255, 'L')
    obj = obj.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))  # mend pinholes
    obj = obj.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))  # drop loose specks
    obj = obj.filter(ImageFilter.MinFilter(3))
    a = np.array(obj).astype(float)
    band = grow(a < 128, 13) & grow(red, 9) & (a >= 128)
    redness = np.clip((r - np.maximum(g, b) - 25) / 35, 0, 1)
    a = np.where(band, a * redness, a)
    out = rgb.copy()
    out.putalpha(Image.fromarray(a.astype(np.uint8), 'L').filter(ImageFilter.GaussianBlur(0.7)))
    return out


def warden_sheet(src):
    """p-warden-sheet: the three warden ranks painted side by side (Tripo website, PO 2026-11-29): steel great
    helms with a red plume on a dark wooden disc. Each rank becomes two sprites on one shared canvas (bases
    aligned, so the board can swap ranks in the same box):
      piece/warden-<n>.webp       the helm in its own colours; plume and base desaturated to grey
      piece/warden-<n>-tint.webp  plume + base only, as neutral shading for the owner-colour multiply tint"""
    import numpy as np
    img = clear_checker_sheet(Image.open(src))
    alpha = np.array(img.getchannel('A'))
    cols = (alpha > 40).sum(0) > 2
    runs, start = [], None
    for x, on in enumerate(list(cols) + [False]):
        if on and start is None:
            start = x
        elif not on and start is not None:
            runs.append((start, x))
            start = None
    runs = sorted(sorted(runs, key=lambda s: s[1] - s[0])[-3:])  # the three pieces, left to right
    if len(runs) != 3:
        raise SystemExit(f'p-warden-sheet: expected 3 pieces, found {len(runs)}')
    parts = []
    for x0, x1 in runs:
        piece_img = img.crop((x0, 0, x1, img.height))
        parts.append(piece_img.crop(piece_img.getchannel('A').point(lambda v: 255 if v > 40 else 0).getbbox()))

    # Shared canvas: bottoms aligned, each piece centred on its wooden base (its widest bottom rows).
    def base_centre(p):
        a = np.array(p.getchannel('A')) > 128
        rows = a[int(p.height * 0.8):]
        xs = np.nonzero(rows.any(0))[0]
        return (xs[0] + xs[-1]) / 2
    centres = [base_centre(p) for p in parts]
    half = max(max(c, p.width - c) for c, p in zip(centres, parts))
    cw, ch = int(2 * half) + 4, max(p.height for p in parts) + 4
    for n, (p, c) in enumerate(zip(parts, centres), start=1):
        canvas = Image.new('RGBA', (cw, ch), (0, 0, 0, 0))
        canvas.paste(p, (int(round(cw / 2 - c)), ch - 2 - p.height), p)
        a = np.array(canvas).astype(float)
        r, g, b, al = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
        lum = (r + g + b) / 3
        mx, mn = a[..., :3].max(2), a[..., :3].min(2)
        # plume: red paint, soft edge by how red it is
        plume = np.clip((r - np.maximum(g, b) - 40) / 50, 0, 1) * ((g < r * 0.5) & (b < r * 0.55))
        # base: dark brown wood. Its colour overlaps the warm shadows on the helm's lower flanks, so it is
        # also limited to a band above the piece's bottom edge in each column (the disc's front rim).
        yy = np.arange(ch)[:, None] * np.ones((1, cw))
        opaque = al > 128
        bottom = np.where(opaque.any(0), ch - 1 - np.argmax(opaque[::-1], axis=0), 0)
        in_band = yy > bottom[None, :] - p.height * 0.16
        brown = (r >= g) & (g >= b - 4) & ((mx - mn) / np.maximum(mx, 1) > 0.2) & (lum < 125) & (r - b < 75)
        bm = Image.fromarray((brown & in_band).astype(np.uint8) * 255)
        bm = bm.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(9)).filter(ImageFilter.MaxFilter(5))
        base = np.array(bm.filter(ImageFilter.GaussianBlur(1.2))).astype(float) / 255 * in_band
        mask = np.clip(np.maximum(plume, base), 0, 1)
        # neutral shading for the multiply tint: lit feathers / wood -> near white, shadows stay dark
        shade = np.where(plume >= base, np.clip(r / 215, 0, 1), np.clip(lum / 100, 0, 1) * 0.92) * 255
        tint = np.dstack([shade, shade, shade, al * mask]).clip(0, 255).astype(np.uint8)
        body = a.copy()
        for i in range(3):
            body[..., i] = a[..., i] * (1 - mask) + shade * mask
        body_img = Image.fromarray(body.clip(0, 255).astype(np.uint8), 'RGBA')
        tint_img = Image.fromarray(tint, 'RGBA')
        size = (round(cw * 300 / ch), 300)
        body_img = body_img.resize(size, Image.LANCZOS)
        tint_img = tint_img.resize(size, Image.LANCZOS)
        # thin ink outline like the other pieces, so the steel stands out on stone and snow hexes
        pad = 8
        out = Image.new('RGBA', (size[0] + 2 * pad, size[1] + 2 * pad), (0, 0, 0, 0))
        out.paste(body_img, (pad, pad), body_img)
        edge = out.getchannel('A').point(lambda v: 255 if v > 90 else 0).filter(ImageFilter.MaxFilter(5))
        ink = Image.new('RGBA', out.size, INK + (0,))
        ink.putalpha(edge.filter(ImageFilter.GaussianBlur(0.8)))
        save(Image.alpha_composite(ink, out), 'piece', f'warden-{n}', quality=90)
        t_out = Image.new('RGBA', out.size, (0, 0, 0, 0))
        t_out.paste(tint_img, (pad, pad), tint_img)
        save(t_out, 'piece', f'warden-{n}-tint', quality=90)


INK = (59, 47, 47)
PARCH = (243, 233, 210)
GOLD = (201, 162, 39)


def card(src, name, plate=True):
    """Painted illustration in a parchment frame with a blank nameplate at the foot (the UI
    prints the localised name on it: .res-card-name sits 7px from the bottom of an 84px card)."""
    W, H, ss = 250, 350, 3
    img = Image.open(src).convert('RGB')
    w, h = img.size
    ch = min(h, round(w * 7 / 5))
    top = (h - ch) // 2
    # Wider than 5:7 (e.g. 3:4 from the Tripo website, which has no 2:3): cut the sides instead of squeezing.
    cw = min(w, round(ch * 5 / 7))
    left = (w - cw) // 2
    art = img.crop((left, top, left + cw, top + ch)).resize((W - 24, H - 24), Image.LANCZOS)
    base = Image.new('RGBA', (W * ss, H * ss), (0, 0, 0, 0))
    d = ImageDraw.Draw(base)
    d.rounded_rectangle((0, 0, W * ss - 1, H * ss - 1), radius=18 * ss, fill=INK)
    d.rounded_rectangle((4 * ss, 4 * ss, (W - 4) * ss, (H - 4) * ss), radius=15 * ss, fill=PARCH)
    base = base.resize((W, H), Image.LANCZOS)
    m = Image.new('L', (art.size[0] * ss, art.size[1] * ss), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, m.size[0] - 1, m.size[1] - 1), radius=9 * ss, fill=255)
    base.paste(art, (12, 12), m.resize(art.size, Image.LANCZOS))
    if plate:
        over = Image.new('RGBA', (W * ss, H * ss), (0, 0, 0, 0))
        o = ImageDraw.Draw(over)
        pw, ph, pb = 0.8 * W, 44, 27
        box = ((W - pw) / 2 * ss, (H - pb - ph) * ss, (W + pw) / 2 * ss, (H - pb) * ss)
        o.rounded_rectangle(box, radius=10 * ss, fill=PARCH + (240,), outline=GOLD, width=3 * ss)
        base.alpha_composite(over.resize((W, H), Image.LANCZOS))
    save(base, 'card', name, quality=86)


def clear_plain_background(img, min_lum=170, max_sat=24):
    """Images saved from the Tripo website may come without transparency: a white / flat background, or a
    "transparent" checkerboard (white and light grey squares) baked into the pixels. Every light, nearly
    colourless pixel connected to the image border becomes transparent; light parts inside the object stay
    (they are not connected to the border). Images with real alpha stay as they are."""
    img = img.convert('RGBA')
    if img.getchannel('A').getextrema()[0] < 250:
        return img
    r, g, b, _ = img.split()
    mx = ImageChops.lighter(ImageChops.lighter(r, g), b)
    mn = ImageChops.darker(ImageChops.darker(r, g), b)
    sat_ok = ImageChops.subtract(mx, mn).point(lambda v: 255 if v <= max_sat else 0)
    lum_ok = img.convert('L').point(lambda v: 255 if v >= min_lum else 0)
    mask = ImageChops.multiply(sat_ok, lum_ok)  # 255 = background-like
    w, h = mask.size
    border = [(x, 0) for x in range(w)] + [(x, h - 1) for x in range(w)] + [(0, y) for y in range(h)] + [(w - 1, y) for y in range(h)]
    for xy in border:
        if mask.getpixel(xy) == 255:
            ImageDraw.floodfill(mask, xy, 128)
    # 128 = background reached from the border; grow it by a pixel to drop the light anti-aliased fringe.
    bg = mask.point(lambda v: 255 if v == 128 else 0).filter(ImageFilter.MaxFilter(3))
    img.putalpha(ImageChops.subtract(img.getchannel('A'), bg))
    return img


def icon(src, name):
    """Goods icon: trimmed, thin ink outline, 128px (UI shows it at 14-28px, the harbor tile larger)."""
    img = clear_plain_background(Image.open(src))
    alpha = img.getchannel('A').point(lambda v: 0 if v < 12 else v)
    img.putalpha(alpha)
    img = img.crop(alpha.getbbox())
    img.thumbnail((116, 116), Image.LANCZOS)
    pad = 6
    canvas = Image.new('RGBA', (128, 128), (0, 0, 0, 0))
    canvas.paste(img, ((128 - img.width) // 2, (128 - img.height) // 2), img)
    edge = canvas.getchannel('A').point(lambda v: 255 if v > 90 else 0).filter(ImageFilter.MaxFilter(5))
    ink = Image.new('RGBA', canvas.size, INK + (0,))
    ink.putalpha(edge.filter(ImageFilter.GaussianBlur(0.6)))
    save(Image.alpha_composite(ink, canvas), 'icon', name, quality=92)


def clear_grey_checker(img, max_sat=14, min_lum=70):
    """For art whose baked-in checkerboard also shows through holes the border cannot reach (a ring of arrows,
    gaps between cards): every nearly colourless pixel becomes transparent, wherever it is. Only for icons made of
    saturated colours and cream, never of grey (steel, stone)."""
    img = img.convert('RGBA')
    r, g, b, a = img.split()
    mx = ImageChops.lighter(ImageChops.lighter(r, g), b)
    mn = ImageChops.darker(ImageChops.darker(r, g), b)
    grey = ImageChops.subtract(mx, mn).point(lambda v: 255 if v <= max_sat else 0)
    lum = img.convert('L').point(lambda v: 255 if v >= min_lum else 0)
    bg = ImageChops.multiply(grey, lum).filter(ImageFilter.MaxFilter(3))
    img.putalpha(ImageChops.subtract(a, bg))
    return img


GREY_CHECKER = ('trade', 'buy-card', 'build', 'upgrade')


def ui(src, name):
    """Button badge / HUD art (ui-<name>.png -> art2d/ui/<name>.webp): background cleared, trimmed, no extra outline.
    Round badges (end-turn, roll) are 192px (shown at 58px, 3x for sharp screens); the rest 128px."""
    img = clear_plain_background(Image.open(src))
    if name in GREY_CHECKER:
        img = clear_grey_checker(img)
    alpha = img.getchannel('A').point(lambda v: 0 if v < 12 else v)
    img.putalpha(alpha)
    img = img.crop(alpha.getbbox())
    box = 192 if name in ('end-turn', 'roll') else 128
    img.thumbnail((box - 4, box - 4), Image.LANCZOS)
    canvas = Image.new('RGBA', (box, box), (0, 0, 0, 0))
    canvas.paste(img, ((box - img.width) // 2, (box - img.height) // 2), img)
    save(canvas, 'ui', name, quality=92)


def tileable(img, blur=6):
    """Offset blend: the wrap-around seam goes to the middle, where the original takes over."""
    w, h = img.size
    shifted = ImageChops.offset(img, w // 2, h // 2)
    mask = Image.new('L', (w, h))
    px = mask.load()
    for y in range(h):
        for x in range(w):
            a = 1 - abs(2 * x / (w - 1) - 1)
            b = 1 - abs(2 * y / (h - 1) - 1)
            m = min(a, b)
            px[x, y] = int(255 * m * m * (3 - 2 * m))
    return Image.composite(img, shifted, mask.filter(ImageFilter.GaussianBlur(blur)))


def deckle_mask(w, h, depth=5, seed=7):
    """Rectangle whose four edges wander by up to `depth` px (torn handmade paper), anti-aliased."""
    import random
    rnd = random.Random(seed)
    ss = 3

    def wander(n):
        # sum of a few random sine waves + fine jitter, 0..depth
        import math
        waves = [(rnd.uniform(0.5, 1.0), rnd.uniform(3, 60), rnd.uniform(0, 6.3)) for _ in range(7)]
        out = []
        for i in range(n):
            v = sum(a * (0.5 + 0.5 * math.sin(i / n * f * 6.283 + p)) for a, f, p in waves) / sum(a for a, _, _ in waves)
            out.append(depth * ss * min(1.0, max(0.0, v + rnd.uniform(-0.04, 0.04))))
        return out

    W, H = w * ss, h * ss
    top, bottom, left, right = wander(W), wander(W), wander(H), wander(H)
    m = Image.new('L', (W, H), 0)
    pts = [(x, top[x]) for x in range(0, W, 2)] + [(W - 1 - right[y], y) for y in range(0, H, 2)]
    pts += [(x, H - 1 - bottom[x]) for x in range(W - 1, -1, -2)] + [(left[y], y) for y in range(H - 1, -1, -2)]
    ImageDraw.Draw(m).polygon(pts, fill=255)
    return m.resize((w, h), Image.LANCZOS)


def chrome(src, name):
    """Dialog paper (x-<name>.png -> art2d/ui/<name>.webp), PO 2026-11-28:
    paper    seamless parchment tile (dialog bodies, big sheets)
    sheet    one parchment sheet with toasted rim and torn edges, for CSS border-image (9-slice)
    flourish gold divider on black -> alpha from brightness, trimmed
    seal     red wax seal on a dark vignette -> round cut-out"""
    img = Image.open(src).convert('RGB')
    if name == 'paper':
        img = tileable(img.resize((512, 512), Image.LANCZOS))
        save(img, 'ui', 'paper', quality=82)
    elif name == 'sheet':
        # The sheet lies on a tan card (x 37..986, y 33..990 in the 1024px render): keep only the sheet.
        img = img.crop((40, 36, 984, 988)).resize((512, 512), Image.LANCZOS).convert('RGBA')
        img.putalpha(deckle_mask(512, 512, depth=5))
        save(img, 'ui', 'sheet', quality=88)
    elif name == 'flourish':
        lum = img.convert('L')
        # Gold strokes are bright; the soft glow around them is dim -> cut it.
        alpha = lum.point(lambda v: 0 if v < 105 else min(255, (v - 105) * 5))
        rgba = img.convert('RGBA')
        rgba.putalpha(alpha)
        rgba = rgba.crop(alpha.point(lambda v: 255 if v > 40 else 0).getbbox())
        rgba.thumbnail((600, 600), Image.LANCZOS)
        save(rgba, 'ui', 'flourish', quality=90)
    elif name == 'seal':
        s = img.size[0]
        cx, cy, r = s // 2, s // 2 - 6, int(s * 0.44)
        ss = 4
        m = Image.new('L', (s * ss, s * ss), 0)
        ImageDraw.Draw(m).ellipse(((cx - r) * ss, (cy - r) * ss, (cx + r) * ss, (cy + r) * ss), fill=255)
        rgba = img.convert('RGBA')
        rgba.putalpha(m.resize((s, s), Image.LANCZOS))
        rgba = rgba.crop((cx - r, cy - r, cx + r, cy + r)).resize((128, 128), Image.LANCZOS)
        save(rgba, 'ui', 'seal', quality=90)


def main(only):
    for f in sorted(os.listdir(SRC)):
        stem, ext = os.path.splitext(f)
        # .png from the CLI; images saved from the Tripo website may be .jpg or .webp as well.
        if ext.lower() not in ('.png', '.jpg', '.jpeg', '.webp') or (only and stem not in only):
            continue
        kind, _, name = stem.partition('-')
        src = os.path.join(SRC, f)
        if stem == 't-sea':
            sea(src)
        elif stem == 'p-warden-sheet':
            warden_sheet(src)
        elif kind == 't':
            terrain(src, name)
        elif kind == 'p':
            piece(src, name)
        elif kind == 'i':
            icon(src, name)
        elif kind == 'ui':
            ui(src, name)
        elif kind == 'x':
            chrome(src, name)
        elif kind in ('c', 'd'):
            card(src, name, plate=(kind == "c"))


if __name__ == '__main__':
    main(set(sys.argv[1:]))
