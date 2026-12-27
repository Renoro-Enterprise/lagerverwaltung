import hashlib
import secrets

from django.contrib.auth.models import AbstractUser, UserManager as DjangoUserManager
from django.db import models


class UserManager(DjangoUserManager):
    def create_superuser(self, username, email=None, password=None, **extra):
        extra["role"] = User.Role.ADMIN
        return super().create_superuser(username, email, password, **extra)


class User(AbstractUser):
    class Role(models.TextChoices):
        ADMIN = "admin", "Admin"
        TECHNICIAN = "technician", "Techniker"

    role = models.CharField("Rolle", max_length=20, choices=Role.choices, default=Role.TECHNICIAN)

    objects = UserManager()

    @property
    def is_admin_role(self):
        return self.role == self.Role.ADMIN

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
