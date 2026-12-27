import base64
from datetime import timedelta

from axes.models import AccessAttempt
from django.conf import settings
from django.contrib.auth import authenticate
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.http import JsonResponse
from django.utils import timezone
from django_otp.plugins.otp_totp.models import TOTPDevice
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from inventory.models import Membership, Role
from inventory.services import delete_team, delete_warehouse

from . import codes
from .auth import AdminOnly, confirmed_totp
from .models import AppToken, PairCode, User
from .throttle import CodeThrottle, RegisterThrottle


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


class Open(APIView):
    """Aufrufe ohne Anmeldung."""

    authentication_classes = []
    permission_classes = [AllowAny]


def signed_in(request, user):
    return {
        "user": UserSerializer(user, context={"request": request}).data,
        "token": AppToken.issue(user, str(request.data.get("name", ""))),
    }


class InfoView(Open):
    def get(self, request):
        return Response({"registration": settings.REGISTRATION_OPEN})


class LoginView(Open):
    """Der zweite Faktor kommt mit demselben Aufruf und dem Feld otp."""

    def post(self, request):
        raw = request._request  # axes braucht die Django-Anfrage
        user = authenticate(
            raw, username=str(request.data.get("username", "")), password=str(request.data.get("password", ""))
        )
        if user is None:
            # Mehr als 30 Tage bewahren wir Fehlversuche nicht auf.
            AccessAttempt.objects.filter(attempt_time__lt=timezone.now() - timedelta(days=30)).delete()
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
        return Response(signed_in(request, user))


class RegisterSerializer(serializers.ModelSerializer):
    private = serializers.BooleanField(write_only=True)
    password = serializers.CharField(write_only=True, trim_whitespace=False)

    class Meta:
        model = User
        fields = ["username", "password", "private"]

    def validate_username(self, value):
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError("Dieser Benutzername ist schon vergeben.")
        return value

    def validate_private(self, value):
        if not value:
            raise serializers.ValidationError("Kostenlos ist nur die private Nutzung.")
        return value

    def validate(self, data):
        try:
            check_password_rules(data["password"], User(username=data["username"]))
        except serializers.ValidationError as error:
            raise serializers.ValidationError({"password": error.detail})
        return data


class RegisterView(Open):
    """Kostenloses Konto. Ohne E-Mail, dafür mit einem Wiederherstellungscode, den es nur einmal zu sehen gibt."""

    throttle_classes = [RegisterThrottle]

    @transaction.atomic
    def post(self, request):
        if not settings.REGISTRATION_OPEN:
            return Response({"detail": "Auf diesem Server legt der Betreiber die Konten an."}, status=403)
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        user = User.objects.create_user(data["username"], password=data["password"])
        return Response({"username": user.username, "recovery": user.new_recovery_code()}, status=201)


class RecoverView(Open):
    """Neues Passwort mit dem Wiederherstellungscode. Der zweite Faktor geht dabei aus, der Code wird ersetzt."""

    throttle_classes = [CodeThrottle]

    @transaction.atomic
    def post(self, request):
        digest = codes.digest(request.data.get("code", ""))
        user = User.objects.select_for_update().filter(
            username=str(request.data.get("username", "")), recovery=digest, is_active=True
        ).first()
        if not user:
            raise serializers.ValidationError({"code": ["Benutzername und Code passen nicht zusammen."]})
        password = str(request.data.get("new", ""))
        try:
            check_password_rules(password, user)
        except serializers.ValidationError as error:
            raise serializers.ValidationError({"new": error.detail})
        user.set_password(password)
        user.save(update_fields=["password"])
        user.totpdevice_set.all().delete()
        user.app_tokens.all().delete()
        return Response({"recovery": user.new_recovery_code()})


class PairView(APIView):
    """Die angemeldete App holt einen Code und zeigt ihn als QR-Code."""

    def post(self, request):
        return Response({"code": PairCode.issue(request.user)}, status=201)


class ClaimView(Open):
    throttle_classes = [CodeThrottle]

    def post(self, request):
        user = PairCode.claim(request.data.get("code", ""))
        if not user:
            raise serializers.ValidationError({"code": ["Dieser Code gilt nicht oder ist abgelaufen."]})
        return Response(signed_in(request, user))


class LogoutView(APIView):
    def post(self, request):
        request.auth.delete()
        return Response(status=204)


class MeView(APIView):
    def get(self, request):
        return Response(UserSerializer(request.user, context={"request": request}).data)

    @transaction.atomic
    def delete(self, request):
        """Löscht das Konto und alle Teams und Lager, in denen sonst niemand ist."""
        user = request.user
        if not user.check_password(str(request.data.get("password", ""))):
            raise serializers.ValidationError({"password": ["Das Passwort stimmt nicht."]})
        if user.is_admin_role and not User.objects.filter(role=User.Role.ADMIN, is_active=True).exclude(pk=user.pk).exists():
            raise serializers.ValidationError("Du bist der einzige Admin dieses Servers.")
        for member in user.team_memberships.select_related("team"):
            others = member.team.memberships.exclude(pk=member.pk)
            if not others.exists():
                delete_team(member.team, user)
            elif member.role == Role.ADMIN and not others.filter(role=Role.ADMIN).exists():
                raise serializers.ValidationError(f"Gib zuerst jemand anderem die Rechte für das Team „{member.team.name}“.")
        # Lager eines Teams verwaltet das Team weiter.
        for membership in user.memberships.filter(warehouse__team=None).select_related("warehouse"):
            others = membership.warehouse.memberships.exclude(pk=membership.pk)
            if not others.exists():
                delete_warehouse(membership.warehouse)
            elif membership.role == Membership.Role.ADMIN and not others.filter(role=Membership.Role.ADMIN).exists():
                raise serializers.ValidationError(f"Gib zuerst jemand anderem die Rechte für „{membership.warehouse.name}“.")
        user.delete()
        return Response(status=204)


class RecoveryView(APIView):
    """Neuer Wiederherstellungscode, der alte gilt dann nicht mehr."""

    def post(self, request):
        if not request.user.check_password(str(request.data.get("password", ""))):
            raise serializers.ValidationError({"password": ["Das Passwort stimmt nicht."]})
        return Response({"recovery": request.user.new_recovery_code()})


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
        user.app_tokens.exclude(pk=request.auth.pk).delete()
        return Response(status=204)


class TwoFactorView(APIView):
    """Der zweite Faktor ist freiwillig. Einschalten und Ausschalten verlangen das Passwort."""

    def check_password(self, request):
        if not request.user.check_password(str(request.data.get("password", ""))):
            raise serializers.ValidationError({"password": ["Das Passwort stimmt nicht."]})

    def sign_out_other_apps(self, request):
        request.user.app_tokens.exclude(pk=request.auth.pk).delete()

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
    current = serializers.SerializerMethodField()

    class Meta:
        model = AppToken
        fields = ["id", "name", "current", "created_at", "last_used_at"]

    def get_current(self, token):
        return token == self.context["request"].auth


class TokenViewSet(mixins.ListModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet):
    serializer_class = TokenSerializer

    def get_queryset(self):
        return self.request.user.app_tokens.all()
