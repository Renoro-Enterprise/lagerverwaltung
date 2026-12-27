from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import RegexValidator
from django.db import models
from django.db.models import Case, Exists, OuterRef, Value, When
from django.db.models.functions import Lower
from django.utils import timezone

no_slash = RegexValidator(r"/", "Schrägstriche sind hier nicht erlaubt.", inverse_match=True)
MAX_DEPTH = 8


class Role(models.TextChoices):
    ADMIN = "admin", "Verwalten"
    MEMBER = "member", "Buchen"
    VIEWER = "viewer", "Nur ansehen"


class Team(models.Model):
    """Leute, die sich Lager teilen. Wer im Team ist, kommt in jedes Lager des Teams."""

    name = models.CharField("Name", max_length=60)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name", "pk"]

    def __str__(self):
        return self.name


class TeamMember(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="team_memberships")
    team = models.ForeignKey(Team, on_delete=models.CASCADE, related_name="memberships")
    role = models.CharField("Rechte", max_length=10, choices=Role.choices, default=Role.MEMBER)

    class Meta:
        ordering = ["pk"]
        constraints = [models.UniqueConstraint(fields=["user", "team"], name="team_member_unique")]


class Warehouse(models.Model):
    """Ein Lager. Alles darin gehört nur seinen Mitgliedern und seinem Team."""

    class Mode(models.TextChoices):
        COMPANY = "company", "Firma"
        HOME = "home", "Zuhause"

    name = models.CharField("Name", max_length=60)
    mode = models.CharField("Modus", max_length=10, choices=Mode.choices)
    use_places = models.BooleanField("Orte benutzen", default=True)
    use_labels = models.BooleanField("Etiketten", default=True)
    use_recipients = models.BooleanField("Ausgeben und verleihen", default=True)
    use_history = models.BooleanField("Buchungen anzeigen", default=True)
    number_prefix = models.CharField("Anfang der Inventarnummer", max_length=12, default="IT-", blank=True, validators=[no_slash])
    number_digits = models.PositiveSmallIntegerField("Stellen der Inventarnummer", default=4)
    warranty_days = models.PositiveSmallIntegerField("Garantie-Hinweis in Tagen", default=60)
    categories = models.JSONField("Kategorien", default=list, blank=True)
    fields = models.JSONField("Eigene Felder", default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    team = models.ForeignKey(Team, on_delete=models.SET_NULL, null=True, blank=True, related_name="warehouses", verbose_name="Team")
    members = models.ManyToManyField(settings.AUTH_USER_MODEL, through="Membership", related_name="warehouses")

    class Meta:
        ordering = ["name", "pk"]

    def __str__(self):
        return self.name

    @classmethod
    def visible_to(cls, user):
        """Alle Lager, in die jemand darf. my_role sind die Rechte, bei zwei Wegen hinein gelten die besseren."""
        direct = Membership.objects.filter(warehouse=OuterRef("pk"), user=user)
        by_team = TeamMember.objects.filter(team=OuterRef("team"), user=user)
        best = Case(
            *(When(Exists(direct.filter(role=r)) | Exists(by_team.filter(role=r)), then=Value(r)) for r in Role.values),
            default=None, output_field=models.CharField(),
        )
        return cls.objects.annotate(my_role=best).filter(my_role__isnull=False).select_related("team")

    @property
    def is_home(self):
        return self.mode == self.Mode.HOME

    def default_place(self):
        """Zuhause darf man Orte weglassen. Dann liegt alles hier."""
        place, _ = Location.objects.get_or_create(warehouse=self, kind=Location.Kind.NONE, defaults={"name": "Ohne Ort"})
        return place


class Membership(models.Model):
    """Direkter Zugang zu einem Lager, unabhängig vom Team."""

    Role = Role

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="memberships")
    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="memberships")
    role = models.CharField("Rechte", max_length=10, choices=Role.choices, default=Role.MEMBER)

    class Meta:
        ordering = ["pk"]
        constraints = [models.UniqueConstraint(fields=["user", "warehouse"], name="membership_unique")]


