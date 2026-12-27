from django.db import migrations
from django.db.migrations.exceptions import IrreversibleError
from django.db.models import OuterRef, Subquery


def clean(name):
    return name.replace("/", "-")


def forward(apps, schema_editor):
    """Der bisherige Bestand wird ein Firmenlager, alle bisherigen Benutzer sind darin Mitglied."""
    get = lambda name: apps.get_model("inventory", name)
    User = apps.get_model("accounts", "User")
    Location, Booking = get("Location"), get("Booking")
    if not User.objects.exists() and not Location.objects.exists() and not get("Article").objects.exists():
        return
    warehouse = get("Warehouse").objects.create(name="Lager", mode="company")
    for user in User.objects.all():
        role = "admin" if user.role == "admin" else "member"
        get("Membership").objects.create(user=user, warehouse=warehouse, role=role)
    for name in ("Location", "Article", "Device", "Recipient", "Booking"):
        get(name).objects.update(warehouse=warehouse)

    # Aus Raum, Regal und Fach in einer Zeile wird ein Baum. Die alte Zeile bleibt das unterste Glied,
    # denn auf sie zeigen Geräte und Buchungen. Kurze Wege zuerst, damit vorhandene Eltern gefunden werden.
    known = {}
    rows = sorted(Location.objects.all(), key=lambda p: (bool(p.shelf) + bool(p.compartment), p.pk))
    for row in rows:
        steps = [("room", clean(row.room))]
        if row.shelf:
            steps.append(("shelf", clean(row.shelf)))
        if row.compartment:
            steps.append(("compartment", clean(row.compartment)))
        parent = None
        for kind, name in steps[:-1]:
            path = f"{parent.path} / {name}" if parent else name
            if path.lower() not in known:
                known[path.lower()] = Location.objects.create(warehouse=warehouse, parent=parent, kind=kind, name=name, path=path)
            parent = known[path.lower()]
        row.parent = parent
        row.kind, row.name = steps[-1]
        row.path = f"{parent.path} / {row.name}" if parent else row.name
        number = 2
        while row.path.lower() in known:  # nur nötig, wenn das Ersetzen von Schrägstrichen Namen gleich macht
            row.name = f"{steps[-1][1][:44]} ({number})"
            row.path = f"{parent.path} / {row.name}" if parent else row.name
            number += 1
        known[row.path.lower()] = row
        row.save()

    label = lambda field: Subquery(Location.objects.filter(pk=OuterRef(field)).values("path")[:1])
    for side in ("source", "target"):
        Booking.objects.filter(**{f"{side}__isnull": False}).update(**{f"{side}_label": label(side)})


def backward(apps, schema_editor):
    if apps.get_model("inventory", "Warehouse").objects.exists():
        raise IrreversibleError("Zurück zu 1.3 geht nur mit einer Sicherung.")


class Migration(migrations.Migration):
    dependencies = [("inventory", "0003_warehouse"), ("accounts", "0002_apptoken")]
    operations = [migrations.RunPython(forward, backward)]
