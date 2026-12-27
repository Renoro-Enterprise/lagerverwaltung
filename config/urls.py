from django.urls import include, path
from rest_framework.routers import SimpleRouter

from accounts import api as accounts
from inventory import api as inventory

router = SimpleRouter()
router.register("warehouses", inventory.WarehouseViewSet, "warehouse")
router.register("teams", inventory.TeamViewSet, "team")
router.register("users", accounts.UserViewSet, "user")
router.register("tokens", accounts.TokenViewSet, "token")

# Alles hierunter gehört zu genau einem Lager.
inside = SimpleRouter()
inside.register("articles", inventory.ArticleViewSet, "article")
inside.register("devices", inventory.DeviceViewSet, "device")
inside.register("locations", inventory.LocationViewSet, "location")
inside.register("recipients", inventory.RecipientViewSet, "recipient")
inside.register("bookings", inventory.BookingViewSet, "booking")
inside.register("members", inventory.MemberViewSet, "member")

urlpatterns = [
    path("api/info/", accounts.InfoView.as_view()),
    path("api/auth/login/", accounts.LoginView.as_view()),
    path("api/auth/register/", accounts.RegisterView.as_view()),
    path("api/auth/recover/", accounts.RecoverView.as_view()),
    path("api/auth/recovery-code/", accounts.RecoveryView.as_view()),
    path("api/auth/pair/", accounts.PairView.as_view()),
    path("api/auth/pair/claim/", accounts.ClaimView.as_view()),
    path("api/auth/logout/", accounts.LogoutView.as_view()),
    path("api/auth/me/", accounts.MeView.as_view()),
    path("api/auth/password/", accounts.PasswordView.as_view()),
    path("api/auth/two-factor/", accounts.TwoFactorView.as_view()),
    path("api/warehouses/join/", inventory.JoinView.as_view()),
    path("api/w/<int:warehouse>/overview/", inventory.Overview.as_view()),
    path("api/w/<int:warehouse>/places/", inventory.PlaceTree.as_view()),
    path("api/w/<int:warehouse>/lookup/", inventory.DeviceByNumber.as_view()),
    path("api/w/<int:warehouse>/photos/<int:pk>/", inventory.PhotoView.as_view()),
    path("api/w/<int:warehouse>/identify/", inventory.IdentifyView.as_view()),
    path("api/w/<int:warehouse>/leave/", inventory.LeaveView.as_view()),
    path("api/w/<int:warehouse>/", include(inside.urls)),
    path("api/", include(router.urls)),
    path("", include("website.urls")),
]
