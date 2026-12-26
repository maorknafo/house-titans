"""Draws the three posters and the book colours."""
import math, random
from PIL import Image, ImageDraw, ImageFilter
W, H = 640, 930
BONE, INK, SIGNAL, PETROL, SAND = '#e9e2d2', '#17262b', '#d9602c', '#2f5358', '#cfa877'

def house(d, x, y, w, h, r, c):
    d.polygon([(x, y), (x, y - h), (x + w / 2, y - h - r), (x + w, y - h), (x + w, y)], fill=c)

def make(out):
    a = Image.new('RGB', (W * 3, H), BONE)
    one = Image.new('RGB', (W, H), BONE); d = ImageDraw.Draw(one)
    d.ellipse((150, 130, 490, 470), fill=SIGNAL); house(d, 90, 860, 200, 260, 110, INK); house(d, 250, 860, 230, 380, 130, PETROL); house(d, 440, 860, 130, 200, 80, SAND)
    a.paste(one, (0, 0))
    two = Image.new('RGB', (W, H), PETROL); d = ImageDraw.Draw(two)
    for i in range(7): house(d, 60 + i * 37, 850 - i * 12, 520 - i * 74, 430 - i * 50, 230 - i * 28, [INK, SAND, PETROL, SIGNAL, INK, BONE, SIGNAL][i])
    a.paste(two, (W, 0))
    three = Image.new('RGB', (W, H), BONE); d = ImageDraw.Draw(three); rnd = random.Random(4)
    for i, c in enumerate([SAND, '#b98a5c', PETROL, '#203d43', INK]):
        y = 420 + i * 95; pts = [(x, y + 60 * math.sin(x / 120 + i * 1.7) + 22 * math.sin(x / 41 + i)) for x in range(0, W + 9, 8)]
        d.polygon(pts + [(W, H), (0, H)], fill=c)
    d.ellipse((370, 150, 510, 290), fill=SIGNAL)
    a.paste(three, (W * 2, 0))
    n = Image.effect_noise(a.size, 14).convert('RGB'); a = Image.blend(a, n, .035)
    a.resize((1024, 512), Image.LANCZOS).save(out + '/art.png')
    b = Image.new('RGB', (64, 8)); d = ImageDraw.Draw(b)
    for i, c in enumerate(['#d8d0bf', '#23373c', '#b4532b', '#8d7a5e', '#3f5d52', '#c9b48c', '#5b2f2a', '#74868a']): d.rectangle((i * 8, 0, i * 8 + 7, 8), fill=c)
    b.save(out + '/books.png')

def arcade(out):
    """The screen, the lit sign and the side of the arcade machine, in one picture: left, top right, bottom right."""
    a = Image.new('RGB', (512, 512), '#05080c'); rnd = random.Random(9)
    # The screen: houses at night, a Titan and a row of invaders, in big pixels.
    s = Image.new('RGB', (64, 80), '#060a18'); d = ImageDraw.Draw(s)
    for _ in range(40): d.point((rnd.randrange(64), rnd.randrange(50)), fill='#5b6c94')
    bug = ['0100010', '0111110', '1101011', '1111111', '0101010']
    for j, c in enumerate(['#ff6a2a', '#3fd0ff', '#ffc23a']):
        for i in range(5):
            for y, row in enumerate(bug):
                for x, v in enumerate(row):
                    if v == '1': d.point((6 + i * 11 + x, 12 + j * 9 + y), fill=c)
    for x, w, h in ((0, 13, 12), (14, 10, 18), (26, 14, 10), (42, 9, 16), (52, 12, 12)): d.rectangle((x, 80 - h, x + w - 1, 80), fill='#1b2b4a'); d.polygon([(x - 1, 80 - h), (x + w // 2, 80 - h - 6), (x + w, 80 - h)], fill='#24406b'); d.rectangle((x + 3, 84 - h, x + 5, 86 - h), fill='#ffd27a')
    d.rectangle((28, 55, 35, 60), fill='#e9e2d2'); d.rectangle((31, 51, 32, 54), fill='#e9e2d2'); d.line((31, 48, 31, 41), fill='#7ff0ff')
    d.rectangle((4, 4, 20, 6), fill='#e9e2d2'); d.rectangle((44, 4, 59, 6), fill='#ff6a2a')
    a.paste(s.resize((256, 320), Image.NEAREST), (0, 192))
    # The sign: the house of the game between two beams.
    m = Image.new('RGB', (256, 128), '#7a1c04'); d = ImageDraw.Draw(m)
    for i in range(16): d.polygon([(128, 150), (128 + 300 * math.cos(math.pi * (i + .0) / 16), 150 - 300 * math.sin(math.pi * i / 16)), (128 + 300 * math.cos(math.pi * (i + .5) / 16), 150 - 300 * math.sin(math.pi * (i + .5) / 16))], fill='#e2511a')
    house(d, 88, 112, 80, 48, 40, '#fff0d0'); house(d, 108, 112, 40, 30, 22, '#151d24')
    for x in (30, 200): d.ellipse((x, 60, x + 26, 86), fill='#ffd27a')
    a.paste(m, (256, 0))
    p = Image.new('RGB', (256, 384), '#0d1f2b'); d = ImageDraw.Draw(p)
    for i, c in enumerate(['#d9602c', '#cfa877', '#2f8f9c']): d.polygon([(0, 300 - i * 70), (256, 120 - i * 70), (256, 165 - i * 70), (0, 345 - i * 70)], fill=c)
    house(d, 78, 330, 100, 90, 60, '#e9e2d2'); house(d, 103, 330, 50, 50, 34, '#0d1f2b')
    a.paste(p, (256, 128))
    a.save(out + '/arcade.png')
