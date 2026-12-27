from datetime import timedelta

from django.core.exceptions import ValidationError
from django.test import TestCase
from django.utils import timezone

from accounts.models import User

from .models import Article, Booking, Device, Location, Recipient


class InventoryTests(TestCase):
    def setUp(self):
        self.client.force_login(User.objects.create_user("techniker", password="x"))
        self.laptop = Article.objects.create(name="ThinkPad T14", category="Laptop", min_stock=1)
        self.cable = Article.objects.create(name="Patchkabel", kind="material", min_stock=10)
        self.a1 = Location.objects.create(room="Lager", shelf="A", compartment="1")
        self.a2 = Location.objects.create(room="Lager", shelf="A", compartment="2")
        self.anna = Recipient.objects.create(name="Anna")

    def post(self, path, **data):
        return self.client.post(f"/api/{path}/", data, content_type="application/json")

    def patch(self, path, **data):
        return self.client.patch(f"/api/{path}/", data, content_type="application/json")

    def device(self, number="INV-1", **changes):
        data = {"article": self.laptop.pk, "inventory_number": number, "location": self.a1.pk, **changes}
        return self.post("devices", **data)

    def book(self, kind, **data):
        return self.post("bookings", kind=kind, **data)

    def rejected(self, answer, field, text=""):
        self.assertEqual(answer.status_code, 400, answer.content)
        self.assertIn(field, answer.json())
        self.assertIn(text, str(answer.json()[field]))

    def test_new_device_gets_a_receipt_booking(self):
        self.assertEqual(self.device().status_code, 201)
        booking = Booking.objects.get()
        self.assertEqual((booking.kind, booking.target), ("receipt", self.a1))

    def test_empty_places_stay_empty(self):
        self.device()
        booking = self.client.get("/api/bookings/").json()["results"][0]
        self.assertEqual((booking["source_label"], booking["target_label"]), ("", "Lager / A / 1"))

    def test_device_rules(self):
        self.device(serial_number="SN-1")
        self.rejected(self.device("inv-1"), "__all__", "Inventarnummer")
        self.rejected(self.device("INV-2", serial_number="sn-1"), "__all__", "Seriennummer")
        self.rejected(self.device("INV-2", location=None), "location")
        self.rejected(self.device("INV-2", article=self.cable.pk), "article")
        self.rejected(self.patch(f"articles/{self.laptop.pk}", kind="material"), "kind")
        self.rejected(self.post("locations", room="lager", shelf="a", compartment="1"), "__all__")

    def test_editing_cannot_move_a_device(self):
        pk = self.device().json()["id"]
        answer = self.patch(f"devices/{pk}", serial_number="NEU", location=self.a2.pk, status="retired")
        self.assertEqual(answer.status_code, 200, answer.content)
        device = Device.objects.get()
        self.assertEqual((device.serial_number, device.location, device.status), ("NEU", self.a1, "in_stock"))

    def test_device_life(self):
        pk = self.device().json()["id"]
        self.rejected(self.book("return", device=pk, target=self.a1.pk), "device")
        self.rejected(self.book("issue", device=pk), "recipient")
        self.assertEqual(self.book("issue", device=pk, recipient=self.anna.pk).status_code, 201)
        device = Device.objects.get()
        self.assertEqual((device.status, device.location, device.recipient), ("issued", None, self.anna))
        self.rejected(self.book("issue", device=pk, recipient=self.anna.pk), "device", "ausgegeben")
        self.rejected(self.book("correction", device=pk, status="retired"), "device")
        self.assertEqual(self.book("return", device=pk, target=self.a2.pk, status="defect").status_code, 201)
        device.refresh_from_db()
        self.assertEqual((device.status, device.location, device.recipient), ("defect", self.a2, None))
        self.assertEqual(self.book("move", device=pk, target=self.a1.pk).status_code, 201)
        self.rejected(self.book("move", device=pk, target=self.a1.pk), "target")
        self.assertEqual(self.book("correction", device=pk, status="retired").status_code, 201)
        device.refresh_from_db()
        self.assertEqual((device.status, device.location), ("retired", None))
        history = self.client.get("/api/bookings/", {"device": pk}).json()
        self.assertEqual([b["kind"] for b in history["results"]], ["correction", "move", "return", "issue", "receipt"])

    def test_material_never_goes_negative(self):
        cable, a1, a2 = self.cable.pk, self.a1.pk, self.a2.pk
        self.assertEqual(self.book("receipt", article=cable, quantity=20, target=a1).status_code, 201)
        self.assertEqual(self.book("move", article=cable, quantity=5, source=a1, target=a2).status_code, 201)
        self.rejected(self.book("issue", article=cable, quantity=16, source=a1, recipient=self.anna.pk), "quantity", "15")
        self.assertEqual(self.book("issue", article=cable, quantity=15, source=a1, recipient=self.anna.pk).status_code, 201)
        self.assertEqual(self.book("return", article=cable, quantity=2, target=a2, recipient=self.anna.pk).status_code, 201)
        self.assertEqual(self.book("correction", article=cable, quantity=1, source=a2).status_code, 201)
        self.rejected(self.book("correction", article=cable, quantity=1), "target")
        self.rejected(self.book("receipt", article=cable, quantity=0, target=a1), "quantity")
        self.rejected(self.book("receipt", article=self.laptop.pk, quantity=1, target=a1), "article")
        data = self.client.get(f"/api/articles/{cable}/").json()
        self.assertEqual((data["stock"], [(p["label"], p["quantity"]) for p in data["places"]]), (6, [("Lager / A / 2", 6)]))
        self.rejected(self.patch(f"articles/{cable}", kind="device"), "kind")

    def test_bookings_are_permanent(self):
        self.device()
        booking = Booking.objects.get()
        for change in (booking.save, booking.delete):
            self.assertRaises(ValidationError, change)
        for method in (self.client.delete, self.client.put, self.client.patch):
            self.assertIn(method(f"/api/bookings/{booking.pk}/").status_code, (404, 405))

    def test_search_filter_and_lookup(self):
        self.device(serial_number="SN-ABC")
        find = lambda **query: self.client.get("/api/devices/", query).json()["count"]
        self.assertEqual([find(q="thinkpad lager"), find(q="sn-abc", status="in_stock")], [1, 1])
        self.assertEqual([find(q="drucker"), find(status="defect"), find(location=self.a2.pk)], [0, 0, 0])
        for number in ("inv-1", "sn-abc"):
            self.assertEqual(self.client.get("/api/lookup/", {"number": number}).json()["inventory_number"], "INV-1")
        self.assertEqual(self.client.get("/api/lookup/", {"number": "x"}).status_code, 404)

    def test_overview(self):
        self.device(warranty_until=(timezone.localdate() + timedelta(days=10)).isoformat())
        self.book("receipt", article=self.cable.pk, quantity=4, target=self.a2.pk)
        data = self.client.get("/api/overview/").json()
        self.assertEqual(data["counts"]["in_stock"], 1)
        self.assertEqual([(a["name"], a["stock"]) for a in data["low"]], [("Patchkabel", 4)])
        self.assertEqual(len(data["warranty"]), 1)
        places = {p["compartment"]: p for p in data["places"]}
        self.assertEqual(places["1"]["devices"][0]["number"], "INV-1")
        self.assertEqual(places["2"]["materials"][0]["quantity"], 4)
        self.assertEqual(len(data["recent"]), 2)
