import hashlib
import secrets
from datetime import timedelta

from django.contrib.auth.models import AbstractUser, UserManager as DjangoUserManager
from django.db import models
from django.utils import timezone

from . import codes


class UserManager(DjangoUserManager):
    def create_superuser(self, username, email=None, password=None, **extra):
        extra["role"] = User.Role.ADMIN
        return super().create_superuser(username, email, password, **extra)


class User(AbstractUser):
    class Role(models.TextChoices):
        """Betrifft nur den Server. Wer ein Lager verwaltet, steht in inventory.Membership."""

        ADMIN = "admin", "Server-Admin"
        TECHNICIAN = "technician", "Benutzer"

    role = models.CharField("Rolle", max_length=20, choices=Role.choices, default=Role.TECHNICIAN)
    # Hash des Wiederherstellungscodes. Er ersetzt die E-Mail, die wir gar nicht erst erheben.
    recovery = models.CharField(max_length=64, blank=True)

    objects = UserManager()

    @property
    def is_admin_role(self):
        return self.role == self.Role.ADMIN

    def new_recovery_code(self):
        code = codes.new(6)
        self.recovery = codes.digest(code)
        self.save(update_fields=["recovery"])
        return code

    def save(self, *args, **kwargs):
        # Die Rolle ist die einzige Quelle für die Rechte in der Verwaltung.
        self.is_staff = self.is_superuser = self.is_admin_role
        if kwargs.get("update_fields") is not None and "role" in kwargs["update_fields"]:
            kwargs["update_fields"] = {*kwargs["update_fields"], "is_staff", "is_superuser"}
        super().save(*args, **kwargs)


class AppToken(models.Model):
    """Anmeldung einer App. Gespeichert wird nur der Hash, nie das Token selbst."""

    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="app_tokens")
    name = models.CharField("Gerät", max_length=100)
    digest = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-last_used_at"]

    @staticmethod
    def hash(raw):
        return hashlib.sha256(raw.encode()).hexdigest()

    @classmethod
    def issue(cls, user, name):
        raw = secrets.token_urlsafe(32)
        cls.objects.create(user=user, name=name[:100] or "App", digest=cls.hash(raw))
        return raw


class PairCode(models.Model):
    """Verknüpft eine zweite App ohne Passwort. Gilt fünf Minuten und nur einmal."""

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="pair_code")
    digest = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()

    @classmethod
    def issue(cls, user):
        code = codes.new(3)
        cls.objects.update_or_create(
            user=user, defaults={"digest": codes.digest(code), "expires_at": timezone.now() + timedelta(minutes=5)}
        )
        return code

    @classmethod
    def claim(cls, code):
        """Nur der erste Aufruf löscht den Code und bekommt den Benutzer."""
        found = cls.objects.select_related("user").filter(digest=codes.digest(code), expires_at__gt=timezone.now()).first()
        if not found or not cls.objects.filter(pk=found.pk, digest=found.digest).delete()[0]:
            return None
        return found.user if found.user.is_active else None
