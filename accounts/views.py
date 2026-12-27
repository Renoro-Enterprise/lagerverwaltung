from django.conf import settings
from django.http import HttpResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import ensure_csrf_cookie


def health(request):
    return HttpResponse("ok", content_type="text/plain")


@never_cache
@ensure_csrf_cookie
def index(request, path=""):
    page = settings.WEB_DIR / "index.html"
    if not page.is_file():
        return HttpResponse("Die Weboberfläche ist noch nicht gebaut.", status=503, content_type="text/plain; charset=utf-8")
    return HttpResponse(page.read_bytes(), content_type="text/html; charset=utf-8")
