"""Renders the PaintApp icon (a palette with a brush) as build/icon.png and build/icon.ico."""
from PIL import Image, ImageDraw
import os

def render(size):
    s = size * 4  # supersample
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = s * 0.06
    # Rounded background tile.
    d.rounded_rectangle([pad, pad, s - pad, s - pad], radius=s * 0.22, fill=(27, 30, 36, 255))
    # Palette blob.
    cx, cy, r = s * 0.46, s * 0.5, s * 0.3
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(91, 157, 255, 255))
    # Thumb hole.
    hr = r * 0.26
    d.ellipse([cx + r * 0.25 - hr, cy + r * 0.35 - hr, cx + r * 0.25 + hr, cy + r * 0.35 + hr], fill=(27, 30, 36, 255))
    # Paint dots.
    dots = [((-0.45, -0.45), (237, 28, 36)), ((0.05, -0.62), (255, 242, 0)), ((0.5, -0.3), (34, 177, 76)), ((-0.62, 0.1), (255, 127, 39)), ((-0.35, 0.55), (255, 255, 255))]
    for (dx, dy), col in dots:
        pr = r * 0.17
        px, py = cx + dx * r, cy + dy * r
        d.ellipse([px - pr, py - pr, px + pr, py + pr], fill=col + (255,))
    # Brush.
    w = s * 0.075
    d.line([(s * 0.58, s * 0.62), (s * 0.86, s * 0.9)], fill=(223, 227, 234, 255), width=int(w))
    d.ellipse([s * 0.86 - w * 0.9, s * 0.9 - w * 0.9, s * 0.86 + w * 0.9, s * 0.9 + w * 0.9], fill=(237, 28, 36, 255))
    return img.resize((size, size), Image.LANCZOS)

os.makedirs('build', exist_ok=True)
sizes = [16, 24, 32, 48, 64, 128, 256]
imgs = [render(sz) for sz in sizes]
imgs[-1].save('build/icon.png')
imgs[-1].save('build/icon.ico', format='ICO', sizes=[(sz, sz) for sz in sizes], append_images=imgs[:-1])
print('icons written')
