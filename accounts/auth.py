from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import BasePermission

from .models import AppToken


def confirmed_totp(user):
    return user.totpdevice_set.filter(confirmed=True).first()


class AppTokenAuthentication(BaseAuthentication):
    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if len(parts) != 2 or parts[0].lower() != b"bearer":
            return None
        digest = AppToken.hash(parts[1].decode("latin-1"))
        token = AppToken.objects.select_related("user").filter(digest=digest).first()
        now = timezone.now()
        if not token or not token.user.is_active or token.last_used_at < now - settings.APP_TOKEN_MAX_IDLE:
            raise AuthenticationFailed("Bitte neu anmelden.")
        if token.last_used_at < now - timedelta(minutes=5):
            AppToken.objects.filter(pk=token.pk).update(last_used_at=now)
        return token.user, token

    def authenticate_header(self, request):
        return "Bearer"


class SignedIn(BasePermission):
    """Angemeldet, und mit zweitem Faktor, wenn der Benutzer einen eingerichtet hat."""

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if isinstance(request.auth, AppToken):  # wird erst nach dem zweiten Faktor ausgestellt
            return True
        return user.is_verified() or not confirmed_totp(user)


class AdminOnly(SignedIn):
    def has_permission(self, request, view):
        return super().has_permission(request, view) and request.user.is_admin_role
