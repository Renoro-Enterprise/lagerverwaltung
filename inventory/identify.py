"""Liest die Modellnummer von einem Foto und schlägt sie nach. Alles nach festen Regeln.

Das Foto bleibt auf dem Server. Ins Internet geht nur die Modellnummer oder der Barcode der Verpackung.
"""

import io
import json
import logging
import re
import shutil
import subprocess
import threading
import urllib.error
import urllib.parse
import urllib.request
from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from PIL import ImageOps

from .models import Product

log = logging.getLogger(__name__)
LOOKUP = "https://api.upcitemdb.com/prod/trial/"
RETRY_AFTER = 16  # die Datenbank erlaubt ohne Konto zwei Suchen in 30 Sekunden
reading = threading.Semaphore(2)

BRANDS = (
    "Acer", "AMD", "AOC", "APC", "Apple", "ASRock", "ASUS", "AVM", "be quiet!", "BenQ", "Brother", "Canon", "Cisco",
    "Corsair", "Crucial", "D-Link", "Dell", "Eizo", "Epson", "Fujitsu", "G.Skill", "Gigabyte", "HP", "HPE", "Hynix",
    "Intel", "Kingston", "Lenovo", "LG", "Logitech", "Micron", "Microsoft", "MSI", "Netgear", "NVIDIA", "Philips",
    "QNAP", "Samsung", "SanDisk", "Seagate", "Seasonic", "Synology", "Toshiba", "TP-Link", "Ubiquiti", "Western Digital",
)

# Die erste passende Zeile gewinnt, deshalb stehen die eindeutigen oben.
CATEGORIES = (
    ("Mainboard", r"motherboard|mainboard|circuit boards"),
    ("Laptop", r"laptop|notebook computer|thinkpad"),
    ("Grafikkarte", r"graphics card|video card|geforce|radeon rx"),
    ("Netzteil", r"power supply|\bpsu\b|80 ?plus"),
    ("SSD", r"\bssd\b|solid state"),
    ("Festplatte", r"hard drive|hard disk|\bhdd\b|\d ?rpm"),
    ("RAM", r"\bddr[2-5]|\bpc[2-5]l?-\d|\bdimm\b|memory module|desktop memory|\bram\b"),
    ("Prozessor", r"\bprocessor\b|\bcpu\b"),
    ("Monitor", r"\bmonitor\b"),
    ("Drucker", r"\bprinter\b"),
    ("Tastatur", r"\bkeyboard\b"),
    ("Maus", r"\bmouse\b"),
    ("Access Point", r"access point"),
    ("Router", r"\brouter\b"),
    ("Switch", r"\bswitch\b"),
)

