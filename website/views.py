from django.conf import settings
from django.http import Http404, HttpResponse
from django.shortcuts import render

RELEASES = "https://github.com/Renoro-Enterprise/lagerverwaltung/releases/latest/download"
PAGES = {"", "doku", "lizenzen", "registrieren", "impressum", "datenschutz"}


def health(request):
    return HttpResponse("ok", content_type="text/plain")


def page(request, name=""):
    if not settings.WEBSITE:
        return render(request, "website/server.html", status=200 if name == "" else 404)
    if name not in PAGES:
        raise Http404
    context = {"page": name, "releases": RELEASES, "registration": settings.REGISTRATION_OPEN, "legal": settings.LEGAL}
    return render(request, f"website/{name or 'start'}.html", context)


def label(request, number):
    """Hierhin führt der QR-Code auf einem Etikett, wenn ihn jemand ohne die App scannt. Er verrät nichts über das Gerät."""
    return render(request, "website/label.html", {"number": number})
