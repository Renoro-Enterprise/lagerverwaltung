"""Alle Buchungsregeln. Web und Apps gehen ausschließlich hier durch."""

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Sum

from .models import Article, Booking, Device, Photo, Role

Kind = Booking.Kind
Status = Device.Status


def stock_by_location(article):
    """{Lagerplatz-ID: Menge}, nur Plätze mit Bestand."""
    stock = {}
    for field, sign in (("target", 1), ("source", -1)):
        rows = article.bookings.filter(**{f"{field}__isnull": False}).order_by().values_list(field)
        for place, amount in rows.annotate(Sum("quantity")):
            stock[place] = stock.get(place, 0) + sign * amount
    return {place: amount for place, amount in stock.items() if amount}


def stock_table(warehouse):
    """{Artikel-ID: {Lagerplatz-ID: Menge}} für alles Verbrauchsmaterial, in zwei Abfragen."""
    table = {}
    material = Booking.objects.filter(warehouse=warehouse, device=None).order_by()
    for field, sign in (("target", 1), ("source", -1)):
        rows = material.filter(**{f"{field}__isnull": False}).values_list("article", field)
        for article, place, amount in rows.annotate(Sum("quantity")):
            places = table.setdefault(article, {})
            places[place] = places.get(place, 0) + sign * amount
    return {article: {p: n for p, n in places.items() if n} for article, places in table.items()}


def lent_table(warehouse, **only):
    """{Artikel-ID: {(Empfänger-ID, Name): Menge}}, was gerade draußen ist."""
    table = {}
    material = Booking.objects.filter(warehouse=warehouse, device=None, recipient__isnull=False, **only).order_by()
    for kind, sign in ((Kind.ISSUE, 1), (Kind.RETURN, -1)):
        rows = material.filter(kind=kind).values_list("article", "recipient", "recipient__name")
        for article, person, name, amount in rows.annotate(Sum("quantity")):
            people = table.setdefault(article, {})
            people[person, name] = people.get((person, name), 0) + sign * amount
    return {article: {p: n for p, n in people.items() if n > 0} for article, people in table.items()}


def need(condition, field, message):
    if not condition:
        raise ValidationError({field: message})


@transaction.atomic
def book(*, user, kind, article=None, device=None, quantity=1, source=None, target=None,
         recipient=None, status="", note=""):
    if device:
        device = Device.objects.select_for_update(of=("self",)).select_related("article").get(pk=device.pk)
        fields = _book_device(device, kind, target, recipient, status)
        article, quantity = device.article, 1
        device.save()
    else:
        need(article, "article", "Bitte ein Gerät oder einen Artikel wählen.")
        # Die Sperre auf dem Artikel verhindert, dass zwei Ausgaben denselben Bestand verbrauchen.
        article = Article.objects.select_for_update().get(pk=article.pk)
        need(article.kind == Article.Kind.MATERIAL, "article", "Geräte werden einzeln gebucht.")
        need(quantity and quantity > 0, "quantity", "Die Menge muss größer als 0 sein.")
        fields = _book_material(article, kind, quantity, source, target, recipient)
    return Booking.objects.create(
        user=user, kind=kind, article=article, device=device, quantity=quantity, note=note, **fields
    )


def _book_device(device, kind, target, recipient, status):
    before = device.location
    if kind == Kind.ISSUE:
        need(device.status == Status.IN_STOCK, "device", f"Das Gerät ist {device.get_status_display()}.")
        need(recipient, "recipient", "Bitte einen Empfänger wählen.")
        device.status, device.location, device.recipient = Status.ISSUED, None, recipient
        return {"source": before, "recipient": recipient, "status": Status.ISSUED}
    if kind == Kind.RETURN:
        need(device.status == Status.ISSUED, "device", "Das Gerät ist nicht ausgegeben.")
        need(target, "target", "Bitte einen Ort wählen.")
        need(status in ("", Status.IN_STOCK, Status.DEFECT), "status", "Dieser Status passt nicht zu einer Rückgabe.")
        giver = device.recipient
        device.status, device.location, device.recipient = status or Status.IN_STOCK, target, None
        return {"target": target, "recipient": giver, "status": device.status}
    if kind == Kind.MOVE:
        need(before, "device", "Das Gerät liegt an keinem Ort.")
        need(target, "target", "Bitte einen Ort wählen.")
        need(target != before, "target", "Dort liegt das Gerät schon.")
        device.location = target
        return {"source": before, "target": target, "status": device.status}
    if kind == Kind.CORRECTION:
        need(device.status != Status.ISSUED, "device", "Bitte zuerst die Rückgabe buchen.")
        need(status in (Status.IN_STOCK, Status.DEFECT, Status.RETIRED), "status", "Bitte den neuen Status wählen.")
        place = None if status == Status.RETIRED else target or before
        need(place or status == Status.RETIRED, "target", "Bitte einen Ort wählen.")
        need((status, place) != (device.status, before), "status", "Das ändert nichts.")
        device.status, device.location = status, place
        return {"source": before, "target": place, "status": status}
    raise ValidationError({"kind": "Der Wareneingang eines Geräts entsteht beim Anlegen."})