SIZE = ("Speicher", r"(?<![\d.x/])(\d+(?:\.\d+)?) ?([GT]B)(?!/?s|it)\b", "{0} {1}")
FORM = ("Bauform", r"\b(micro[- ]?atx|mini[- ]?itx|e-?atx|atx|m\.2(?: 2\d{3})?|[23][.,]5(?=\"|''|[- ]?(?:inch|zoll|sata| -)))", "{0}")
SPECS = {
    "RAM": (
        SIZE, ("Typ", r"\b(DDR[2-5]L?)", "{0}"), ("Takt", r"\b(\d{3,4}) ?(?:MHz|MT/s)", "{0} MHz"),
        ("Takt", r"\bDDR[2-5]L?[- ](\d{3,4})\b", "{0} MHz"), ("Takt", r"\bPC4-(\d{4})(?!\d)", "{0} MHz"),
        ("Riegel", r"\b(\d) ?x ?(\d+) ?GB", "{0} × {1} GB"), ("Latenz", r"\bCL? ?(\d\d)\b", "CL{0}"),
        ("Bauform", r"\b(SO-?DIMM)", "SO-DIMM"), ("Spannung", r"\b(1[.,]\d{1,2}) ?V\b", "{0} V"),
    ),
    "Mainboard": (
        ("Sockel", r"\b(AM[2-5]\+?|s?TRX?\d|LGA ?\d{4}|FM2\+?)\b", "{0}"),
        ("Chipsatz", r"\b([ABHQXZ]\d{2,3}E?)M?(?=\b|[- ])", "{0}"), ("Speichertyp", r"\b(DDR[2-5])", "{0}"), FORM,
    ),
    "SSD": (SIZE, ("Anschluss", r"\b(NVMe|SATA)", "{0}"), FORM),
    "Festplatte": (
        SIZE, ("Drehzahl", r"\b(\d{4,5}) ?RPM", "{0} U/min"), ("Anschluss", r"\b(SATA|SAS)\b", "{0}"), FORM,
        ("Cache", r"\b(\d+) ?MB\b(?!/)", "{0} MB"),
    ),
    "Grafikkarte": (
        ("Grafikchip", r"\b((?:RTX|GTX|RX|GT) ?\d{3,4}(?: ?(?:Ti|XTX|XT|Super))*)", "{0}"),
        ("Speicher", SIZE[1], SIZE[2]), ("Speichertyp", r"\b(GDDR\dX?)", "{0}"),
    ),
    "Netzteil": (
        ("Leistung", r"\b(\d{3,4}) ?W(?:att)?\b", "{0} W"),
        ("Effizienz", r"\b80 ?\+?(?:plus)? ?(bronze|silver|gold|platinum|titanium)", "80 Plus {0}"),
    ),
    "Monitor": (
        ("Größe", r"\b(\d{2}(?:\.\d)?)(?:\"|''| ?-?inch)", "{0} Zoll"),
        ("Auflösung", r"\b(\d{4}) ?x ?(\d{4})\b", "{0} × {1}"), ("Bildrate", r"\b(\d{2,3}) ?Hz\b", "{0} Hz"),
    ),
    "Prozessor": (
        ("Takt", r"\b(\d\.\d{1,2}) ?GHz", "{0} GHz"), ("Kerne", r"\b(\d{1,2})[- ]cores?\b", "{0}"),
        ("Sockel", r"\b(AM[2-5]|LGA ?\d{4})\b", "{0}"),
    ),
    "Laptop": (
        ("Prozessor", r"\b((?:Core )?i[3579]-\w+|Ryzen \d \w+)", "{0}"), ("Arbeitsspeicher", r"\b(\d+) ?GB (?:DDR\d )?(?:RAM|memory)", "{0} GB"),
        ("Speicher", r"\b(\d+) ?([GT]B) (?:NVMe )?(?:SSD|HDD)", "{0} {1}"),
    ),
    "Switch": (("Ports", r"\b(\d{1,2})[- ]ports?\b", "{0}"), ("Bauart", r"\b(unmanaged|managed)\b", "{0}")),
}

CODE = re.compile(r"[A-Z0-9][A-Z0-9/.\-]{3,23}[A-Z0-9]")
# Einheiten, Normen und Prüfzeichen sehen aus wie Modellnummern, sind aber keine.
NOT_A_CODE = re.compile(
    r"\d+([.,]\d+)?(GB|TB|MB|MHZ|GHZ|HZ|KHZ|V|VDC|VAC|W|MA|A|MM|CM|KG|G|RPM|PIN|MAH|WH|K)\b.*|L?P?DDR\d.*|PC\d.*|\dR[X×]\d+.*|\d+X\d+.*"
    r"|E\d{5,6}|R\d{5,8}|94V-?\d|IP\d\d|IEC.*|EN\d+.*|ISO.*|ROHS.*|USB.*|HDMI.*|WIFI.*|802\.11.*|IEEE.*|M\.2.*|\d+-\d+V.*|([0-9A-F]{2}[-.]){3,}.*"
)
PRIVATE = re.compile(r"\b(S/?N|SERIAL|SERIEN\w*|SER|MAC|IMEI|WWN|EUI|PSID|SSID|WLAN|WPA2?|KEY|PIN|PASSWOR[DT]|LICEN[CS]E|SERVICE TAG)\b")
SECRET = re.compile(r"\b(SSID|WLAN|WI-?FI|WPA2?|KEY|PIN|PASSWOR[DT]|PASSPHRASE|LOGIN|LICEN[CS]E|SCHLÜSSEL|KENNWORT)\b")
LABELLED = re.compile(r"\b(MODEL|MODELL|M/N|P/N|PN|MPN|PART|TYPE?|MDL)\b")
CHIPSET = re.compile(r"\b[ABHQXZ]\d{2,3}E?M?\b(?!\w)")


def available():
    return shutil.which("tesseract") is not None


