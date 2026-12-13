"""LinkedIn images for Thermostat, in the same layout as the Formerly, Toolshed and Wikify posters:
a 1080x1350 hero (icon, name, headline, one gray line, the product in a window, repo link)
and 1600x1000 screenshot slides. Run: python3 linkedin/make_images.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = Path(__file__).parent
ICON = HERE.parent / "extension/icons/icon128.png"
SF = "/System/Library/Fonts/SFNS.ttf"


def font(size, weight="Regular"):
    f = ImageFont.truetype(SF, size)
    f.set_variation_by_name(weight)
    return f


def centered(d, W, y, text, f, fill, tracking=0):
    widths = [f.getlength(c) for c in text]
    x = (W - sum(widths) - tracking * (len(text) - 1)) / 2
    if not tracking:
        d.text((x, y), text, font=f, fill=fill)
        return
    for c, w in zip(text, widths):
        d.text((x, y), c, font=f, fill=fill)
        x += w + tracking


def window(shot, width, label, crop=None):
    """A light browser window: title bar with three dots and a centered address pill."""
    img = Image.open(HERE / shot).convert("RGB")
    if crop:
        img = img.crop(crop)
    bar = 44
    scale = width / img.width
    img = img.resize((width, round(img.height * scale)), Image.LANCZOS)
    win = Image.new("RGB", (width, img.height + bar), (255, 255, 255))
    d = ImageDraw.Draw(win)
    d.rectangle([0, 0, width, bar], fill=(242, 242, 244))
    d.line([0, bar - 1, width, bar - 1], fill=(222, 222, 226), width=1)
    for i, c in enumerate([(255, 95, 87), (254, 188, 46), (40, 200, 64)]):
        d.ellipse([18 + i * 22, 16, 30 + i * 22, 28], fill=c)
    f = font(17)
    pw = f.getlength(label) + 60
    d.rounded_rectangle([(width - pw) / 2, 9, (width + pw) / 2, bar - 9], 8, fill=(255, 255, 255), outline=(222, 222, 226))
    d.text(((width - f.getlength(label)) / 2, 13), label, font=f, fill=(90, 90, 96))
    win.paste(img, (0, bar))
    mask = Image.new("L", win.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, win.width - 1, win.height - 1], 14, fill=255)
    out = win.convert("RGBA")
    out.putalpha(mask)
    return out


def place(canvas, win, x, y):
    W, H = canvas.size
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([x, y + 14, x + win.width, y + win.height + 14], 14, fill=(0, 0, 0, 60))
    shadow = shadow.filter(ImageFilter.GaussianBlur(24))
    canvas.alpha_composite(shadow)
    canvas.alpha_composite(win, (x, y))
    ImageDraw.Draw(canvas).rounded_rectangle([x, y, x + win.width - 1, y + win.height - 1], 14, outline=(214, 214, 220), width=2)


# Hero, 4:5
W, H = 1080, 1350
s = Image.new("RGBA", (W, H), (255, 255, 255, 255))
d = ImageDraw.Draw(s)
icon = Image.open(ICON).convert("RGBA").resize((96, 96), Image.LANCZOS)
s.alpha_composite(icon, ((W - 96) // 2, 110))
centered(d, W, 222, "Thermostat", font(34, "Semibold"), (29, 29, 31))
centered(d, W, 300, "See the heat coming.", font(88, "Bold"), (29, 29, 31), tracking=-2)
sub = font(34)
centered(d, W, 428, "How much work lands on each day, across Canvas.", sub, (110, 110, 115))
centered(d, W, 474, "Free and open source.", sub, (110, 110, 115))
win = window("raw-overview.png", 960, "Thermostat", crop=(0, 0, 3008, 1664))
place(s, win, (W - win.width) // 2, 590)
centered(d, W, H - 112, "github.com/yypark120/thermostat", font(30, "Medium"), (0, 102, 204))
s.convert("RGB").save(HERE / "hero.png", optimize=True)

# Slides, 16:10, each a window on a light gray field with one line above it
for name, shot, label, line, crop in [
    ("slide-canvas.png", "raw-canvas.png", "umich.instructure.com", "A mini thermostat floats on the Canvas dashboard.", (200, 0, 3008, 1664)),
    ("slide-dark.png", "raw-overview-dark.png", "Thermostat", "Exams outweigh homework: load follows each course's grading.", (0, 0, 3008, 1664)),
]:
    win = window(shot, 1440, label, crop=crop)
    SW, SH = 1600, 128 + win.height + 72
    c = Image.new("RGBA", (SW, SH), (245, 245, 247, 255))
    centered(ImageDraw.Draw(c), SW, 48, line, font(36, "Semibold"), (29, 29, 31))
    place(c, win, (SW - win.width) // 2, 128)
    c.convert("RGB").save(HERE / name, optimize=True)
print("ok")
