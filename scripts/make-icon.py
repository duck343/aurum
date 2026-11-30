import base64
import io
import os
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = os.path.join(ROOT, 'build', 'logo-source.png')
TILE = (28, 29, 33)
ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 256]
PNG_SIZES = [16, 32, 48, 64, 128, 256, 512]
SMALL = 32


def cut_duck(path):
    image = Image.open(path).convert('RGB')
    width, height = image.size
    bg = image.getpixel((8, 8))
    red = image.getchannel('R')
    alpha = red.point(lambda v: max(0, min(255, round((v - bg[0] - 14) * 255 / 120))))
    alpha = alpha.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))
    pixels = image.load()
    mask = alpha.load()
    out = Image.new('RGBA', image.size)
    target = out.load()
    for y in range(height):
        for x in range(width):
            a = mask[x, y]
            if a == 0:
                continue
            f = a / 255
            r, g, b = pixels[x, y]
            target[x, y] = (
                max(0, min(255, round((r - bg[0] * (1 - f)) / f))),
                max(0, min(255, round((g - bg[1] * (1 - f)) / f))),
                max(0, min(255, round((b - bg[2] * (1 - f)) / f))),
                a,
            )
    box = out.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()
    duck = out.crop(box)
    side = max(duck.size)
    square = Image.new('RGBA', (side, side))
    square.paste(duck, ((side - duck.width) // 2, (side - duck.height) // 2))
    return square


def average_gold(duck):
    data = [p for p in duck.get_flattened_data() if p[3] > 250]
    n = len(data)
    return tuple(round(sum(p[i] for p in data) / n) for i in range(3))


def flat(duck, gold):
    shape = Image.new('RGBA', duck.size, gold + (0,))
    shape.putalpha(duck.getchannel('A'))
    return shape


def tile(duck, size, gold):
    scale = 4
    big = size * scale
    canvas = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    radius = round(big * (0.2 if size > SMALL else 0.18))
    ImageDraw.Draw(canvas).rounded_rectangle((0, 0, big - 1, big - 1), radius=radius, fill=TILE + (255,))
    share = 0.74 if size > SMALL else 0.84
    mark = (flat(duck, gold) if size <= SMALL else duck).resize((round(big * share), round(big * share)), Image.LANCZOS)
    offset = ((big - mark.width) // 2, (big - mark.height) // 2)
    canvas.alpha_composite(mark, offset)
    return canvas.resize((size, size), Image.LANCZOS)


def mark(duck, size, gold):
    source = flat(duck, gold) if size <= SMALL else duck
    return source.resize((size, size), Image.LANCZOS)


def png_bytes(image):
    buffer = io.BytesIO()
    image.save(buffer, 'PNG', optimize=True)
    return buffer.getvalue()


def write_ico(path, images):
    header = bytearray(6 + len(images) * 16)
    header[0:6] = (0).to_bytes(2, 'little') + (1).to_bytes(2, 'little') + len(images).to_bytes(2, 'little')
    offset = len(header)
    blobs = []
    for i, (size, data) in enumerate(images):
        at = 6 + i * 16
        header[at] = 0 if size >= 256 else size
        header[at + 1] = 0 if size >= 256 else size
        header[at + 4:at + 6] = (1).to_bytes(2, 'little')
        header[at + 6:at + 8] = (32).to_bytes(2, 'little')
        header[at + 8:at + 12] = len(data).to_bytes(4, 'little')
        header[at + 12:at + 16] = offset.to_bytes(4, 'little')
        offset += len(data)
        blobs.append(data)
    with open(path, 'wb') as handle:
        handle.write(bytes(header) + b''.join(blobs))


def framed(duck, gold, width, height, share):
    side = round(min(width, height) * share)
    canvas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    canvas.alpha_composite(tile(duck, side, gold), ((width - side) // 2, (height - side) // 2))
    return canvas


def write_appx(folder, duck, gold):
    os.makedirs(folder, exist_ok=True)
    for name in os.listdir(folder):
        if name.endswith('.png'):
            os.remove(os.path.join(folder, name))
    for scale in [100, 200, 400]:
        f = scale / 100
        tile(duck, round(50 * f), gold).save(os.path.join(folder, f'StoreLogo.scale-{scale}.png'), optimize=True)
        tile(duck, round(44 * f), gold).save(os.path.join(folder, f'Square44x44Logo.scale-{scale}.png'), optimize=True)
        framed(duck, gold, round(150 * f), round(150 * f), 0.66).save(os.path.join(folder, f'Square150x150Logo.scale-{scale}.png'), optimize=True)
        framed(duck, gold, round(310 * f), round(150 * f), 0.66).save(os.path.join(folder, f'Wide310x150Logo.scale-{scale}.png'), optimize=True)
    for size in [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256]:
        image = tile(duck, size, gold)
        for suffix in ['', '_altform-unplated', '_altform-lightunplated']:
            image.save(os.path.join(folder, f'Square44x44Logo.targetsize-{size}{suffix}.png'), optimize=True)


def main():
    duck = cut_duck(sys.argv[1] if len(sys.argv) > 1 else SOURCE)
    gold = average_gold(duck)
    build = os.path.join(ROOT, 'build')
    icons = os.path.join(build, 'icons')
    assets = os.path.join(ROOT, 'src', 'ui', 'pages', 'assets')
    os.makedirs(icons, exist_ok=True)
    write_ico(os.path.join(build, 'icon.ico'), [(size, png_bytes(tile(duck, size, gold))) for size in ICO_SIZES])
    for size in PNG_SIZES:
        tile(duck, size, gold).save(os.path.join(icons, f'{size}x{size}.png'), optimize=True)
    tile(duck, 256, gold).save(os.path.join(assets, 'icon.png'), optimize=True)
    tile(duck, 64, gold).save(os.path.join(assets, 'logo-small.png'), optimize=True)
    mark(duck, 256, gold).save(os.path.join(assets, 'logo.png'), optimize=True)
    mark(duck, 512, gold).save(os.path.join(assets, 'duck.png'), optimize=True)
    small = base64.b64encode(png_bytes(tile(duck, 32, gold))).decode()
    with open(os.path.join(build, 'logo-small.b64'), 'w') as handle:
        handle.write(small)
    write_appx(os.path.join(build, 'appx'), duck, gold)
    preview = Image.new('RGBA', (16 * 8 + 300, 300), (255, 255, 255, 255))
    x = 10
    for size in [16, 20, 24, 32, 48, 64, 128]:
        preview.alpha_composite(tile(duck, size, gold), (x, 10))
        x += size + 10
    dark = Image.new('RGBA', (preview.width, 150), (32, 32, 32, 255))
    x = 10
    for size in [16, 20, 24, 32, 48, 64]:
        dark.alpha_composite(tile(duck, size, gold), (x, 10))
        x += size + 10
    dark.alpha_composite(mark(duck, 96, gold), (x, 10))
    preview.alpha_composite(dark, (0, 150))
    preview.save(os.path.join(build, 'icon-preview.png'))
    print('gold', '#%02x%02x%02x' % gold)


main()
