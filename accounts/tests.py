from datetime import timedelta

from django.core.cache import cache
from django.test import RequestFactory, TestCase, override_settings
from django.utils import timezone
from django_otp.oath import totp
from django_otp.plugins.otp_totp.models import TOTPDevice

from inventory.models import Article, Booking, Membership, Warehouse

from .ip import client_ip
from .models import AppToken, PairCode, User

PASSWORD = "Ein-langes-Testpasswort-42"


def code(device):
    return f"{totp(device.bin_key, device.step, device.t0, device.digits):06d}"


class AccountTests(TestCase):
    def setUp(self):
        cache.clear()
        self.admin = User.objects.create_superuser("chef", password=PASSWORD)
        self.tech = User.objects.create_user("techniker", password=PASSWORD)

    def login(self, username, password=PASSWORD, **extra):
        data = {"username": username, "password": password, "name": "Test", **extra}
        return self.client.post("/api/auth/login/", data, content_type="application/json")

    def bearer(self, token):
        return {"headers": {"Authorization": f"Bearer {token}"}}

    def app_admin(self):
        device = TOTPDevice.objects.create(user=self.admin, name="App", confirmed=True)
        return self.bearer(self.login("chef", otp=code(device)).json()["token"])

    def test_role_sets_rights(self):
        self.assertTrue(self.admin.is_superuser)
        self.assertFalse(self.tech.is_staff or self.tech.is_superuser)

    def test_api_is_closed_without_login(self):
        for path in ("auth/me", "users", "tokens", "warehouses", "w/1/devices", "w/1/overview", "w/1/photos/1", "w/1/members"):
            self.assertIn(self.client.get(f"/api/{path}/").status_code, (401, 403), path)

    def test_app_login_and_logout(self):
        token = self.login("techniker").json()["token"]
        self.assertFalse(AppToken.objects.filter(digest=token).exists())
        self.assertEqual(self.client.get("/api/auth/me/", **self.bearer(token)).json()["username"], "techniker")
        self.assertEqual(self.client.post("/api/auth/logout/", **self.bearer(token)).status_code, 204)
        self.assertEqual(self.client.get("/api/auth/me/", **self.bearer(token)).status_code, 401)

    def test_token_expires_and_dies_with_the_account(self):
        token = self.bearer(self.login("techniker").json()["token"])
        AppToken.objects.update(last_used_at=timezone.now() - timedelta(days=31))
        self.assertEqual(self.client.get("/api/auth/me/", **token).status_code, 401)
        AppToken.objects.update(last_used_at=timezone.now())
        User.objects.filter(pk=self.tech.pk).update(is_active=False)
        self.assertEqual(self.client.get("/api/auth/me/", **token).status_code, 401)

    def two_factor(self, method="post", auth=None, **data):
        return getattr(self.client, method)(
            "/api/auth/two-factor/", data, content_type="application/json", **(auth or {})
        )

    def test_second_factor_is_optional_and_can_be_switched(self):
        other = self.bearer(self.login("chef").json()["token"])
        own = self.bearer(self.login("chef").json()["token"])
        self.assertEqual(self.two_factor(auth=own, password="falsch").status_code, 400)
        self.assertIn("secret", self.two_factor(auth=own, password=PASSWORD).json())
        # Erst ein richtiger Code schaltet ihn ein.
        self.assertIn("token", self.login("chef").json())
        device = TOTPDevice.objects.get(user=self.admin)
        self.assertEqual(self.two_factor(auth=own, password=PASSWORD, code=code(device)).status_code, 204)
        self.assertEqual(self.client.get("/api/auth/me/", **other).status_code, 401)
        self.assertEqual(self.login("chef").json(), {"code": "otp_required"})
        # Eingeschaltet gibt der Server den Schlüssel nie wieder aus.
        self.assertEqual(self.two_factor(auth=own, password=PASSWORD).status_code, 400)
        self.assertEqual(self.two_factor("delete", own, password="falsch").status_code, 400)
        self.assertEqual(self.login("chef").json(), {"code": "otp_required"})
        self.assertEqual(self.two_factor("delete", own, password=PASSWORD).status_code, 204)
        self.assertIn("token", self.login("chef").json())

    def test_wrong_code_is_rejected(self):
        device = TOTPDevice.objects.create(user=self.admin, name="App", confirmed=True)
        wrong = f"{(int(code(device)) + 500000) % 1000000:06d}"
        self.assertEqual(self.login("chef", otp=wrong).status_code, 401)

    def test_lockout_after_five_failures(self):
        for _ in range(5):
            self.login("techniker", "falsch")
        answer = self.login("techniker")
        self.assertEqual((answer.status_code, answer.json()["code"]), (429, "locked"))

    def test_user_management_is_admin_only(self):
        tech = self.bearer(self.login("techniker").json()["token"])
        self.assertEqual(self.client.get("/api/users/", **tech).status_code, 403)
        admin = self.app_admin()
        data = {"username": "neu", "password": "kurz", "role": "technician"}
        post = lambda: self.client.post("/api/users/", data, content_type="application/json", **admin)
        self.assertEqual(post().status_code, 400)
        data["password"] = PASSWORD
        answer = post()
        self.assertEqual(answer.status_code, 201)
        self.assertNotIn("password", answer.json())
        self.assertIn("token", self.login("neu").json())

    def test_deactivating_signs_out_and_admin_cannot_lock_himself_out(self):
        self.login("techniker")
        admin = self.app_admin()
        patch = lambda user, data: self.client.patch(
            f"/api/users/{user.pk}/", data, content_type="application/json", **admin
        )
        self.assertEqual(patch(self.tech, {"is_active": False}).status_code, 200)
        self.assertFalse(self.tech.app_tokens.exists())
        self.assertEqual(patch(self.admin, {"role": "technician"}).status_code, 400)

    def test_everyone_sees_and_revokes_only_own_apps(self):
        AppToken.issue(self.admin, "Fremd")
        token = self.bearer(self.login("techniker").json()["token"])
        self.assertEqual([t["name"] for t in self.client.get("/api/tokens/", **token).json()], ["Test"])
        foreign = AppToken.objects.get(name="Fremd")
        self.assertEqual(self.client.delete(f"/api/tokens/{foreign.pk}/", **token).status_code, 404)

    def test_change_password(self):
        token = self.bearer(self.login("techniker").json()["token"])
        change = lambda data: self.client.post(
            "/api/auth/password/", data, content_type="application/json", **token
        ).status_code
        self.assertEqual(change({"current": "falsch", "new": "Noch-ein-Passwort-77"}), 400)
        self.assertEqual(change({"current": PASSWORD, "new": "Noch-ein-Passwort-77"}), 204)
        self.assertIn("token", self.login("techniker", "Noch-ein-Passwort-77").json())


