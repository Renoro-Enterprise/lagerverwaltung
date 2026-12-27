from django.conf import settings
from django.http import Http404, HttpResponse
from django.shortcuts import render

RELEASES = "https://github.com/Renoro-Enterprise/lagerverwaltung/releases/latest/download"
PAGES = {"", "doku", "lizenzen", "registrieren", "impressum", "datenschutz"}


def health(request):
    return HttpResponse("ok", content_type="text/plain")


def page(request, name=""):
    context = {
        "page": name, "releases": RELEASES, "registration": settings.REGISTRATION_OPEN, "legal": settings.LEGAL,
        "limits": {"warehouses": settings.MAX_WAREHOUSES, "photos": settings.MAX_PHOTOS},
    }
    if not settings.WEBSITE and name == "":
        return render(request, "website/server.html", context)
    if not settings.WEBSITE or name not in PAGES:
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
