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