class SelfServiceTests(TestCase):
    """Registrieren, Wiederherstellen, Verknüpfen, Löschen."""

    def setUp(self):
        cache.clear()

    def post(self, path, token=None, method="post", **data):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        return getattr(self.client, method)(f"/api/auth/{path}/", data, content_type="application/json", headers=headers)

    def register(self, username="marie", **changes):
        return self.post("register", **{"username": username, "password": PASSWORD, "private": True, **changes})

    def token(self, username="marie", password=PASSWORD):
        return self.post("login", username=username, password=password).json().get("token")

    def test_registration_is_closed_by_default(self):
        self.assertEqual(self.register().status_code, 403)
        self.assertFalse(User.objects.exists())

    @override_settings(REGISTRATION_OPEN=True)
    def test_register(self):
        answer = self.register(role="admin", is_superuser=True)
        self.assertEqual(answer.status_code, 201, answer.content)
        user = User.objects.get()
        self.assertFalse(user.is_admin_role or user.is_superuser)
        self.assertNotIn(answer.json()["recovery"], user.recovery)
        for changes in ({"username": "MARIE"}, {"username": "b", "private": False}, {"username": "b", "password": "kurz"}):
            self.assertEqual(self.register(**changes).status_code, 400, changes)

    @override_settings(REGISTRATION_OPEN=True)
    def test_registration_is_slowed_down(self):
        codes = [self.register("marie", password="kurz").status_code for _ in range(11)]
        self.assertEqual((codes[0], codes[-1]), (400, 429))

    @override_settings(REGISTRATION_OPEN=True)
    def test_recovery_code_works_once(self):
        code = self.register().json()["recovery"]
        old = self.token()
        recover = lambda code, name="marie": self.post("recover", username=name, code=code, new="Ganz-neues-Passwort-9")
        self.assertEqual(recover("AAAA-BBBB").status_code, 400)
        self.assertEqual(recover(code, "andere").status_code, 400)
        answer = recover(code.lower())
        self.assertEqual(answer.status_code, 200, answer.content)
        self.assertEqual(recover(code).status_code, 400)
        self.assertEqual(self.post("pair", old).status_code, 401)
        self.assertTrue(self.token(password="Ganz-neues-Passwort-9"))

    def test_account_without_recovery_code_cannot_be_recovered(self):
        User.objects.create_user("alt", password=PASSWORD)
        self.assertEqual(self.post("recover", username="alt", code="", new="Ganz-neues-Passwort-9").status_code, 400)

    def test_pairing(self):
        User.objects.create_user("marie", password=PASSWORD)
        token = self.token()
        self.assertEqual(self.post("pair").status_code, 401)
        first = self.post("pair", token).json()["code"]
        code = self.post("pair", token).json()["code"]
        claim = lambda code: self.post("pair/claim", code=code, name="Android-App")
        self.assertEqual(claim(first).status_code, 400)  # ein neuer Code ersetzt den alten
        self.assertEqual(claim(code).json()["user"]["username"], "marie")
        self.assertEqual(claim(code).status_code, 400)
        code = self.post("pair", token).json()["code"]
        PairCode.objects.update(expires_at=timezone.now())
        self.assertEqual(claim(code).status_code, 400)

    def test_deleting_the_account(self):
        marie = User.objects.create_user("marie", password=PASSWORD)
        ben = User.objects.create_user("ben", password=PASSWORD)
        alone, shared = (Warehouse.objects.create(name=n, mode="home") for n in ("Allein", "Geteilt"))
        for house, user, role in ((alone, marie, "admin"), (shared, marie, "admin"), (shared, ben, "member")):
            Membership.objects.create(warehouse=house, user=user, role=role)
        article = Article.objects.create(warehouse=shared, name="Leiter", kind="material")
        Booking.objects.create(user=marie, kind="receipt", article=article, target=shared.default_place())
        token = self.token()
        delete = lambda password: self.post("me", token, "delete", password=password).status_code
        self.assertEqual(delete("falsch"), 400)
        self.assertEqual(delete(PASSWORD), 400)  # Ben hätte sonst niemanden, der verwaltet
        self.assertTrue(Warehouse.objects.filter(pk=alone.pk).exists())
        Membership.objects.filter(user=ben).update(role="admin")
        self.assertEqual(delete(PASSWORD), 204)
        self.assertEqual([w.name for w in Warehouse.objects.all()], ["Geteilt"])
        self.assertIsNone(Booking.objects.get().user)


