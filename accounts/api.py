import base64

from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.http import JsonResponse
from django_otp import login as otp_login
from django_otp.plugins.otp_totp.models import TOTPDevice
from rest_framework import mixins, serializers, viewsets
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .auth import AdminOnly, confirmed_totp
from .models import AppToken, User


def locked_response(request, *args, **kwargs):
    return JsonResponse(
        {"code": "locked", "detail": "Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen."}, status=429
    )


WRONG_CODE = "Code ungültig. Nach einem Fehlversuch kurz warten."


def clean_code(value):
    return str(value).replace(" ", "")


def check_password_rules(password, user=None):
    try:
        validate_password(password, user)
    except DjangoValidationError as error:
        raise serializers.ValidationError(error.messages)


class UserSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False, trim_whitespace=False)
    two_factor = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "last_name", "role", "is_active", "password", "two_factor"]

    def get_two_factor(self, user):
        return confirmed_totp(user) is not None

    def validate(self, data):
        if not self.instance and not data.get("password"):
            raise serializers.ValidationError({"password": ["Bitte ein Passwort vergeben."]})
        if data.get("password"):
            try:
                check_password_rules(data["password"], self.instance)
            except serializers.ValidationError as error:
                raise serializers.ValidationError({"password": error.detail})
        me = self.context["request"].user
        if self.instance == me and (data.get("role", me.role) != me.role or not data.get("is_active", True)):
            raise serializers.ValidationError("Die eigene Rolle oder das eigene Konto kannst du hier nicht ändern.")
        return data

    @transaction.atomic
    def create(self, data):
        return User.objects.create_user(**data)

    @transaction.atomic
    def update(self, user, data):
        password = data.pop("password", None)
        if password:
            user.set_password(password)
        user = super().update(user, data)
        if password or not user.is_active:
            user.app_tokens.all().delete()
        return user


class LoginView(APIView):
    """Ein Aufruf für Web und Apps. Der zweite Faktor kommt mit demselben Aufruf und dem Feld otp."""

    authentication_classes = []
    permission_classes = [AllowAny]

    def post(self, request):
        web = request.data.get("client") == "web"
        if web:
            SessionAuthentication().enforce_csrf(request)
        raw = request._request  # axes und die Sitzung brauchen die Django-Anfrage
        user = authenticate(
            raw, username=str(request.data.get("username", "")), password=str(request.data.get("password", ""))
        )
        if user is None:
            return Response({"code": "invalid", "detail": "Benutzername oder Passwort ist falsch."}, status=401)

        device = confirmed_totp(user)
        if device:
            code = clean_code(request.data.get("otp", ""))
            answer = {"code": "otp_required"}
            if not code:
                return Response(answer, status=401)
            if not device.verify_token(code):
                answer["detail"] = WRONG_CODE
                return Response(answer, status=401)

        data = {"user": UserSerializer(user, context={"request": request}).data}
        if web:
            login(raw, user)
            if device:
                otp_login(raw, device)
        else:
            data["token"] = AppToken.issue(user, str(request.data.get("name", "")))
        return Response(data)


class LogoutView(APIView):
    def post(self, request):
        if isinstance(request.auth, AppToken):
            request.auth.delete()
        else:
            logout(request._request)
        return Response(status=204)


class MeView(APIView):
    def get(self, request):
        return Response(UserSerializer(request.user, context={"request": request}).data)


class PasswordView(APIView):
    def post(self, request):
        user = request.user
        if not user.check_password(str(request.data.get("current", ""))):
            raise serializers.ValidationError({"current": ["Das aktuelle Passwort stimmt nicht."]})
        new = str(request.data.get("new", ""))
        try:
            check_password_rules(new, user)
        except serializers.ValidationError as error:
            raise serializers.ValidationError({"new": error.detail})
        user.set_password(new)
        user.save(update_fields=["password"])
        keep = request.auth.pk if isinstance(request.auth, AppToken) else None
        user.app_tokens.exclude(pk=keep).delete()
        if keep is None:
            update_session_auth_hash(request._request, user)
        return Response(status=204)


class TwoFactorView(APIView):
    """Der zweite Faktor ist freiwillig. Einschalten und Ausschalten verlangen das Passwort."""

    def check_password(self, request):
        if not request.user.check_password(str(request.data.get("password", ""))):
            raise serializers.ValidationError({"password": ["Das Passwort stimmt nicht."]})

    def sign_out_other_apps(self, request):
        keep = request.auth.pk if isinstance(request.auth, AppToken) else None
        request.user.app_tokens.exclude(pk=keep).delete()

    def post(self, request):
        """Ohne code gibt es einen neuen Schlüssel, mit code wird er eingeschaltet."""
        self.check_password(request)
        user = request.user
        if confirmed_totp(user):
            raise serializers.ValidationError("Der zweite Faktor ist schon eingeschaltet.")
        code = clean_code(request.data.get("code", ""))
        if not code:
            user.totpdevice_set.all().delete()
            device = TOTPDevice.objects.create(user=user, name="App", confirmed=False)
            return Response({"uri": device.config_url, "secret": base64.b32encode(device.bin_key).decode()})
        device = user.totpdevice_set.first()
        if device is None or not device.verify_token(code):
            raise serializers.ValidationError({"code": [WRONG_CODE]})
        device.confirmed = True
        device.save(update_fields=["confirmed"])
        self.sign_out_other_apps(request)
        if not isinstance(request.auth, AppToken):
            otp_login(request._request, device)
        return Response(status=204)

    def delete(self, request):
        self.check_password(request)
        request.user.totpdevice_set.all().delete()
        return Response(status=204)


class UserViewSet(
    mixins.ListModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet
):
    queryset = User.objects.order_by("username")
    serializer_class = UserSerializer
    permission_classes = [AdminOnly]

    @action(detail=True, methods=["post"])
    def reset_two_factor(self, request, pk=None):
        user = self.get_object()
        if user == request.user:
            raise serializers.ValidationError("Den eigenen zweiten Faktor kann nur ein anderer Admin zurücksetzen.")
        user.totpdevice_set.all().delete()
        user.app_tokens.all().delete()
        return Response(status=204)


class TokenSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username")

    class Meta:
        model = AppToken
        fields = ["id", "name", "username", "created_at", "last_used_at"]


class TokenViewSet(mixins.ListModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet):
    """Admins sehen alle angemeldeten Apps, alle anderen nur ihre eigenen."""

    serializer_class = TokenSerializer

    def get_queryset(self):
        tokens = AppToken.objects.select_related("user")
        return tokens if self.request.user.is_admin_role else tokens.filter(user=self.request.user)