def _book_material(article, kind, quantity, source, target, recipient):
    fields = {}
    if kind in (Kind.RECEIPT, Kind.RETURN, Kind.MOVE):
        need(target, "target", "Bitte einen Ort wählen.")
        fields["target"] = target
    if kind in (Kind.ISSUE, Kind.MOVE):
        need(source, "source", "Bitte wählen, woher das Material kommt.")
        fields["source"] = source
    if kind in (Kind.ISSUE, Kind.RETURN):
        need(recipient, "recipient", "Bitte einen Empfänger wählen.")
        fields["recipient"] = recipient
    if kind == Kind.MOVE:
        need(source != target, "target", "Quelle und Ziel sind gleich.")
    if kind == Kind.CORRECTION:
        need(bool(source) != bool(target), "target", "Bitte genau einen Ort wählen.")
        fields = {"source": source} if source else {"target": target}
    if fields.get("source"):
        available = stock_by_location(article).get(source.pk, 0)
        need(quantity <= available, "quantity", f"Dort liegen nur {available}.")
    return fields


@transaction.atomic
def create_device(*, user, **fields):
    """Legt ein Gerät an und bucht den Wareneingang gleich mit."""
    device = Device.objects.create(status=Status.IN_STOCK, warehouse=fields["article"].warehouse, **fields)
    Booking.objects.create(
        user=user, kind=Kind.RECEIPT, article=device.article, device=device,
        target=device.location, status=device.status,
    )
    return device


@transaction.atomic
def arrange(*, user, article, quantity=None, location=None):
    """Zuhause ändert man Menge und Ort einfach im Eintrag. Die passenden Buchungen entstehen hier."""
    article = Article.objects.select_for_update().get(pk=article.pk)
    stock = stock_by_location(article)
    places = article.warehouse.locations.in_bulk(stock)
    if location and stock:
        for pk, amount in stock.items():
            if pk != location.pk:
                book(user=user, kind=Kind.MOVE, article=article, quantity=amount, source=places[pk], target=location)
        stock, places = {location.pk: sum(stock.values())}, {location.pk: location}
    if quantity is None:
        return
    change = quantity - sum(stock.values())
    if change > 0:
        target = location or next(iter(places.values()), None) or article.warehouse.default_place()
        kind = Kind.CORRECTION if article.bookings.exists() else Kind.RECEIPT
        book(user=user, kind=kind, article=article, quantity=change, target=target)
    for pk, amount in stock.items():
        if change < 0:
            less = min(amount, -change)
            book(user=user, kind=Kind.CORRECTION, article=article, quantity=less, source=places[pk])
            change += less


@transaction.atomic
def delete_article(article):
    """Zuhause verschwindet ein Eintrag samt Verlauf. In der Firma geht das nur ohne Buchungen."""
    article = Article.objects.select_for_update().get(pk=article.pk)
    if not article.warehouse.is_home and (article.bookings.exists() or article.devices.exists()):
        raise ValidationError("Zu diesem Artikel gibt es Buchungen, deshalb bleibt er erhalten.")
    article.bookings.all().delete()
    article.delete()


@transaction.atomic
def delete_place(place):
    if place.children.exists():
        raise ValidationError("Darin liegen noch andere Orte.")
    if place.devices.exists() or any(place.pk in stock for stock in stock_table(place.warehouse).values()):
        raise ValidationError("Dort liegt noch etwas.")
    place.delete()


@transaction.atomic
def keep_managed(warehouse, user):
    """Ohne Team braucht ein Lager jemanden, der es verwaltet. Fehlt so jemand, übernimmt es user."""
    if not warehouse.memberships.filter(role=Role.ADMIN).exists():
        warehouse.memberships.update_or_create(user=user, defaults={"role": Role.ADMIN})


def delete_team(team, user):
    """Die Lager bleiben bestehen und gehen an ihre direkten Mitglieder zurück."""
    for warehouse in team.warehouses.all():
        keep_managed(warehouse, user)
    team.delete()


def delete_warehouse(warehouse):
    """Die Reihenfolge folgt den Verweisen, von außen nach innen."""
    Booking.objects.filter(warehouse=warehouse).delete()
    Photo.objects.filter(warehouse=warehouse).delete()
    warehouse.devices.all().delete()
    warehouse.articles.all().delete()
    warehouse.recipients.all().delete()
    while warehouse.locations.exists():
        warehouse.locations.filter(children=None).delete()
    warehouse.delete()


def next_number(warehouse):
    """Die nächste freie Inventarnummer nach dem Muster des Lagers."""
    prefix = warehouse.number_prefix
    used = warehouse.devices.filter(inventory_number__istartswith=prefix).values_list("inventory_number", flat=True)
    numbers = [int(rest) for rest in (n[len(prefix):] for n in used) if rest.isascii() and rest.isdigit() and len(rest) < 12]
    return f"{prefix}{max(numbers, default=0) + 1:0{warehouse.number_digits}d}"
