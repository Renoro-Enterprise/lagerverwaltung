from datetime import timedelta

from django.test import Client, RequestFactory, TestCase, override_settings
from django.utils import timezone
from django_otp.oath import totp
from django_otp.plugins.otp_totp.models import TOTPDevice

from .ip import client_ip
from .models import AppToken, User

PASSWORD = "Ein-langes-Testpasswort-42"


def code(device):
    return f"{totp(device.bin_key, device.step, device.t0, device.digits):06d}"


class AccountTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser("chef", password=PASSWORD)
        self.tech = User.objects.create_user("techniker", password=PASSWORD)

    def login(self, username, password=PASSWORD, client="app", **extra):
        data = {"username": username, "password": password, "client": client, "name": "Test", **extra}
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
        for path in ("auth/me", "devices", "overview", "users", "tokens", "bookings", "lookup"):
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

    def test_web_session_survives_switching_on(self):
        self.login("chef", client="web")
        self.two_factor(password=PASSWORD)
        device = TOTPDevice.objects.get(user=self.admin)
        self.assertEqual(self.two_factor(password=PASSWORD, code=code(device)).status_code, 204)
        self.assertEqual(self.client.get("/api/devices/").status_code, 200)

    def test_wrong_code_is_rejected(self):
        device = TOTPDevice.objects.create(user=self.admin, name="App", confirmed=True)
        wrong = f"{(int(code(device)) + 500000) % 1000000:06d}"
        self.assertEqual(self.login("chef", otp=wrong).status_code, 401)

    def test_web_session_needs_second_factor_once_switched_on(self):
        self.client.force_login(self.admin)
        self.assertEqual(self.client.get("/api/devices/").status_code, 200)
        device = TOTPDevice.objects.create(user=self.admin, name="App", confirmed=True)
        self.assertEqual(self.client.get("/api/devices/").status_code, 403)
        self.assertEqual(self.two_factor("delete", password=PASSWORD).status_code, 403)
        self.assertNotIn("token", self.login("chef", client="web", otp=code(device)).json())
        self.assertEqual(self.client.get("/api/devices/").status_code, 200)

    def test_web_login_checks_csrf(self):
        strict = Client(enforce_csrf_checks=True)
        data = {"username": "techniker", "password": PASSWORD, "client": "web"}
        self.assertEqual(strict.post("/api/auth/login/", data, content_type="application/json").status_code, 403)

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

    def test_technician_sees_and_revokes_only_own_apps(self):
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


class PageTests(TestCase):
    def test_unknown_api_address_is_not_the_web_page(self):
        self.assertEqual(self.client.get("/api/gibtsnicht/").status_code, 404)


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