def words_of(table):
    """Aus der Tabelle von Tesseract werden Text, Punkte für die Lesbarkeit und die mittlere Sicherheit."""
    lines, letters, points = {}, 0, 0
    for row in table.splitlines()[1:]:
        cells = row.split("\t")
        if len(cells) != 12 or not cells[11].strip() or float(cells[10]) < 50:
            continue  # unsichere Wörter sind meist Kratzer, Logos oder Schrift auf dem Kopf
        lines.setdefault(tuple(cells[1:5]), []).append(cells[11])
        letters += len(cells[11])
        points += len(cells[11]) * float(cells[10])
    return "\n".join(" ".join(words) for words in lines.values()), points, points / letters if letters else 0


def ocr(image):
    """Text auf dem Bild. Ein Etikett kann quer liegen, dann zählt die Drehung, die sich am besten liest."""
    grey = ImageOps.autocontrast(ImageOps.grayscale(image))
    best, most = "", 0
    for angle in (0, 90, 270, 180):
        out = io.BytesIO()
        (grey.rotate(angle, expand=True) if angle else grey).save(out, "PNG", compress_level=1)
        try:
            table = subprocess.run(
                ["tesseract", "stdin", "stdout", "--psm", "11", "-l", "eng", "tsv"], input=out.getvalue(),
                capture_output=True, timeout=20, check=True, env={"OMP_THREAD_LIMIT": "1", "PATH": "/usr/bin:/bin"},
            ).stdout.decode("utf-8", "replace")
        except (OSError, subprocess.SubprocessError) as error:
            log.warning("Texterkennung fehlgeschlagen: %s", type(error).__name__)
            break
        text, points, sure = words_of(table)
        if points > most:
            best, most = text, points
        if sure > 85 and codes(text):
            break
    return best


def barcode(image):
    """Die Nummer unter dem Strichcode der Verpackung."""
    import zxingcpp

    for code in zxingcpp.read_barcodes(image):
        if re.fullmatch(r"\d{12,13}", code.text) and any(kind in str(code.format).upper() for kind in ("EAN", "UPC")):
            return code.text
    return ""


def codes(text):
    """Mögliche Modellnummern, die beste zuerst. Seriennummern und Ähnliches bleiben hier."""
    found = {}
    after_private = False
    secret = SECRET.search(text.upper())  # Router tragen ihr WLAN-Passwort auf dem Etikett
    for line in text.upper().splitlines():
        line = line.strip()
        if not line:
            continue
        private, labelled = PRIVATE.search(line), LABELLED.search(line)
        # Steht hinter "S/N" nichts mehr, gehört die nächste Zeile dazu.
        skip, after_private = after_private, bool(private) and not re.search(r"\d", line[private.end():])
        if not labelled and (private or skip or secret) or labelled and private and private.start() < labelled.start():
            continue
        if private:
            line = line[:private.start()]
        chipset = CHIPSET.search(line)
        if chipset:  # Mainboards heißen "PRIME B450M-A", die Nummer allein sagt zu wenig
            words = re.findall(r"[A-Z0-9][A-Z0-9\-+]*", LABELLED.sub("", line))
            if len(words) <= 5:
                found[" ".join(words)] = 60
                continue
        for code in CODE.findall(line):
            letters, digits = len(re.findall("[A-Z]", code)), len(re.findall(r"\d", code))
            if letters < 1 or digits < 2 or NOT_A_CODE.fullmatch(code):
                continue
            score = min(len(code), 18) + 4 * min(letters, 3) + (30 if labelled else 0) + (4 if "-" in code or "/" in code else 0)
            found[code] = max(score, found.get(code, 0))
    return sorted(found, key=found.get, reverse=True)


def fold(text):
    """Macht Zeichen gleich, die auf Etiketten leicht verwechselt werden."""
    return re.sub(r"[^A-Z0-9]", "", text.upper()).translate(str.maketrans("OILSBZ", "011582"))


class Busy(Exception):
    """Die Datenbank will gerade keine Anfrage. wait sagt, wann es wieder geht, 0 heißt heute nicht mehr."""

    def __init__(self, wait):
        self.wait = wait


