import django.db.models.deletion
import django.db.models.functions.text
from django.conf import settings
from django.db import migrations, models

Lower = django.db.models.functions.text.Lower


def warehouse(related):
    return models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name=related, to="inventory.warehouse")


class Migration(migrations.Migration):
    """Letzter Schritt zu 2.0: Alte Spalten gehen weg, die neuen werden Pflicht."""

    dependencies = [
        ("inventory", "0004_move_data"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.RemoveField("location", "room"),
        migrations.RemoveField("location", "shelf"),
        migrations.RemoveField("location", "compartment"),
        migrations.AlterField("location", "warehouse", warehouse("locations")),
        migrations.AlterField("article", "warehouse", warehouse("articles")),
        migrations.AlterField("device", "warehouse", warehouse("devices")),
        migrations.AlterField("recipient", "warehouse", warehouse("recipients")),
        migrations.AlterField("booking", "warehouse", warehouse("bookings")),
        migrations.AddConstraint("location", models.UniqueConstraint(models.F("warehouse"), Lower("path"), name="location_unique", violation_error_message="Diesen Ort gibt es hier schon.")),
        migrations.AddConstraint("article", models.UniqueConstraint(models.F("warehouse"), Lower("name"), name="article_name_unique", violation_error_message="Einen Eintrag mit diesem Namen gibt es schon.")),
        migrations.AddConstraint("device", models.UniqueConstraint(models.F("warehouse"), Lower("inventory_number"), name="device_inventory_number_unique", violation_error_message="Diese Inventarnummer ist schon vergeben.")),
        migrations.AddConstraint("recipient", models.UniqueConstraint(models.F("warehouse"), models.F("kind"), Lower("name"), name="recipient_unique", violation_error_message="Diesen Empfänger gibt es schon.")),
    ]
