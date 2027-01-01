import re
from functools import cache

from django.conf import settings
from django.http import Http404, HttpResponse
from django.shortcuts import render

RELEASES = "https://github.com/Renoro-Enterprise/lagerverwaltung/releases/latest/download"
PAGES = {"", "doku", "lizenzen", "registrieren", "impressum", "datenschutz", "changelog"}
LEGAL_PAGES = {"impressum", "datenschutz"}


@cache
def changelog():
    """CHANGELOG.md als Liste der Versionen, die neueste zuerst. Die Datei ist die einzige Quelle."""
    versions = []
    for line in (settings.BASE_DIR / "CHANGELOG.md").read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line.startswith("## "):
            versions.append({"number": line[3:], "groups": []})
        elif line.startswith("### ") and versions:
            versions[-1]["groups"].append({"title": line[4:], "items": []})
        elif line.startswith("- ") and versions and versions[-1]["groups"]:
            versions[-1]["groups"][-1]["items"].append(re.sub("`", "", line[2:]))
    return versions


def health(request):
    return HttpResponse("ok", content_type="text/plain")


def page(request, name=""):
    context = {
        "page": name, "releases": RELEASES, "registration": settings.REGISTRATION_OPEN, "legal": settings.LEGAL,
        "limits": {"warehouses": settings.MAX_WAREHOUSES, "photos": settings.MAX_PHOTOS},
    }
    if name == "changelog":
        context["versions"] = changelog()
    if not settings.WEBSITE and name == "":
        return render(request, "website/server.html", context)
    if not settings.WEBSITE or name not in PAGES:
        raise Http404
    # Impressum und Datenschutz gibt es auf Wunsch der Betreiber nur, solange sich jemand registrieren kann.
    if name in LEGAL_PAGES and not settings.REGISTRATION_OPEN:
        raise Http404
    return render(request, f"website/{name or 'start'}.html", context)


def label(request, number):
    """Hierhin führt ein Etikett, wenn es jemand ohne die App scannt. Die Seite verrät nichts über das Gerät."""
    return render(request, "website/open.html", {
        "releases": RELEASES, "title": "Dieses Gerät gehört zu einem Lager",
        "text": "Öffne die App und tippe dort auf „Scannen“. Dann siehst du, was es ist und wo es hingehört.",
    })


def connect(request):
    """Der Code steht hinter dem # in der Adresse, deshalb bekommt ihn dieser Aufruf nie zu sehen."""
    return render(request, "website/open.html", {
        "releases": RELEASES, "title": "Scanne diesen Code mit der App",
        "text": "Öffne die App auf dem Gerät, das du verbinden möchtest, tippe auf „Mit Code verbinden“ und scanne ihn noch einmal.",
    })
