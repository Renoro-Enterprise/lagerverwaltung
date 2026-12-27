import base64
import io
import shutil
from datetime import timedelta
from unittest import mock, skipUnless

from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from PIL import Image, ImageDraw, ImageFont

from accounts.models import AppToken, User

from . import identify
from .models import Article, Booking, Device, Location, Membership, Photo, Product, Recipient, Team, TeamMember, Warehouse


def photo(size=(2000, 1000)):
    out = io.BytesIO()
    exif = Image.Exif()
    exif[0x010F] = "GEHEIME-KAMERA"
    Image.new("RGB", size, "red").save(out, "JPEG", exif=exif)
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()


class Api(TestCase):
    """Hilfen für Aufrufe in einem Lager, angemeldet als self.user."""

    mode = "company"

    def setUp(self):
        cache.clear()
        self.user, self.warehouse = self.someone("techniker")
        self.sign_in(self.user)

    def someone(self, name, **options):
        user = User.objects.create_user(name, password="x")
        warehouse = Warehouse.objects.create(name=f"Lager {name}", mode=self.mode, **options)
        Membership.objects.create(user=user, warehouse=warehouse, role="admin")
        return user, warehouse

    def sign_in(self, user):
        self.headers = {"Authorization": f"Bearer {AppToken.issue(user, 'Test')}"}

    def call(self, method, path, data=None, warehouse=None):
        base = "/api" if path.startswith("/") else f"/api/w/{(warehouse or self.warehouse).pk}/"
        extra = {"content_type": "application/json"} if method != "get" else {}
        return getattr(self.client, method)(f"{base}{path}/", data or {}, headers=self.headers, **extra)

    def get(self, path, **data):
        return self.call("get", path, data)

    def post(self, path, **data):
        return self.call("post", path, data)

    def patch(self, path, **data):
        return self.call("patch", path, data)

    def rejected(self, answer, field, text=""):
        self.assertEqual(answer.status_code, 400, answer.content)
        self.assertIn(field, answer.json())
        self.assertIn(text, str(answer.json()[field]))