def fetch(path, **params):
    request = urllib.request.Request(f"{LOOKUP}{path}?{urllib.parse.urlencode(params)}", headers={"User-Agent": "lagerverwaltung", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=10) as answer:
            data = json.loads(answer.read(2_000_000))
    except urllib.error.HTTPError as error:
        if error.code == 429:
            try:
                data = json.loads(error.read(10_000))
            except ValueError:
                data = {}
            raise Busy(RETRY_AFTER if data.get("code") == "TOO_FAST" else 0)
        if error.code in (400, 404):
            return []
        raise Busy(0)
    except (OSError, ValueError):
        raise Busy(0)
    if data.get("code") == "TOO_FAST":
        raise Busy(RETRY_AFTER)
    if data.get("code") == "EXCEED_LIMIT":
        raise Busy(0)
    items = data.get("items")
    return [i for i in items if isinstance(i, dict)] if isinstance(items, list) else []


def look_up(code, is_barcode=False):
    """Marke, Modell und Beschreibung zu einer Nummer oder None. Antworten merken wir uns."""
    known = Product.objects.filter(code=code).first()
    if known and (known.text or known.created_at > timezone.now() - timedelta(days=30)):
        return known if known.text else None
    if not settings.PRODUCT_LOOKUP:
        return None
    items = fetch("lookup", upc=code) if is_barcode else fetch("search", s=code, match_mode=0, type="product")
    field = lambda item, name: str(item.get(name) or "")
    if not is_barcode:
        # Nur was die Nummer wirklich trägt. Der beste Treffer heißt genau so.
        key = fold(code)
        items = [i for i in items if key in fold(field(i, "model")) or key in fold(field(i, "title"))]
        items = [i for i in items if not re.search(r"equivalent|compatible|replacement for", field(i, "title"), re.I)]
        items.sort(key=lambda i: (fold(field(i, "model")) != key, not field(i, "brand")))
    values = {"brand": "", "model": "", "text": ""}
    if items:
        brand = field(items[0], "brand")
        same = [i for i in items if fold(field(i, "brand")) == fold(brand)][:4]
        text = "\n".join(f"{field(i, 'title')} | {field(i, 'category')}" for i in same)
        values = {"brand": brand[:60], "model": (field(items[0], "model") if is_barcode else code)[:80], "text": text[:2000] or code}
    product, _ = Product.objects.update_or_create(code=code[:80], defaults={**values, "created_at": timezone.now()})
    return product if product.text else None


def brand_in(text):
    hits = [(m.start(), b) for b in BRANDS if (m := re.search(rf"(?<!\w){re.escape(b)}(?!\w)", text, re.I))]
    return min(hits)[1] if hits else ""


def category_of(text):
    return next((name for name, rule in CATEGORIES if re.search(rule, text, re.I)), "")


def specs_of(category, *texts):
    """Gigabyte, Takt, Sockel und so weiter. Der erste Text, in dem etwas steht, zählt."""
    found = {}
    for text in texts:
        for label, rule, form in SPECS.get(category, ()):
            hit = label not in found and re.search(rule, text, re.I)
            if hit:
                parts = [p.upper() if re.fullmatch(r"[gt]b|ddr\dl?|gddr\dx?|sata|sas|am\d\+?|rtx.*|gtx.*", p, re.I) else p for p in hit.groups()]
                value = form.format(*parts).replace(",", ".")
                found[label] = f"{value} Zoll" if value in ("2.5", "3.5") else value
    return [{"label": label, "value": value} for label, value in found.items()]


def name_of(brand, model):
    if brand.upper() in ("WD", "WDC"):
        brand = "Western Digital"
    brand = next((b for b in BRANDS if fold(b) == fold(brand)), brand.title() if brand.islower() or brand.isupper() and len(brand) > 4 else brand)
    return (model if not brand or fold(model).startswith(fold(brand)) else f"{brand} {model}")[:120]


def identify(image):
    """Das Ergebnis für die App. found heißt, dass es das Produkt mit dieser Nummer wirklich gibt."""
    with reading:
        text, number = ocr(image), barcode(image)
    tries = ([(number, True)] if number else []) + [(code, False) for code in codes(text)[:2]]
    product, wait, limited = None, 0, False
    for code, is_barcode in tries:
        try:
            product = look_up(code, is_barcode)
        except Busy as busy:
            wait, limited = busy.wait, True
            break
        if product:
            break
    best = next((code for code, is_barcode in tries if not is_barcode), "")
    if product:
        label = "\n".join(line for line in text.splitlines() if not PRIVATE.search(line.upper()))
        category = category_of(product.text) or category_of(label)
        name = name_of(product.brand, product.model or product.text.split(" | ")[0])
        return {"found": True, "name": name, "category": category, "specs": specs_of(category, product.text, label), "wait": 0, "limited": False}
    category = category_of(text)
    return {
        "found": False, "name": name_of(brand_in(text), best) if best else "", "category": category,
        "specs": specs_of(category, text), "wait": wait, "limited": limited,
    }
