from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models.functions import Lower


class Location(models.Model):
    room = models.CharField("Raum", max_length=50)
    shelf = models.CharField("Regal", max_length=50, blank=True)
    compartment = models.CharField("Fach", max_length=50, blank=True)

    class Meta:
        ordering = ["room", "shelf", "compartment"]
        constraints = [
            models.UniqueConstraint(
                Lower("room"), Lower("shelf"), Lower("compartment"),
                name="location_unique",
                violation_error_message="Diesen Lagerplatz gibt es schon.",
            )
        ]

    @property
    def label(self):
        return " / ".join(p for p in (self.room, self.shelf, self.compartment) if p)

    def __str__(self):
        return self.label


class Article(models.Model):
    class Kind(models.TextChoices):
        DEVICE = "device", "Gerät"
        MATERIAL = "material", "Verbrauchsmaterial"

    name = models.CharField("Name", max_length=120)
    category = models.CharField("Kategorie", max_length=60, blank=True)
    kind = models.CharField("Art", max_length=10, choices=Kind.choices, default=Kind.DEVICE)
    min_stock = models.PositiveIntegerField("Mindestbestand", default=0)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                Lower("name"), name="article_name_unique",
                violation_error_message="Einen Artikel mit diesem Namen gibt es schon.",
            )
        ]

    def __str__(self):
        return self.name

    def clean(self):
        if self.pk and self.kind != self.Kind.DEVICE and self.devices.exists():
            raise ValidationError({"kind": "Zu diesem Artikel gibt es schon Geräte."})
        if self.pk and self.kind != self.Kind.MATERIAL and self.bookings.filter(device=None).exists():
            raise ValidationError({"kind": "Zu diesem Artikel gibt es schon Mengenbuchungen."})


class Recipient(models.Model):
    class Kind(models.TextChoices):
        EMPLOYEE = "employee", "Mitarbeiter"
        CUSTOMER = "customer", "Kunde"
        PROJECT = "project", "Projekt"

    kind = models.CharField("Typ", max_length=10, choices=Kind.choices, default=Kind.EMPLOYEE)
    name = models.CharField("Name", max_length=120)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                "kind", Lower("name"), name="recipient_unique",
                violation_error_message="Diesen Empfänger gibt es schon.",
            )
        ]

    def __str__(self):
        return self.name


class Device(models.Model):
    class Status(models.TextChoices):
        IN_STOCK = "in_stock", "auf Lager"
        ISSUED = "issued", "ausgegeben"
        DEFECT = "defect", "defekt"
        RETIRED = "retired", "ausgemustert"

    article = models.ForeignKey(
        Article, on_delete=models.PROTECT, related_name="devices",
        verbose_name="Artikel", limit_choices_to={"kind": Article.Kind.DEVICE},
    )
    inventory_number = models.CharField("Inventarnummer", max_length=40)
    serial_number = models.CharField("Seriennummer", max_length=80, blank=True)
    status = models.CharField("Status", max_length=10, choices=Status.choices, default=Status.IN_STOCK)
    location = models.ForeignKey(
        Location, on_delete=models.PROTECT, null=True, blank=True,
        related_name="devices", verbose_name="Lagerplatz",
    )
    recipient = models.ForeignKey(
        Recipient, on_delete=models.PROTECT, null=True, blank=True,
        related_name="devices", verbose_name="Empfänger",
    )
    purchased_on = models.DateField("Kaufdatum", null=True, blank=True)
    warranty_until = models.DateField("Garantie bis", null=True, blank=True)

    class Meta:
        ordering = ["inventory_number"]
        constraints = [
            models.UniqueConstraint(
                Lower("inventory_number"), name="device_inventory_number_unique",
                violation_error_message="Diese Inventarnummer ist schon vergeben.",
            ),
            models.UniqueConstraint(
                "article", Lower("serial_number"), name="device_serial_unique",
                condition=~models.Q(serial_number=""),
                violation_error_message="Diese Seriennummer gibt es bei diesem Artikel schon.",
            ),
        ]

    def __str__(self):
        return f"{self.inventory_number} · {self.article}"



class Booking(models.Model):
    """Eine Bewegung. Wird nie geändert oder gelöscht, Fehler behebt eine Gegenbuchung."""

    class Kind(models.TextChoices):
        RECEIPT = "receipt", "Wareneingang"
        ISSUE = "issue", "Ausgabe"
        RETURN = "return", "Rückgabe"
        MOVE = "move", "Umlagerung"
        CORRECTION = "correction", "Korrektur"

    created_at = models.DateTimeField(auto_now_add=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="bookings")
    kind = models.CharField(max_length=10, choices=Kind.choices)
    article = models.ForeignKey(Article, on_delete=models.PROTECT, related_name="bookings")
    device = models.ForeignKey(Device, on_delete=models.PROTECT, null=True, blank=True, related_name="bookings")
    quantity = models.PositiveIntegerField(default=1)
    source = models.ForeignKey(Location, on_delete=models.PROTECT, null=True, blank=True, related_name="outgoing")
    target = models.ForeignKey(Location, on_delete=models.PROTECT, null=True, blank=True, related_name="incoming")
    recipient = models.ForeignKey(Recipient, on_delete=models.PROTECT, null=True, blank=True, related_name="bookings")
    status = models.CharField(max_length=10, choices=Device.Status.choices, blank=True)
    note = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]

    def save(self, *args, **kwargs):
        if self.pk:
            raise ValidationError("Buchungen können nicht geändert werden.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError("Buchungen können nicht gelöscht werden.")