class InventoryTests(Api):
    def setUp(self):
        super().setUp()
        own = {"warehouse": self.warehouse}
        self.laptop = Article.objects.create(name="ThinkPad T14", category="Laptop", min_stock=1, **own)
        self.cable = Article.objects.create(name="Patchkabel", kind="material", min_stock=10, **own)
        self.room = Location.objects.create(name="Lager", **own)
        self.shelf = Location.objects.create(name="A", kind="shelf", parent=self.room, **own)
        self.a1 = Location.objects.create(name="1", kind="compartment", parent=self.shelf, **own)
        self.a2 = Location.objects.create(name="2", kind="compartment", parent=self.shelf, **own)
        self.anna = Recipient.objects.create(name="Anna", **own)

    def device(self, number="INV-1", **changes):
        data = {"article": self.laptop.pk, "inventory_number": number, "location": self.a1.pk, **changes}
        return self.post("devices", **data)

    def book(self, kind, **data):
        return self.post("bookings", kind=kind, **data)

    def test_new_device_gets_a_receipt_booking(self):
        self.assertEqual(self.device().status_code, 201)
        booking = Booking.objects.get()
        self.assertEqual((booking.kind, booking.target), ("receipt", self.a1))

    def test_empty_places_stay_empty(self):
        self.device()
        booking = self.get("bookings").json()["results"][0]
        self.assertEqual((booking["source_label"], booking["target_label"]), ("", "Lager / A / 1"))

    def test_device_rules(self):
        self.device(serial_number="SN-1")
        self.rejected(self.device("inv-1"), "__all__", "Inventarnummer")
        self.rejected(self.device("INV-2", serial_number="sn-1"), "__all__", "Seriennummer")
        self.rejected(self.device("INV-2", location=None), "location")
        self.rejected(self.device("INV-2", article=self.cable.pk), "article")
        self.rejected(self.patch(f"articles/{self.laptop.pk}", kind="material"), "kind")
        self.rejected(self.post("locations", name="1", parent=self.shelf.pk), "__all__")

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
        history = self.get("bookings", device=pk).json()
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
        data = self.get(f"articles/{cable}").json()
        self.assertEqual((data["stock"], [(p["label"], p["quantity"]) for p in data["places"]]), (6, [("Lager / A / 2", 6)]))
        self.rejected(self.patch(f"articles/{cable}", kind="device"), "kind")

    def test_bookings_are_permanent(self):
        self.device()
        booking = Booking.objects.get()
        for change in (booking.save, booking.delete):
            self.assertRaises(ValidationError, change)
        for method in ("delete", "put", "patch"):
            self.assertIn(self.call(method, f"bookings/{booking.pk}").status_code, (404, 405))

    def test_search_filter_and_lookup(self):
        self.device(serial_number="SN-ABC")
        find = lambda **query: self.get("devices", **query).json()["count"]
        self.assertEqual([find(q="thinkpad lager"), find(q="sn-abc", status="in_stock")], [1, 1])
        self.assertEqual([find(q="drucker"), find(status="defect"), find(location=self.a2.pk)], [0, 0, 0])
        for number in ("inv-1", "sn-abc"):
            self.assertEqual(self.get("lookup", number=number).json()["inventory_number"], "INV-1")
        self.assertEqual(self.get("lookup", number="x").status_code, 404)

    def test_overview(self):
        self.device(warranty_until=(timezone.localdate() + timedelta(days=10)).isoformat())
        self.book("receipt", article=self.cable.pk, quantity=4, target=self.a2.pk)
        data = self.get("overview").json()
        self.assertEqual(data["counts"]["in_stock"], 1)
        self.assertEqual([(a["name"], a["stock"]) for a in data["low"]], [("Patchkabel", 4)])
        self.assertEqual(len(data["warranty"]), 1)
        places = {p["label"]: p for p in self.get("places").json()}
        self.assertEqual(places["Lager / A / 1"]["devices"][0]["number"], "INV-1")
        self.assertEqual(places["Lager / A / 2"]["materials"][0]["quantity"], 4)
        self.assertEqual(len(data["recent"]), 2)

    def test_places_form_a_tree(self):
        box = self.post("locations", name="Kiste", kind="box", parent=self.a1.pk).json()
        self.assertEqual(box["label"], "Lager / A / 1 / Kiste")
        self.assertEqual(self.patch(f"locations/{self.room.pk}", name="Keller").status_code, 200)
        self.assertEqual(Location.objects.get(pk=box["id"]).path, "Keller / A / 1 / Kiste")
        self.rejected(self.patch(f"locations/{self.room.pk}", parent=box["id"]), "parent", "sich selbst")
        self.rejected(self.post("locations", name="a/b"), "name")
        self.rejected(self.post("locations", name="X", kind="none"), "kind")
        parent = None
        for level in range(9):
            answer = self.post("locations", name=f"E{level}", parent=parent)
            parent = answer.json().get("id")
        self.rejected(answer, "parent", "Ebenen")

    def test_only_empty_places_can_be_deleted_and_history_keeps_the_name(self):
        cable = self.cable.pk
        self.book("receipt", article=cable, quantity=3, target=self.a1.pk)
        delete = lambda place: self.call("delete", f"locations/{place.pk}")
        self.rejected(delete(self.a1), "__all__", "liegt noch etwas")
        self.rejected(delete(self.shelf), "__all__", "andere Orte")
        self.book("move", article=cable, quantity=3, source=self.a1.pk, target=self.a2.pk)
        self.assertEqual(delete(self.a1).status_code, 204)
        self.assertEqual(self.get(f"articles/{cable}").json()["stock"], 3)
        self.assertEqual(self.get("bookings").json()["results"][0]["source_label"], "Lager / A / 1")

    def test_next_number_follows_the_pattern(self):
        self.device("IT-0041"); self.device("IT-alt"); self.device("X-99")
        self.assertEqual(self.get("devices/next_number").json(), {"number": "IT-0042"})
        self.patch(f"/warehouses/{self.warehouse.pk}", number_prefix="X-", number_digits=3)
        self.assertEqual(self.get("devices/next_number").json(), {"number": "X-100"})

    def test_own_fields(self):
        fields = [{"key": "mac", "label": "MAC-Adresse", "type": "text"}]
        self.assertEqual(self.patch(f"/warehouses/{self.warehouse.pk}", custom_fields=fields).status_code, 200)
        answer = self.device(extra={"mac": "00:11", "fremd": "x"}).json()
        self.assertEqual(answer["extra"], {"mac": "00:11"})
        self.assertEqual(self.patch(f"/warehouses/{self.warehouse.pk}", custom_fields=fields * 2).status_code, 400)

    def test_photos_are_shrunk_and_lose_their_metadata(self):
        pk = self.device().json()["id"]
        answer = self.post(f"devices/{pk}/photos", photo=photo())
        self.assertEqual(answer.status_code, 201, answer.content)
        stored = Photo.objects.get()
        self.assertEqual(Image.open(io.BytesIO(stored.image)).size, (1600, 800))
        self.assertNotIn(b"GEHEIME", bytes(stored.image))
        self.assertEqual(self.get(f"devices/{pk}").json()["photo"], stored.pk)
        self.assertTrue(self.get(f"photos/{stored.pk}").json()["url"].startswith("data:image/webp;base64,"))
        for bad in ("", "abc", base64.b64encode(b"<svg></svg>").decode()):
            self.rejected(self.post(f"devices/{pk}/photos", photo=bad), "photo")
        with override_settings(MAX_PHOTOS=1):
            self.rejected(self.post(f"devices/{pk}/photos", photo=photo()), "photo", "Mehr als 1")

    def test_article_with_history_stays(self):
        self.device()
        self.rejected(self.call("delete", f"articles/{self.laptop.pk}"), "__all__")
        self.assertEqual(self.call("delete", f"articles/{self.cable.pk}").status_code, 204)