class ClientIPTests(TestCase):
    def request(self, remote):
        return RequestFactory().get("/", REMOTE_ADDR=remote, HTTP_X_FORWARDED_FOR="1.1.1.1, 2.2.2.2")

    @override_settings(TRUSTED_PROXY="10.0.0.1")
    def test_forwarded_header_only_from_trusted_proxy(self):
        self.assertEqual(client_ip(self.request("10.0.0.1")), "2.2.2.2")
        self.assertEqual(client_ip(self.request("9.9.9.9")), "9.9.9.9")

    @override_settings(TRUSTED_PROXY="10.0.0.1")
    def test_visitor_address_only_counts_from_cloudflare(self):
        def ip(chain, visitor="7.7.7.7", remote="10.0.0.1"):
            return client_ip(RequestFactory().get(
                "/", REMOTE_ADDR=remote, HTTP_X_FORWARDED_FOR=chain, HTTP_CF_CONNECTING_IP=visitor))
        self.assertEqual(ip("7.7.7.7, 172.68.1.1"), "7.7.7.7")
        self.assertEqual(ip("172.68.1.1, 9.9.9.9"), "9.9.9.9")
        self.assertEqual(ip("7.7.7.7, 172.68.1.1", visitor="unsinn"), "172.68.1.1")
        self.assertEqual(ip("7.7.7.7, 172.68.1.1", remote="9.9.9.9"), "9.9.9.9")
        self.assertEqual(ip("unsinn"), "10.0.0.1")
