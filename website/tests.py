from django.test import TestCase, override_settings

from .views import LEGAL_PAGES, PAGES, changelog


class WebsiteTests(TestCase):
    @override_settings(WEBSITE=True, REGISTRATION_OPEN=True)
    def test_all_pages_open(self):
        for name in PAGES:
            answer = self.client.get(f"/{name}/" if name else "/")
            self.assertEqual(answer.status_code, 200, name)
            # Die Inhaltsrichtlinie sperrt eingebettete Skripte und Stile, also darf es keine geben.
            self.assertNotContains(answer, "style=")
            self.assertNotContains(answer, "<script>")
        self.assertContains(self.client.get("/registrieren/"), 'id="register"')
        self.assertEqual(self.client.get("/gibtsnicht/").status_code, 404)

    @override_settings(WEBSITE=True, REGISTRATION_OPEN=False)
    def test_closed_registration_shows_no_form(self):
        self.assertNotContains(self.client.get("/registrieren/"), 'id="register"')
        # Kein Knopf darf in die Sackgasse führen.
        for page in ("/", "/lizenzen/"):
            self.assertNotContains(self.client.get(page), 'href="/registrieren/"')
        for name in LEGAL_PAGES:
            self.assertEqual(self.client.get(f"/{name}/").status_code, 404)
            self.assertNotContains(self.client.get("/"), f'href="/{name}/"')

    @override_settings(WEBSITE=True)
    def test_changelog_has_every_version(self):
        versions = changelog()
        self.assertEqual(versions[-1]["number"], "1.0.0")
        for version in versions:
            self.assertTrue(version["groups"], version["number"])
            for group in version["groups"]:
                self.assertIn(group["title"], ("Hinzugefügt", "Geändert", "Entfernt"))
                self.assertTrue(group["items"], version["number"])
        self.assertContains(self.client.get("/changelog/"), versions[0]["number"])

    def test_own_server_shows_only_that_it_runs(self):
        self.assertContains(self.client.get("/"), "Dieser Lagerserver läuft")
        self.assertEqual(self.client.get("/lizenzen/").status_code, 404)

    def test_label_reveals_nothing(self):
        answer = self.client.get("/d/IT-0001")
        self.assertContains(answer, "Öffne die App")
        self.assertNotContains(answer, "IT-0001")

    def test_unknown_api_address_is_not_a_page(self):
        self.assertEqual(self.client.get("/api/gibtsnicht/").status_code, 404)