class SeparationTests(Api):
    """Niemand darf in ein fremdes Lager sehen oder dorthin verweisen."""

    def setUp(self):
        super().setUp()
        self.other, self.foreign = self.someone("fremd")
        own = {"warehouse": self.foreign}
        self.place = Location.objects.create(name="Tresor", **own)
        self.article = Article.objects.create(name="Geheim", kind="material", **own)
        self.recipient = Recipient.objects.create(name="Fremde Person", **own)
        self.laptop = Article.objects.create(name="Laptop", **own)
        self.device = Device.objects.create(article=self.laptop, inventory_number="G-1", location=self.place, **own)
        self.photo = Photo.objects.create(article=self.article, image=b"x", thumb=b"x", **own)
        self.sign_in(self.user)

    def test_foreign_warehouse_does_not_exist(self):
        for path in ("overview", "places", "articles", "devices", "locations", "recipients", "bookings", "members",
                     f"articles/{self.article.pk}", f"photos/{self.photo.pk}", "lookup"):
            self.assertEqual(self.call("get", path, {"number": "G-1"}, self.foreign).status_code, 404, path)
        for path in ("articles", "bookings", "members/invite", "leave"):
            self.assertEqual(self.call("post", path, {"name": "x"}, self.foreign).status_code, 404, path)
        self.assertEqual([w["id"] for w in self.get("/warehouses").json()], [self.warehouse.pk])
        for method in ("get", "patch", "delete"):
            self.assertEqual(self.call(method, f"/warehouses/{self.foreign.pk}").status_code, 404)

    def test_foreign_things_are_not_reachable_through_the_own_warehouse(self):
        for path in (f"articles/{self.article.pk}", f"articles/{self.article.pk}/photos", f"devices/{self.device.pk}",
                     f"locations/{self.place.pk}", f"recipients/{self.recipient.pk}", f"photos/{self.photo.pk}"):
            self.assertEqual(self.get(path).status_code, 404, path)
        self.call("delete", f"photos/{self.photo.pk}")
        self.assertTrue(Photo.objects.exists())
        self.assertEqual(self.get("lookup", number="G-1").status_code, 404)

    def test_no_references_into_foreign_warehouses(self):
        mine = self.post("articles", name="Kabel", kind="material").json()["id"]
        place = self.post("locations", name="Raum").json()["id"]
        self.rejected(self.post("locations", name="X", parent=self.place.pk), "parent")
        self.rejected(self.post("articles", name="Y", kind="material", quantity=1, location=self.place.pk), "location")
        self.rejected(self.post("devices", article=self.laptop.pk, inventory_number="1", location=place), "article")
        self.rejected(self.post("bookings", kind="receipt", article=mine, quantity=1, target=self.place.pk), "target")
        self.rejected(self.post("bookings", kind="receipt", article=self.article.pk, quantity=1, target=place), "article")
        self.rejected(self.post("bookings", kind="move", device=self.device.pk, target=place), "device")
        self.post("bookings", kind="receipt", article=mine, quantity=1, target=place)
        self.rejected(self.post("bookings", kind="issue", article=mine, quantity=1, source=place, recipient=self.recipient.pk), "recipient")

    def test_same_names_in_two_warehouses(self):
        self.assertEqual(self.post("articles", name="Geheim").status_code, 201)
        self.assertEqual(self.post("locations", name="Tresor").status_code, 201)

    def test_roles_and_invitation(self):
        code = self.post("members/invite", role="viewer").json()["code"]
        self.sign_in(self.other)
        self.assertEqual(self.post("/warehouses/join", code="AAAA-AAAA").status_code, 400)
        self.assertEqual(self.post("/warehouses/join", code=code.lower().replace("-", " ")).status_code, 200)
        self.assertEqual(self.get("articles").status_code, 200)
        self.assertEqual(self.post("articles", name="x").status_code, 403)
        self.assertEqual(self.get("members").status_code, 403)
        self.assertEqual(self.patch(f"/warehouses/{self.warehouse.pk}", name="x").status_code, 403)
        third = User.objects.create_user("dritter", password="x")
        self.sign_in(third)
        self.assertEqual(self.post("/warehouses/join", code=code).status_code, 400)  # gilt nur einmal
        self.sign_in(self.user)
        member = Membership.objects.get(user=self.other, warehouse=self.warehouse)
        self.assertEqual(self.patch(f"members/{member.pk}", role="member").status_code, 200)
        self.sign_in(self.other)
        self.assertEqual(self.post("articles", name="x").status_code, 201)
        self.assertEqual(self.post("members/invite").status_code, 403)
        self.assertEqual(self.post("leave").status_code, 204)
        self.assertEqual(self.get("articles").status_code, 404)

    def test_somebody_always_manages_the_warehouse(self):
        own = Membership.objects.get(user=self.user)
        self.assertEqual(self.patch(f"members/{own.pk}", role="member").status_code, 400)
        self.assertEqual(self.call("delete", f"members/{own.pk}").status_code, 400)
        self.assertEqual(self.post("leave").status_code, 400)

    def test_deleting_a_warehouse_leaves_the_others_alone(self):
        self.sign_in(self.other)
        nested = Location.objects.create(name="Fach", parent=self.place, warehouse=self.foreign)
        self.call("post", "bookings", {"kind": "receipt", "article": self.article.pk, "quantity": 2, "target": nested.pk}, self.foreign)
        self.assertEqual(self.call("delete", f"/warehouses/{self.foreign.pk}", {"name": "falsch"}).status_code, 400)
        answer = self.call("delete", f"/warehouses/{self.foreign.pk}", {"name": self.foreign.name})
        self.assertEqual(answer.status_code, 204, answer.content)
        self.assertEqual(list(Warehouse.objects.all()), [self.warehouse])

    @override_settings(MAX_WAREHOUSES=1)
    def test_number_of_warehouses_is_limited(self):
        self.assertEqual(self.post("/warehouses", name="Zwei", mode="home").status_code, 400)


