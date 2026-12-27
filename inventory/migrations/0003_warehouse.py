import django.core.validators
import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models

import inventory.models

ROLES = [("admin", "Verwalten"), ("member", "Buchen"), ("viewer", "Nur ansehen")]


def warehouse(related):
    return models.ForeignKey(null=True, on_delete=django.db.models.deletion.CASCADE, related_name=related, to="inventory.warehouse")


class Migration(migrations.Migration):
    """Erster Schritt zu 2.0: Neue Tabellen und Felder kommen dazu. Danach ziehen die Daten um (0004), dann geht Altes weg (0005)."""

    dependencies = [
        ("inventory", "0002_recipient_booking_device_recipient"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="Warehouse",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=60, verbose_name="Name")),
                ("mode", models.CharField(choices=[("company", "Firma"), ("home", "Zuhause")], max_length=10, verbose_name="Modus")),
                ("use_places", models.BooleanField(default=True, verbose_name="Orte benutzen")),
                ("use_labels", models.BooleanField(default=True, verbose_name="Etiketten")),
                ("use_recipients", models.BooleanField(default=True, verbose_name="Ausgeben und verleihen")),
                ("use_history", models.BooleanField(default=True, verbose_name="Buchungen anzeigen")),
                ("number_prefix", models.CharField(blank=True, default="IT-", max_length=12, validators=[inventory.models.no_slash], verbose_name="Anfang der Inventarnummer")),
                ("number_digits", models.PositiveSmallIntegerField(default=4, verbose_name="Stellen der Inventarnummer")),
                ("warranty_days", models.PositiveSmallIntegerField(default=60, verbose_name="Garantie-Hinweis in Tagen")),
                ("categories", models.JSONField(blank=True, default=list, verbose_name="Kategorien")),
                ("fields", models.JSONField(blank=True, default=list, verbose_name="Eigene Felder")),
                ("created_at", models.DateTimeField(auto_now_add=True)),
            ],
            options={"ordering": ["name", "pk"]},
        ),
        migrations.CreateModel(
            name="Membership",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("role", models.CharField(choices=ROLES, default="member", max_length=10, verbose_name="Rechte")),
                ("user", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="memberships", to=settings.AUTH_USER_MODEL)),
                ("warehouse", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="memberships", to="inventory.warehouse")),
            ],
            options={"ordering": ["pk"]},
        ),
        migrations.AddConstraint("membership", models.UniqueConstraint(fields=("user", "warehouse"), name="membership_unique")),
        migrations.AddField("warehouse", "members", models.ManyToManyField(related_name="warehouses", through="inventory.Membership", to=settings.AUTH_USER_MODEL)),
        migrations.CreateModel(
            name="Invite",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("role", models.CharField(choices=ROLES, default="member", max_length=10)),
                ("digest", models.CharField(max_length=64, unique=True)),
                ("expires_at", models.DateTimeField()),
                ("warehouse", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="invites", to="inventory.warehouse")),
            ],
        ),
        migrations.CreateModel(
            name="Photo",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("image", models.BinaryField()),
                ("thumb", models.BinaryField()),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("article", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name="photos", to="inventory.article")),
                ("device", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name="photos", to="inventory.device")),
                ("warehouse", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="photos", to="inventory.warehouse")),
            ],
            options={"ordering": ["pk"]},
        ),
        migrations.AddField("location", "warehouse", warehouse("locations")),
        migrations.AddField("article", "warehouse", warehouse("articles")),
        migrations.AddField("device", "warehouse", warehouse("devices")),
        migrations.AddField("recipient", "warehouse", warehouse("recipients")),
        migrations.AddField("booking", "warehouse", warehouse("bookings")),
        migrations.RemoveConstraint("location", "location_unique"),
        migrations.RemoveConstraint("article", "article_name_unique"),
        migrations.RemoveConstraint("device", "device_inventory_number_unique"),
        migrations.RemoveConstraint("recipient", "recipient_unique"),
        migrations.AlterModelOptions("location", {"ordering": ["path"]}),
        migrations.AddField("location", "parent", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="children", to="inventory.location", verbose_name="Liegt in")),
        migrations.AddField("location", "kind", models.CharField(choices=[("site", "Standort"), ("room", "Raum"), ("shelf", "Regal"), ("compartment", "Fach"), ("box", "Kiste"), ("none", "Ohne Ort")], default="room", max_length=12, verbose_name="Art")),
        migrations.AddField("location", "name", models.CharField(default="", max_length=50, validators=[inventory.models.no_slash], verbose_name="Name"), preserve_default=False),
        migrations.AddField("location", "path", models.CharField(blank=True, editable=False, max_length=500)),
        migrations.AlterField("location", "room", models.CharField(blank=True, max_length=50)),
        migrations.AddField("booking", "source_label", models.CharField(blank=True, editable=False, max_length=500)),
        migrations.AddField("booking", "target_label", models.CharField(blank=True, editable=False, max_length=500)),
    ]
