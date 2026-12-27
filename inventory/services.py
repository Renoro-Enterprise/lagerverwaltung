"""Alle Buchungsregeln. Web und Apps gehen ausschließlich hier durch."""

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Sum

from .models import Article, Booking, Device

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


def material_totals():
    """{Artikel-ID: Gesamtbestand} in zwei Abfragen."""
    totals = {}
    material = Booking.objects.filter(device=None).order_by()
    for field, sign in (("target", 1), ("source", -1)):
        rows = material.filter(**{f"{field}__isnull": False}).values_list("article")
        for article, amount in rows.annotate(Sum("quantity")):
            totals[article] = totals.get(article, 0) + sign * amount
    return totals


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
        need(target, "target", "Bitte einen Lagerplatz wählen.")
        need(status in ("", Status.IN_STOCK, Status.DEFECT), "status", "Dieser Status passt nicht zu einer Rückgabe.")
        giver = device.recipient
        device.status, device.location, device.recipient = status or Status.IN_STOCK, target, None
        return {"target": target, "recipient": giver, "status": device.status}
    if kind == Kind.MOVE:
        need(before, "device", "Das Gerät liegt auf keinem Lagerplatz.")
        need(target, "target", "Bitte einen Lagerplatz wählen.")
        need(target != before, "target", "Dort liegt das Gerät schon.")
        device.location = target
        return {"source": before, "target": target, "status": device.status}
    if kind == Kind.CORRECTION:
        need(device.status != Status.ISSUED, "device", "Bitte zuerst die Rückgabe buchen.")
        need(status in (Status.IN_STOCK, Status.DEFECT, Status.RETIRED), "status", "Bitte den neuen Status wählen.")
        place = None if status == Status.RETIRED else target or before
        need(place or status == Status.RETIRED, "target", "Bitte einen Lagerplatz wählen.")
        need((status, place) != (device.status, before), "status", "Das ändert nichts.")
        device.status, device.location = status, place
        return {"source": before, "target": place, "status": status}
    raise ValidationError({"kind": "Der Wareneingang eines Geräts entsteht beim Anlegen."})


def _book_material(article, kind, quantity, source, target, recipient):
    fields = {}
    if kind in (Kind.RECEIPT, Kind.RETURN, Kind.MOVE):
        need(target, "target", "Bitte einen Lagerplatz wählen.")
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
        need(bool(source) != bool(target), "target", "Bitte genau einen Lagerplatz wählen.")
        fields = {"source": source} if source else {"target": target}
    if fields.get("source"):
        available = stock_by_location(article).get(source.pk, 0)
        need(quantity <= available, "quantity", f"Dort liegen nur {available}.")
    return fields


@transaction.atomic
def create_device(*, user, **fields):
    """Legt ein Gerät an und bucht den Wareneingang gleich mit."""
    device = Device.objects.create(status=Status.IN_STOCK, **fields)
    Booking.objects.create(
        user=user, kind=Kind.RECEIPT, article=device.article, device=device,
        target=device.location, status=device.status,
    )
    return device