class TeamTests(Api):
    def setUp(self):
        super().setUp()
        self.other, self.foreign = self.someone("fremd")
        self.team = self.post("/teams", name="IT").json()["id"]

    def join(self, role="member"):
        code = self.post(f"/teams/{self.team}/invite", role=role).json()["code"]
        self.sign_in(self.other)
        return self.post("/warehouses/join", code=code)

    def share(self):
        answer = self.patch(f"/warehouses/{self.warehouse.pk}", team=self.team)
        self.assertEqual(answer.status_code, 200, answer.content)

    def test_everyone_in_the_team_gets_into_its_warehouses(self):
        self.share()
        self.post("articles", name="Kabel", kind="material")
        self.sign_in(self.other)
        self.assertEqual(self.get("articles").status_code, 404)
        self.sign_in(self.user)
        self.assertEqual(self.join().json(), {"id": self.warehouse.pk, "name": "IT", "team": self.team})
        self.assertEqual(self.get("articles").json()["count"], 1)
        self.assertEqual(self.post("articles", name="Monitor").status_code, 201)
        self.assertEqual(self.patch(f"/warehouses/{self.warehouse.pk}", name="x").status_code, 403)
        self.assertEqual({w["name"]: w["role"] for w in self.get("/warehouses").json()}, {"Lager fremd": "admin", "Lager techniker": "member"})
        team = self.get("/teams").json()[0]
        self.assertEqual((team["role"], len(team["members"]), team["warehouses"][0]["name"]), ("member", 2, "Lager techniker"))
        self.rejected(self.post("leave"), "__all__", "Team")
        self.assertEqual(self.post(f"/teams/{self.team}/leave").status_code, 204)
        self.assertEqual(self.get("articles").status_code, 404)
        self.assertEqual(self.get("/teams").json(), [])

    def test_viewers_only_look_and_the_better_right_wins(self):
        self.share()
        self.join("viewer")
        self.assertEqual(self.get("articles").status_code, 200)
        self.assertEqual(self.post("articles", name="x").status_code, 403)
        self.rejected(self.patch(f"/warehouses/{self.foreign.pk}", team=self.team), "team")
        Membership.objects.create(user=self.other, warehouse=self.warehouse, role="member")
        self.assertEqual(self.post("articles", name="x").status_code, 201)

    def test_foreign_team_does_not_exist(self):
        self.sign_in(self.other)
        self.assertEqual(self.get("/teams").json(), [])
        for method, path in (("get", ""), ("patch", ""), ("delete", ""), ("post", "/invite"), ("post", "/leave"), ("get", "/activity"), ("delete", "/members/1")):
            self.assertEqual(self.call(method, f"/teams/{self.team}{path}").status_code, 404, path)
        self.rejected(self.patch(f"/warehouses/{self.foreign.pk}", team=self.team), "team")
        self.rejected(self.post("/warehouses", name="Neu", mode="home", team=self.team), "team")

    def test_members_cannot_manage_the_team(self):
        self.join()
        own = TeamMember.objects.get(user=self.other)
        for method, path in (("patch", ""), ("delete", ""), ("post", "/invite"), ("patch", f"/members/{own.pk}"), ("delete", f"/members/{own.pk}")):
            self.assertEqual(self.call(method, f"/teams/{self.team}{path}", {"role": "admin", "name": "x"}).status_code, 403, path)

    def test_somebody_always_manages_the_team(self):
        self.join()
        self.sign_in(self.user)
        me, member = TeamMember.objects.get(user=self.user), TeamMember.objects.get(user=self.other)
        self.assertEqual(self.patch(f"/teams/{self.team}/members/{me.pk}", role="viewer").status_code, 400)
        self.assertEqual(self.call("delete", f"/teams/{self.team}/members/{me.pk}").status_code, 400)
        self.assertEqual(self.post(f"/teams/{self.team}/leave").status_code, 400)
        self.assertEqual(self.patch(f"/teams/{self.team}/members/{member.pk}", role="admin").status_code, 200)
        self.assertEqual(self.post(f"/teams/{self.team}/leave").status_code, 204)

    def test_a_warehouse_is_never_left_alone(self):
        self.share()
        self.join("admin")
        Membership.objects.filter(warehouse=self.warehouse).delete()
        self.assertEqual(self.patch(f"/warehouses/{self.warehouse.pk}", team=None).status_code, 200)
        self.assertEqual(Membership.objects.get(warehouse=self.warehouse).user, self.other)
        self.assertEqual(self.patch(f"/warehouses/{self.warehouse.pk}", team=self.team).status_code, 200)
        Membership.objects.filter(warehouse=self.warehouse).delete()
        self.assertEqual(self.call("delete", f"/teams/{self.team}").status_code, 204)
        self.assertEqual(Membership.objects.get(warehouse=self.warehouse).role, "admin")
        self.assertFalse(Team.objects.exists())

    def test_deleting_the_account(self):
        self.share()
        self.join()
        self.sign_in(self.user)
        self.assertEqual(self.call("delete", "/auth/me", {"password": "x"}).status_code, 400)
        TeamMember.objects.filter(user=self.other).update(role="admin")
        self.assertEqual(self.call("delete", "/auth/me", {"password": "x"}).status_code, 204)
        self.assertTrue(Warehouse.objects.filter(pk=self.warehouse.pk).exists())
        self.sign_in(self.other)
        self.assertEqual(self.call("delete", "/auth/me", {"password": "x"}).status_code, 204)
        self.assertFalse(Warehouse.objects.exists() or Team.objects.exists())

    def test_activity_shows_only_the_team(self):
        self.share()
        place = self.post("locations", name="Raum").json()["id"]
        self.post("articles", name="Kabel", kind="material", quantity=3, location=place)
        self.call("post", "locations", {"name": "Fremd"}, self.foreign)
        lines = self.get(f"/teams/{self.team}/activity").json()
        self.assertEqual([(b["article_name"], b["warehouse_name"], b["username"]) for b in lines], [("Kabel", "Lager techniker", "techniker")])


