from django.urls import path

from . import views

urlpatterns = [
    path("health/", views.health),
    path("d/<path:number>", views.label),
    path("verbinden/", views.connect),
    path("", views.page),
    path("<slug:name>/", views.page),
]