class Invite(models.Model):
    """Einladung in ein Lager oder ein Team. Gilt einmal, gespeichert wird nur der Hash des Codes."""

    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, null=True, blank=True, related_name="invites")
    team = models.ForeignKey(Team, on_delete=models.CASCADE, null=True, blank=True, related_name="invites")
    role = models.CharField(max_length=10, choices=Membership.Role.choices, default=Membership.Role.MEMBER)
    digest = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()

    class Meta:
        constraints = [models.CheckConstraint(
            condition=models.Q(warehouse__isnull=True, team__isnull=False) | models.Q(warehouse__isnull=False, team__isnull=True),
            name="invite_one_target",
        )]

    @classmethod
    def find(cls, digest):
        return cls.objects.select_for_update().filter(digest=digest, expires_at__gt=timezone.now()).first()


class Location(models.Model):
    class Kind(models.TextChoices):
        SITE = "site", "Standort"
        ROOM = "room", "Raum"
        SHELF = "shelf", "Regal"
        COMPARTMENT = "compartment", "Fach"
        BOX = "box", "Kiste"
        NONE = "none", "Ohne Ort"

    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="locations")
    parent = models.ForeignKey("self", on_delete=models.PROTECT, null=True, blank=True, related_name="children", verbose_name="Liegt in")
    kind = models.CharField("Art", max_length=12, choices=Kind.choices, default=Kind.ROOM)
    name = models.CharField("Name", max_length=50, validators=[no_slash])
    # Der ganze Weg, zum Beispiel "Lager / Regal A / Fach 1". Entsteht aus den Namen.
    path = models.CharField(max_length=500, blank=True, editable=False)

    class Meta:
        ordering = ["path"]
        constraints = [
            models.UniqueConstraint(
                "warehouse", Lower("path"), name="location_unique",
                violation_error_message="Diesen Ort gibt es hier schon.",
            )
        ]

    def __str__(self):
        return self.path

    def ancestors(self):
        place, seen = self.parent, []
        while place and place not in seen:
            seen.append(place)
            place = place.parent
        return seen

    def clean(self):
        above = self.ancestors()
        if self.parent and self.parent.warehouse_id != self.warehouse_id:
            raise ValidationError({"parent": "Diesen Ort gibt es nicht."})
        if self.pk and self in above:
            raise ValidationError({"parent": "Ein Ort kann nicht in sich selbst liegen."})
        if len(above) >= MAX_DEPTH:
            raise ValidationError({"parent": f"Mehr als {MAX_DEPTH} Ebenen gehen nicht."})
        self.set_path()

    def set_path(self):
        self.path = f"{self.parent.path} / {self.name}" if self.parent else self.name

    def save(self, *args, **kwargs):
        self.set_path()
        super().save(*args, **kwargs)
        for child in self.children.all():
            child.parent = self
            if child.path != f"{self.path} / {child.name}":
                child.save()