class HomeTests(Api):
    mode = "home"

    def item(self, **data):
        answer = self.post("articles", **{"name": "Raspberry Pi", "quantity": 2, **data})
        self.assertEqual(answer.status_code, 201, answer.content)
        return answer.json()

    def test_just_enter_what_you_have(self):
        item = self.item()
        self.assertEqual((item["kind"], item["stock"], item["places"][0]["label"]), ("material", 2, "Ohne Ort"))
        self.assertEqual(self.item(name="Lötkolben", quantity=1)["stock"], 1)
        self.assertEqual(Location.objects.count(), 1)
        self.assertEqual(self.post("devices", article=item["id"], inventory_number="1").status_code, 400)

    def test_change_quantity_and_place_in_the_entry(self):
        room = self.post("locations", name="Keller").json()["id"]
        path = f"articles/{self.item()['id']}"
        change = lambda **data: self.patch(path, **data).json()
        self.assertEqual(change(quantity=5)["stock"], 5)
        self.assertEqual(change(quantity=1)["stock"], 1)
        moved = change(location=room, quantity=4)
        self.assertEqual([(p["label"], p["quantity"]) for p in moved["places"]], [("Keller", 4)])
        self.assertEqual(change(name="Pi 5")["stock"], 4)
        self.assertEqual(change(quantity=0)["stock"], 0)

    def test_lend_and_get_back(self):
        item = self.item()
        ben = self.post("recipients", name="Ben", kind="person").json()["id"]
        place = item["places"][0]["location"]
        self.assertEqual(self.post("bookings", kind="issue", article=item["id"], quantity=1, source=place, recipient=ben).status_code, 201)
        now = self.get(f"articles/{item['id']}").json()
        self.assertEqual((now["stock"], now["lent"]), (1, [{"recipient": ben, "name": "Ben", "quantity": 1}]))
        self.item(name="Zuhause")
        self.assertEqual([a["name"] for a in self.get("articles", lent=1).json()["results"]], ["Raspberry Pi"])
        self.assertEqual(self.get(f"recipients/{ben}").json()["materials"][0]["quantity"], 1)
        self.post("bookings", kind="return", article=item["id"], quantity=1, target=place, recipient=ben)
        self.assertEqual(self.get(f"articles/{item['id']}").json()["lent"], [])

    def test_delete_an_entry_with_everything(self):
        item = self.item()
        self.post(f"articles/{item['id']}/photos", photo=photo())
        self.assertEqual(self.call("delete", f"articles/{item['id']}").status_code, 204)
        self.assertFalse(Booking.objects.exists() or Photo.objects.exists())


