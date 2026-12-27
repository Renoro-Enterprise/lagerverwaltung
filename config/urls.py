from django.urls import include, path, re_path
from rest_framework.routers import SimpleRouter

from accounts import api as accounts
from accounts import views
from inventory import api as inventory

router = SimpleRouter()
router.register("articles", inventory.ArticleViewSet, "article")
router.register("devices", inventory.DeviceViewSet, "device")
router.register("locations", inventory.LocationViewSet, "location")
router.register("recipients", inventory.RecipientViewSet, "recipient")
router.register("bookings", inventory.BookingViewSet, "booking")
router.register("users", accounts.UserViewSet, "user")
router.register("tokens", accounts.TokenViewSet, "token")

urlpatterns = [
    path("health/", views.health),
    path("api/auth/login/", accounts.LoginView.as_view()),
    path("api/auth/logout/", accounts.LogoutView.as_view()),
    path("api/auth/me/", accounts.MeView.as_view()),
    path("api/auth/password/", accounts.PasswordView.as_view()),
    path("api/auth/two-factor/", accounts.TwoFactorView.as_view()),
    path("api/overview/", inventory.Overview.as_view()),
    path("api/lookup/", inventory.DeviceByNumber.as_view()),
    path("api/", include(router.urls)),
    # Alle anderen Adressen gehören der Weboberfläche.
    re_path(r"^(?!api/|static/|assets/)(?P<path>.*)$", views.index),
]
