import base64
import binascii
import io

from django.core.exceptions import ValidationError
from PIL import Image, ImageOps, UnidentifiedImageError

MAX_UPLOAD = 6 * 1024 * 1024
MAX_PIXELS = 40_000_000


def _shrink(image, size, quality):
    copy = image.copy()
    copy.thumbnail((size, size))
    out = io.BytesIO()
    copy.save(out, "WEBP", quality=quality)
    return out.getvalue()


def open_image(text):
    """Das Bild aus dem Base64-Text der App, richtig herum gedreht."""
    bad = ValidationError({"photo": "Dieses Bild lässt sich nicht lesen."})
    try:
        raw = base64.b64decode(str(text).split(",")[-1], validate=True)
    except (binascii.Error, ValueError):
        raise bad
    if len(raw) > MAX_UPLOAD:
        raise ValidationError({"photo": "Das Bild ist zu groß."})
    try:
        image = Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"])
        if image.width * image.height > MAX_PIXELS:
            raise ValidationError({"photo": "Das Bild ist zu groß."})
        return ImageOps.exif_transpose(image).convert("RGB")
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        raise bad


def read(text):
    """Macht aus dem Base64-Text der App zwei WebP-Bilder. Metadaten wie der Aufnahmeort fallen dabei weg."""
    image = open_image(text)
    return {"image": _shrink(image, 1600, 80), "thumb": _shrink(image, 480, 72)}


def as_url(data):
    return "data:image/webp;base64," + base64.b64encode(data).decode()