class MigrationTests(TransactionTestCase):
    """Der Bestand aus Version 1.3 zieht vollständig um."""

    def migrate(self, *targets):
        executor = MigrationExecutor(connection)
        executor.migrate(list(targets))
        return MigrationExecutor(connection).loader.project_state(list(targets)).apps

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())

    def test_old_places_become_a_tree(self):
        old = self.migrate(("inventory", "0002_recipient_booking_device_recipient"), ("accounts", "0002_apptoken"))
        get = lambda name: old.get_model("inventory", name)
        users = old.get_model("accounts", "User").objects
        chef, tech = users.create(username="chef", role="admin"), users.create(username="tech", role="technician")
        make = lambda *names: get("Location").objects.create(**dict(zip(("room", "shelf", "compartment"), names)))
        leaf, room, odd, second = make("Lager", "A", "1"), make("lager"), make("Büro", "", "3/4"), make("Lager", "A", "2")
        cable = get("Article").objects.create(name="Kabel", kind="material")
        laptop = get("Article").objects.create(name="Laptop")
        device = get("Device").objects.create(article=laptop, inventory_number="IT-1", location=leaf)
        get("Booking").objects.create(user=tech, kind="receipt", article=cable, quantity=7, target=second)

        new = self.migrate(*MigrationExecutor(connection).loader.graph.leaf_nodes())
        get = lambda name: new.get_model("inventory", name)
        place = lambda row: get("Location").objects.get(pk=row.pk)
        self.assertEqual(place(leaf).path, "lager / A / 1")
        self.assertEqual((place(leaf).parent.parent_id, place(leaf).kind), (room.pk, "compartment"))
        self.assertEqual(place(odd).path, "Büro / 3-4")
        self.assertEqual(place(leaf).parent_id, place(second).parent_id)
        self.assertEqual(get("Device").objects.get(pk=device.pk).location_id, leaf.pk)
        self.assertEqual(get("Booking").objects.get().target_label, "lager / A / 2")
        roles = dict(get("Membership").objects.values_list("user__username", "role"))
        self.assertEqual(roles, {"chef": "admin", "tech": "member"})
        self.assertEqual(get("Warehouse").objects.get().mode, "company")