class Article(models.Model):
    class Kind(models.TextChoices):
        DEVICE = "device", "Gerät"
        MATERIAL = "material", "Verbrauchsmaterial"

    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="articles")
    name = models.CharField("Name", max_length=120)
    category = models.CharField("Kategorie", max_length=60, blank=True)
    kind = models.CharField("Art", max_length=10, choices=Kind.choices, default=Kind.DEVICE)
    min_stock = models.PositiveIntegerField("Mindestbestand", default=0)
    note = models.TextField("Notiz", max_length=2000, blank=True)
    extra = models.JSONField("Eigene Felder", default=dict, blank=True)
    # Technische Daten in ihrer Reihenfolge, zum Beispiel {"label": "Speicher", "value": "16 GB"}
    specs = models.JSONField("Technische Daten", default=list, blank=True)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                "warehouse", Lower("name"), name="article_name_unique",
                violation_error_message="Einen Eintrag mit diesem Namen gibt es schon.",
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
        PERSON = "person", "Person"

    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="recipients")
    kind = models.CharField("Typ", max_length=10, choices=Kind.choices, default=Kind.EMPLOYEE)
    name = models.CharField("Name", max_length=120)

    class Meta:
        ordering = ["name"]
        constraints = [
            models.UniqueConstraint(
                "warehouse", "kind", Lower("name"), name="recipient_unique",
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

    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="devices")
    article = models.ForeignKey(
        Article, on_delete=models.PROTECT, related_name="devices",
        verbose_name="Artikel", limit_choices_to={"kind": Article.Kind.DEVICE},
    )
    inventory_number = models.CharField("Inventarnummer", max_length=40, validators=[no_slash])
    serial_number = models.CharField("Seriennummer", max_length=80, blank=True)
    status = models.CharField("Status", max_length=10, choices=Status.choices, default=Status.IN_STOCK)
    location = models.ForeignKey(
        Location, on_delete=models.PROTECT, null=True, blank=True,
        related_name="devices", verbose_name="Ort",
    )
    recipient = models.ForeignKey(
        Recipient, on_delete=models.PROTECT, null=True, blank=True,
        related_name="devices", verbose_name="Empfänger",
    )
    purchased_on = models.DateField("Kaufdatum", null=True, blank=True)
    warranty_until = models.DateField("Garantie bis", null=True, blank=True)
    note = models.TextField("Notiz", max_length=2000, blank=True)
    extra = models.JSONField("Eigene Felder", default=dict, blank=True)

    class Meta:
        ordering = ["inventory_number"]
        constraints = [
            models.UniqueConstraint(
                "warehouse", Lower("inventory_number"), name="device_inventory_number_unique",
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


class Photo(models.Model):
    """Fotos liegen in der Datenbank, damit eine einzige Sicherung alles enthält."""

    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="photos")
    article = models.ForeignKey(Article, on_delete=models.CASCADE, null=True, blank=True, related_name="photos")
    device = models.ForeignKey(Device, on_delete=models.CASCADE, null=True, blank=True, related_name="photos")
    image = models.BinaryField()
    thumb = models.BinaryField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["pk"]


class Product(models.Model):
    """Was die Produktdatenbank zu einer Modellnummer oder einem Barcode weiß. text ist leer, wenn sie nichts kennt."""

    code = models.CharField(max_length=80, unique=True)
    brand = models.CharField(max_length=60, blank=True)
    model = models.CharField(max_length=80, blank=True)
    text = models.TextField(blank=True)
    created_at = models.DateTimeField(default=timezone.now)


class Booking(models.Model):
    """Eine Bewegung. Wird nie geändert oder gelöscht, Fehler behebt eine Gegenbuchung."""

    class Kind(models.TextChoices):
        RECEIPT = "receipt", "Wareneingang"
        ISSUE = "issue", "Ausgabe"
        RETURN = "return", "Rückgabe"
        MOVE = "move", "Umlagerung"
        CORRECTION = "correction", "Korrektur"

    warehouse = models.ForeignKey(Warehouse, on_delete=models.CASCADE, related_name="bookings")
    created_at = models.DateTimeField(auto_now_add=True)
    # Leer, wenn das Konto gelöscht wurde.
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="bookings")
    kind = models.CharField(max_length=10, choices=Kind.choices)
    article = models.ForeignKey(Article, on_delete=models.PROTECT, related_name="bookings")
    device = models.ForeignKey(Device, on_delete=models.PROTECT, null=True, blank=True, related_name="bookings")
    quantity = models.PositiveIntegerField(default=1)
    # Ein leerer Ort darf gelöscht werden. Sein Name bleibt in der Buchung stehen.
    source = models.ForeignKey(Location, on_delete=models.SET_NULL, null=True, blank=True, related_name="outgoing")
    target = models.ForeignKey(Location, on_delete=models.SET_NULL, null=True, blank=True, related_name="incoming")
    source_label = models.CharField(max_length=500, blank=True, editable=False)
    target_label = models.CharField(max_length=500, blank=True, editable=False)
    recipient = models.ForeignKey(Recipient, on_delete=models.PROTECT, null=True, blank=True, related_name="bookings")
    status = models.CharField(max_length=10, choices=Device.Status.choices, blank=True)
    note = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]

    def save(self, *args, **kwargs):
        if self.pk:
            raise ValidationError("Buchungen können nicht geändert werden.")
        self.warehouse_id = self.article.warehouse_id
        self.source_label = self.source.path if self.source else ""
        self.target_label = self.target.path if self.target else ""
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError("Buchungen können nicht gelöscht werden.")