RAM = {
    "brand": "SAMSUNG", "model": "M378A1K43CB2-CTD", "category": "Electronics > Memory",
    "title": "Samsung 8GB DDR4 PC4-21300, 2666MHZ, 288 PIN DIMM, 1.2V, CL 19 desktop ram memory module",
}
COPY = {"brand": "a-tech", "model": "M378A1K43CB2-CTD-ATC", "title": "8GB DDR4 (Samsung M378A1K43CB2-CTD Equivalent)"}
LABEL = "SAMSUNG\n8GB 1Rx8 PC4-2666V-UA2-11\nM378A1K43CB2-CTD\nS/N: 03A1B2C3D4"


class Identify(Api):
    def ask(self, text, answer=(), **options):
        with (
            mock.patch.object(identify, "available", return_value=True), mock.patch.object(identify, "ocr", return_value=text),
            mock.patch.object(identify, "fetch", return_value=list(answer), **options) as self.fetch,
        ):
            return self.post("identify", photo=photo((300, 200))).json()

    def test_a_model_number_fills_everything(self):
        self.warehouse.categories = ["Ram"]
        self.warehouse.save()
        result = self.ask(LABEL, [COPY, RAM])
        self.assertEqual((result["found"], result["name"], result["category"]), (True, "Samsung M378A1K43CB2-CTD", "Ram"))
        specs = {s["label"]: s["value"] for s in result["specs"]}
        self.assertEqual(specs, {"Speicher": "8 GB", "Typ": "DDR4", "Takt": "2666 MHz", "Latenz": "CL19", "Spannung": "1.2 V"})
        self.assertEqual(self.fetch.call_args.kwargs["s"], "M378A1K43CB2-CTD")
        self.ask(LABEL)
        self.fetch.assert_not_called()  # beim zweiten Mal kennt der Server die Nummer
        saved = self.post("articles", name=result["name"], kind="device", category="Ram", specs=result["specs"])
        self.assertEqual(saved.json()["specs"], result["specs"])
        self.assertEqual(self.get("articles", q="2666").json()["count"], 1)

    def test_unknown_numbers_are_not_confirmed(self):
        result = self.ask(LABEL, [COPY])
        self.assertEqual((result["found"], result["name"], result["category"]), (False, "Samsung M378A1K43CB2-CTD", "RAM"))
        self.assertIsNone(identify.look_up("M378A1K43CB2-CTD"))
        self.assertEqual(self.ask("Hallo Welt")["name"], "")
        self.fetch.assert_not_called()

    def test_a_busy_database_says_when_to_come_back(self):
        result = self.ask(LABEL, side_effect=identify.Busy(16))
        self.assertEqual((result["found"], result["wait"], result["limited"]), (False, 16, True))
        self.assertFalse(Product.objects.exists())

    @override_settings(PRODUCT_LOOKUP=False)
    def test_the_lookup_can_be_switched_off(self):
        self.assertFalse(self.ask(LABEL, [RAM])["found"])
        self.fetch.assert_not_called()

    def test_private_numbers_never_count_as_a_model(self):
        for text in (LABEL.replace("M378A1K43CB2-CTD", ""), "S/N\nWCC6Y1234567", "MAC: 00-1A-2B-3C-4D-5E", "WLAN KEY\nAB12CD34EF56", "WLAN\nNetz\nKennwort\nGast\nAB12CD34EF56", "E123456 94V-0 R33037"):
            self.assertEqual(identify.codes(text), [], text)
        self.assertEqual(identify.codes("Model: PRIME B450M-A"), ["PRIME B450M-A"])
        self.assertEqual(identify.codes("Model: DIR-825\nWPA2 KEY\nAB12CD34EF56"), ["DIR-825"])
        self.assertEqual(identify.codes("MODEL WD10EZEX S/N WCC6Y1234567"), ["WD10EZEX"])

    def test_servers_without_text_recognition_and_strangers(self):
        with mock.patch.object(identify, "available", return_value=False):
            self.assertEqual(self.post("identify", photo=photo()).status_code, 404)
        with mock.patch.object(identify, "available", return_value=True):
            self.rejected(self.post("identify", photo="kaputt"), "photo")
            self.warehouse.memberships.update(role="viewer")
            self.assertEqual(self.post("identify", photo=photo()).status_code, 403)
            _, other = self.someone("fremd")
            self.assertEqual(self.call("post", "identify", {"photo": photo()}, other).status_code, 404)

    def test_specs_are_checked(self):
        self.rejected(self.post("articles", name="A", specs=[{"label": "x" * 41, "value": "1"}]), "specs")
        self.rejected(self.post("articles", name="A", specs=[{"label": "a", "value": "1"}] * 21), "specs")

    def test_unsure_words_are_dropped(self):
        head = "level\tpage\tblock\tpar\tline\tword\tleft\ttop\twidth\theight\tconf\ttext\n"
        row = "5\t1\t1\t1\t{}\t1\t0\t0\t9\t9\t{}\t{}\n"
        table = head + "4\t1\t1\t1\t1\t0\t0\t0\t9\t9\t-1\t\n" + row.format(1, 96, "WD10EZEX") + row.format(2, 31, "LL-CWN-A999C")
        self.assertEqual(identify.words_of(table), ("WD10EZEX", 768, 96))

    @skipUnless(shutil.which("tesseract"), "Texterkennung ist hier nicht installiert")
    def test_real_labels_are_read(self):
        image = Image.new("RGB", (1600, 900), "white")
        ImageDraw.Draw(image).multiline_text((120, 150), LABEL, fill="black", font=ImageFont.load_default(72), spacing=40)
        for angle in (0, 90, 180, 270):
            self.assertEqual(identify.codes(identify.ocr(image.rotate(angle, expand=True)))[:1], ["M378A1K43CB2-CTD"], angle)
