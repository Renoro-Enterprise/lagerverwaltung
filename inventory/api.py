from datetime import timedelta

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, OuterRef, Q, Subquery
from django.db.models.functions import Coalesce
from django.http import Http404
from django.utils import timezone
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import SAFE_METHODS
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts import codes
from accounts.throttle import CodeThrottle, IdentifyThrottle

from . import identify, photos, services
from .models import (
    Article, Booking, Device, Invite, Location, Membership, Photo, Recipient, Role, Team, TeamMember, Warehouse,
)


class Pages(PageNumberPagination):
    page_size = 50
    page_size_query_param = "size"
    max_page_size = 500


def guarded(function, *args, **kwargs):
    """Regelverstöße aus den Modellen und Diensten werden zu Fehlern an den Feldern."""
    try:
        return function(*args, **kwargs)
    except DjangoValidationError as error:
        raise serializers.ValidationError(serializers.as_serializer_error(error))


class ModelRules(serializers.ModelSerializer):
    """Prüft auch die Regeln, die am Modell stehen (eindeutige Namen ohne Groß/Klein usw.)."""

    def get_fields(self):
        fields = super().get_fields()
        warehouse = self.context.get("warehouse")
        for field in fields.values():
            # Verweise dürfen nie auf ein fremdes Lager zeigen.
            if isinstance(field, serializers.PrimaryKeyRelatedField) and field.queryset is not None:
                field.queryset = field.queryset.filter(warehouse=warehouse)
        return fields

    def validate(self, data):
        obj = self.Meta.model()
        if self.instance:
            for field in self.instance._meta.concrete_fields:
                setattr(obj, field.attname, getattr(self.instance, field.attname))
            obj._state.adding = False
        elif "warehouse" in self.context and hasattr(self.Meta.model, "warehouse"):
            obj.warehouse = self.context["warehouse"]
        for name, value in data.items():
            if name in self.Meta.fields and not getattr(self.fields[name], "virtual", False):
                setattr(obj, name, value)
        guarded(obj.full_clean)
        return data


class Virtual(serializers.IntegerField):
    """Kein Feld am Modell, sondern ein Auftrag an die Buchungen."""

    virtual = True


class ExtraField(serializers.JSONField):
    def to_internal_value(self, data):
        if not isinstance(data, dict):
            raise serializers.ValidationError("Das Format stimmt nicht.")
        known = {f["key"] for f in self.context["warehouse"].fields}
        return {key: str(value)[:500] for key, value in data.items() if key in known and value not in ("", None)}


class SpecSerializer(serializers.Serializer):
    label = serializers.CharField(max_length=40)
    value = serializers.CharField(max_length=120)


# Lager und Mitglieder


class FieldSerializer(serializers.Serializer):
    key = serializers.RegexField(r"^[a-z0-9]{1,20}$")
    label = serializers.CharField(max_length=40)
    type = serializers.ChoiceField(["text", "number", "date"])


class WarehouseSerializer(ModelRules):
    team_name = serializers.CharField(source="team.name", read_only=True, default="")
    role = serializers.SerializerMethodField()
    categories = serializers.ListField(child=serializers.CharField(max_length=60), max_length=100, required=False)
    custom_fields = FieldSerializer(many=True, required=False, source="fields")
    number_digits = serializers.IntegerField(min_value=1, max_value=8, required=False)
    warranty_days = serializers.IntegerField(min_value=0, max_value=730, required=False)

    class Meta:
        model = Warehouse
        fields = [
            "id", "name", "mode", "role", "team", "team_name", "use_places", "use_labels", "use_recipients", "use_history",
            "number_prefix", "number_digits", "warranty_days", "categories", "custom_fields",
        ]

    def get_fields(self):
        fields = serializers.ModelSerializer.get_fields(self)  # ein Team gehört zu keinem Lager
        # Nur eigene Teams, und nur solche, in denen man mehr als zusehen darf.
        mine = Q(memberships__in=self.context["request"].user.team_memberships.exclude(role=Role.VIEWER))
        if isinstance(self.instance, Warehouse) and self.instance.team_id:
            mine |= Q(pk=self.instance.team_id)
        fields["team"].queryset = Team.objects.filter(mine).distinct()
        return fields

    def get_role(self, warehouse):
        return getattr(warehouse, "my_role", Role.ADMIN)

    def validate_custom_fields(self, value):
        if len(value) > 20 or len({f["key"] for f in value}) != len(value):
            raise serializers.ValidationError("Höchstens 20 verschiedene Felder.")
        return [dict(f) for f in value]

    def validate(self, data):
        obj = self.instance or Warehouse()
        mode = data.get("mode", obj.mode)
        if mode == Warehouse.Mode.COMPANY:
            data["use_places"] = True
        elif self.instance and not self.instance.is_home and self.instance.devices.exists():
            raise serializers.ValidationError({"mode": ["In diesem Lager gibt es Geräte mit Inventarnummer, deshalb bleibt es ein Firmenlager."]})
        return data


class WarehouseViewSet(viewsets.ModelViewSet):
    serializer_class = WarehouseSerializer

    def get_queryset(self):
        return Warehouse.visible_to(self.request.user)

    def get_object(self):
        warehouse = super().get_object()
        if self.request.method not in SAFE_METHODS and warehouse.my_role != Role.ADMIN:
            raise PermissionDenied("Das darf nur, wer dieses Lager verwaltet.")
        return warehouse

    @transaction.atomic
    def perform_create(self, serializer):
        user = self.request.user
        if user.memberships.filter(role=Role.ADMIN).count() >= settings.MAX_WAREHOUSES:
            raise serializers.ValidationError({"__all__": [f"Mehr als {settings.MAX_WAREHOUSES} eigene Lager gehen nicht."]})
        Membership.objects.create(user=user, warehouse=serializer.save(), role=Role.ADMIN)

    @transaction.atomic
    def perform_update(self, serializer):
        warehouse = serializer.save()
        if not warehouse.team_id:
            services.keep_managed(warehouse, self.request.user)

    def perform_destroy(self, warehouse):
        if self.request.data.get("name") != warehouse.name:
            raise serializers.ValidationError({"name": ["Bitte den Namen des Lagers genau eingeben."]})
        services.delete_warehouse(warehouse)


class JoinView(APIView):
    throttle_classes = [CodeThrottle]

    @transaction.atomic
    def post(self, request):
        invite = Invite.find(codes.digest(request.data.get("code", "")))
        if not invite:
            raise serializers.ValidationError({"code": ["Dieser Code gilt nicht oder ist abgelaufen."]})
        target = invite.team or invite.warehouse
        _, new = target.memberships.get_or_create(user=request.user, defaults={"role": invite.role})
        if new:
            invite.delete()
        if invite.team:
            first = target.warehouses.first()
            return Response({"id": first and first.pk, "name": target.name, "team": target.pk})
        return Response({"id": target.pk, "name": target.name})


def new_invite(target, role):
    if role not in Role.values:
        raise serializers.ValidationError({"role": ["Diese Rechte gibt es nicht."]})
    target.invites.filter(expires_at__lt=timezone.now()).delete()
    code = codes.new(4)
    invite = target.invites.create(role=role, digest=codes.digest(code), expires_at=timezone.now() + timedelta(days=7))
    return Response({"code": code, "expires_at": invite.expires_at}, status=201)


class TeamMemberSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True)

    class Meta:
        model = TeamMember
        fields = ["id", "username", "role", "user"]
        read_only_fields = ["user"]


class TeamSerializer(ModelRules):
    role = serializers.SerializerMethodField()
    members = TeamMemberSerializer(source="memberships", many=True, read_only=True)
    warehouses = serializers.SerializerMethodField()

    class Meta:
        model = Team
        fields = ["id", "name", "role", "members", "warehouses"]

    def get_role(self, team):
        me = self.context["request"].user.pk
        return next(m.role for m in team.memberships.all() if m.user_id == me)

    def get_warehouses(self, team):
        return [{"id": w.pk, "name": w.name, "mode": w.mode} for w in team.warehouses.all()]


class TeamViewSet(viewsets.ModelViewSet):
    """Ein fremdes Team gibt es nicht (404). Ändern und einladen darf nur, wer das Team verwaltet."""

    serializer_class = TeamSerializer
    open_actions = {"leave"}

    def get_queryset(self):
        return Team.objects.filter(memberships__user=self.request.user).prefetch_related("memberships__user", "warehouses")

    def get_object(self):
        team = super().get_object()
        if self.request.method not in SAFE_METHODS and self.action not in self.open_actions:
            if not team.memberships.filter(user=self.request.user, role=Role.ADMIN).exists():
                raise PermissionDenied("Das darf nur, wer dieses Team verwaltet.")
        return team

    @transaction.atomic
    def perform_create(self, serializer):
        user = self.request.user
        if user.team_memberships.filter(role=Role.ADMIN).count() >= settings.MAX_WAREHOUSES:
            raise serializers.ValidationError({"__all__": [f"Mehr als {settings.MAX_WAREHOUSES} eigene Teams gehen nicht."]})
        TeamMember.objects.create(user=user, team=serializer.save(), role=Role.ADMIN)

    @transaction.atomic
    def perform_destroy(self, team):
        services.delete_team(team, self.request.user)

    def keep_an_admin(self, team, member):
        if not team.memberships.filter(role=Role.ADMIN).exclude(pk=member.pk).exists():
            raise serializers.ValidationError({"__all__": ["Mindestens eine Person muss das Team verwalten. Gib zuerst jemand anderem die Rechte oder lösche das Team."]})

    @action(detail=True, methods=["post"])
    def invite(self, request, pk=None):
        return new_invite(self.get_object(), request.data.get("role", Role.MEMBER))

    @action(detail=True, methods=["patch", "delete"], url_path=r"members/(?P<member>\d+)")
    def member(self, request, pk=None, member=None):
        team = self.get_object()
        person = team.memberships.filter(pk=member).first()
        if not person:
            raise Http404
        if request.method == "DELETE":
            self.keep_an_admin(team, person)
            person.delete()
            return Response(status=204)
        serializer = TeamMemberSerializer(person, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        if serializer.validated_data.get("role", person.role) != Role.ADMIN:
            self.keep_an_admin(team, person)
        serializer.save()
        return Response(serializer.data)

    @action(detail=True, methods=["post"])
    def leave(self, request, pk=None):
        team = self.get_object()
        person = team.memberships.get(user=request.user)
        self.keep_an_admin(team, person)
        person.delete()
        return Response(status=204)

    @action(detail=True)
    def activity(self, request, pk=None):
        """Die letzten Buchungen aus allen Lagern des Teams."""
        bookings = Booking.objects.filter(warehouse__team=self.get_object(), warehouse__use_history=True)
        bookings = bookings.select_related("user", "article", "device", "recipient", "warehouse")[:12]
        lines = BookingSerializer(bookings, many=True, context={"request": request}).data
        return Response([{**line, "warehouse": b.warehouse_id, "warehouse_name": b.warehouse.name} for line, b in zip(lines, bookings)])


class InWarehouse:
    """Alles unter /api/w/<Lager>/. Wer kein Mitglied ist, erfährt nicht einmal, dass es das Lager gibt."""

    admin_only = False

    def check_permissions(self, request):
        super().check_permissions(request)
        warehouse = Warehouse.visible_to(request.user).filter(pk=self.kwargs["warehouse"]).first()
        if not warehouse:
            raise Http404
        self.warehouse, self.role = warehouse, warehouse.my_role
        if self.admin_only and self.role != Role.ADMIN:
            raise PermissionDenied("Das darf nur, wer dieses Lager verwaltet.")
        if self.role == Role.VIEWER and request.method not in SAFE_METHODS:
            raise PermissionDenied("Du darfst dieses Lager nur ansehen.")

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "warehouse": self.warehouse}


class MemberSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True)

    class Meta:
        model = Membership
        fields = ["id", "username", "role", "user"]
        read_only_fields = ["user"]


class MemberViewSet(InWarehouse, mixins.ListModelMixin, mixins.UpdateModelMixin, mixins.DestroyModelMixin, viewsets.GenericViewSet):
    serializer_class = MemberSerializer
    admin_only = True

    def get_queryset(self):
        return self.warehouse.memberships.select_related("user")

    def keep_an_admin(self, member):
        if not self.warehouse.team_id and not self.warehouse.memberships.filter(role=Role.ADMIN).exclude(pk=member.pk).exists():
            raise serializers.ValidationError({"__all__": ["Mindestens eine Person muss das Lager verwalten."]})

    def perform_update(self, serializer):
        if serializer.validated_data.get("role") != Role.ADMIN:
            self.keep_an_admin(serializer.instance)
        serializer.save()

    def perform_destroy(self, member):
        self.keep_an_admin(member)
        member.delete()

    @action(detail=False, methods=["post"])
    def invite(self, request, warehouse=None):
        return new_invite(self.warehouse, request.data.get("role", Role.MEMBER))


class LeaveView(InWarehouse, APIView):
    """Austreten darf jeder, auch wer nur ansehen darf."""

    def check_permissions(self, request):
        try:
            super().check_permissions(request)
        except PermissionDenied:
            if not hasattr(self, "warehouse"):
                raise

    def post(self, request, warehouse):
        member = self.warehouse.memberships.filter(user=request.user).first()
        if not member:
            raise serializers.ValidationError({"__all__": [f"Du bist über das Team „{self.warehouse.team.name}“ in diesem Lager. Verlassen kannst du das Team."]})
        others = self.warehouse.memberships.exclude(pk=member.pk)
        if not self.warehouse.team_id and member.role == Role.ADMIN and not others.filter(role=Role.ADMIN).exists():
            raise serializers.ValidationError({"__all__": ["Du verwaltest dieses Lager als Einziger. Du kannst es löschen oder zuerst jemand anderem die Rechte geben."]})
        member.delete()
        return Response(status=204)


# Bestand


class LocationSerializer(ModelRules):
    label = serializers.CharField(source="path", read_only=True)

    class Meta:
        model = Location
        fields = ["id", "parent", "kind", "name", "label"]
        validators = []

    def validate_kind(self, value):
        if value == Location.Kind.NONE and not (self.instance and self.instance.kind == value):
            raise serializers.ValidationError("Diese Art gibt es nicht.")
        return value


class RecipientSerializer(ModelRules):
    devices = serializers.IntegerField(source="device_count", read_only=True, default=0)

    class Meta:
        model = Recipient
        fields = ["id", "kind", "name", "devices"]
        validators = []


class ArticleSerializer(ModelRules):
    stock = serializers.SerializerMethodField()
    lent = serializers.SerializerMethodField()
    places = serializers.SerializerMethodField()
    photo = serializers.IntegerField(source="photo_id", read_only=True, default=None)
    extra = ExtraField(required=False)
    specs = SpecSerializer(many=True, required=False)
    quantity = Virtual(write_only=True, required=False, min_value=0, max_value=1_000_000)
    location = serializers.PrimaryKeyRelatedField(write_only=True, required=False, allow_null=True, queryset=Location.objects.all())

    class Meta:
        model = Article
        fields = [
            "id", "name", "category", "kind", "min_stock", "note", "extra", "specs", "stock", "lent", "places", "photo",
            "quantity", "location",
        ]
        validators = []

    def validate_specs(self, value):
        if len(value) > 20:
            raise serializers.ValidationError("Höchstens 20 Angaben.")
        return [dict(spec) for spec in value]

    def get_stock(self, article):
        if article.kind == Article.Kind.DEVICE:
            count = getattr(article, "in_stock", None)
            return article.devices.filter(status=Device.Status.IN_STOCK).count() if count is None else count
        return sum(self.amounts(article).values())

    def amounts(self, article):
        table = self.context.get("stock")
        return table.get(article.pk, {}) if table is not None else services.stock_by_location(article)

    def get_places(self, article):
        labels = self.context.get("labels")
        amounts = self.amounts(article) if article.kind == Article.Kind.MATERIAL else {}
        if labels is None:
            labels = dict(Location.objects.filter(pk__in=amounts).values_list("pk", "path"))
        return [{"location": pk, "label": labels.get(pk, ""), "quantity": n} for pk, n in amounts.items()]

    def get_lent(self, article):
        table = self.context.get("lent")
        if table is None:
            table = services.lent_table(article.warehouse, article=article)
        return [{"recipient": pk, "name": name, "quantity": n} for (pk, name), n in table.get(article.pk, {}).items()]

    def validate(self, data):
        # Menge und Ort gehören nicht zum Artikel, sie werden gebucht.
        orders = {key: data.pop(key) for key in ("quantity", "location") if key in data}
        warehouse = self.context["warehouse"]
        if warehouse.is_home:
            data["kind"] = Article.Kind.MATERIAL
        data = super().validate(data)
        kind = data.get("kind", self.instance.kind if self.instance else Article.Kind.DEVICE)
        if kind != Article.Kind.MATERIAL:
            orders = {}
        if not warehouse.is_home:
            if self.instance:
                orders = {}  # in der Firma ändern nur Buchungen den Bestand
            elif orders.get("quantity") and not orders.get("location"):
                raise serializers.ValidationError({"location": ["Bitte einen Ort wählen."]})
        return {**data, "orders": orders}

    def save_with_orders(self, article, orders):
        if orders:
            guarded(services.arrange, user=self.context["request"].user, article=article, **orders)
        return article

    @transaction.atomic
    def create(self, data):
        orders = data.pop("orders")
        return self.save_with_orders(super().create({**data, "warehouse": self.context["warehouse"]}), orders)

    @transaction.atomic
    def update(self, article, data):
        orders = data.pop("orders")
        return self.save_with_orders(super().update(article, data), orders)


class DeviceSerializer(ModelRules):
    article_name = serializers.CharField(source="article.name", read_only=True)
    category = serializers.CharField(source="article.category", read_only=True)
    specs = serializers.JSONField(source="article.specs", read_only=True)
    location_label = serializers.CharField(source="location.path", read_only=True, default="")
    recipient_name = serializers.CharField(source="recipient.name", read_only=True, default="")
    photo = serializers.IntegerField(source="photo_id", read_only=True, default=None)
    extra = ExtraField(required=False)

    class Meta:
        model = Device
        fields = [
            "id", "article", "article_name", "category", "inventory_number", "serial_number", "status",
            "location", "location_label", "recipient", "recipient_name", "purchased_on", "warranty_until",
            "note", "extra", "specs", "photo",
        ]
        read_only_fields = ["status", "recipient"]
        validators = []

    def validate(self, data):
        if self.context["warehouse"].is_home:
            raise serializers.ValidationError("Zuhause gibt es keine Inventarnummern.")
        if self.instance:
            data.pop("location", None)  # den Ort ändern nur Buchungen
        elif not data.get("location"):
            raise serializers.ValidationError({"location": ["Bitte einen Ort wählen."]})
        return super().validate(data)

    def create(self, data):
        return services.create_device(user=self.context["request"].user, **data)


class BookingSerializer(ModelRules):
    username = serializers.CharField(source="user.username", read_only=True, default="gelöschtes Konto")
    article_name = serializers.CharField(source="article.name", read_only=True)
    inventory_number = serializers.CharField(source="device.inventory_number", read_only=True, default="")
    recipient_name = serializers.CharField(source="recipient.name", read_only=True, default="")

    class Meta:
        model = Booking
        fields = [
            "id", "created_at", "username", "kind", "article", "article_name", "device", "inventory_number",
            "quantity", "source", "source_label", "target", "target_label", "recipient", "recipient_name",
            "status", "note",
        ]
        read_only_fields = ["source_label", "target_label"]
        extra_kwargs = {"article": {"required": False}}

    def validate(self, data):
        return data  # die Regeln stehen in services.book

    def create(self, data):
        warehouse = self.context["warehouse"]
        if warehouse.is_home and data["kind"] == Booking.Kind.RETURN and not data.get("target"):
            data["target"] = warehouse.default_place()
        return guarded(services.book, user=self.context["request"].user, **data)


class Editable(
    InWarehouse, mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
    mixins.UpdateModelMixin, viewsets.GenericViewSet,
):
    pagination_class = Pages
    search = ()

    def filter_queryset(self, queryset):
        if self.action != "list":
            return queryset
        for word in self.request.query_params.get("q", "").split():
            match = Q()
            for field in self.search:
                match |= Q(**{f"{field}__icontains": word})
            queryset = queryset.filter(match)
        return queryset

    def pick(self, queryset, *names):
        for name in names:
            value = self.request.query_params.get(name, "")
            if value and (value.isdigit() or name in ("kind", "status", "category")):
                queryset = queryset.filter(**{name: value})
        return queryset

    def perform_create(self, serializer):
        serializer.save(warehouse=self.warehouse)


class LocationViewSet(Editable):
    serializer_class = LocationSerializer
    search = ("path",)

    def get_queryset(self):
        return self.warehouse.locations.select_related("parent")

    def destroy(self, request, *args, **kwargs):
        guarded(services.delete_place, self.get_object())
        return Response(status=204)


class RecipientViewSet(Editable):
    serializer_class = RecipientSerializer
    search = ("name",)

    def get_queryset(self):
        return self.warehouse.recipients.annotate(device_count=Count("devices")).order_by("name")

    def retrieve(self, request, *args, **kwargs):
        person = self.get_object()
        table = services.lent_table(self.warehouse, recipient=person)
        names = dict(Article.objects.filter(pk__in=table).values_list("pk", "name"))
        items = [{"id": pk, "name": names[pk], "quantity": sum(people.values())} for pk, people in table.items() if people]
        return Response({**self.get_serializer(person).data, "materials": items})


def newest_photo(**owner):
    return Subquery(Photo.objects.filter(**owner).order_by("-pk").values("pk")[:1])


class PhotoActions:
    """Fotos hängen an Artikeln und Geräten auf dieselbe Weise."""

    owner = ""

    @action(detail=True, methods=["get", "post"])
    def photos(self, request, pk=None, warehouse=None):
        thing = self.get_object()
        if request.method == "GET":
            return Response(list(thing.photos.values_list("pk", flat=True)))
        if self.warehouse.photos.count() >= settings.MAX_PHOTOS:
            raise serializers.ValidationError({"photo": [f"Mehr als {settings.MAX_PHOTOS} Fotos passen nicht in ein Lager."]})
        images = guarded(photos.read, request.data.get("photo", ""))
        photo = Photo.objects.create(warehouse=self.warehouse, **{self.owner: thing}, **images)
        return Response({"id": photo.pk}, status=201)


class ArticleViewSet(PhotoActions, Editable):
    serializer_class = ArticleSerializer
    search = ("name", "category", "note", "specs")
    owner = "article"

    def get_queryset(self):
        in_stock = Count("devices", filter=Q(devices__status=Device.Status.IN_STOCK))
        articles = self.warehouse.articles.annotate(in_stock=in_stock, photo_id=newest_photo(article=OuterRef("pk")))
        return self.pick(articles.order_by("name"), "kind", "category")

    def filter_queryset(self, queryset):
        queryset = super().filter_queryset(queryset)
        if self.action == "list" and self.request.query_params.get("lent"):
            lent = services.lent_table(self.warehouse)
            queryset = queryset.filter(pk__in=[pk for pk, people in lent.items() if people])
        return queryset

    def get_serializer_context(self):
        context = super().get_serializer_context()
        if self.action == "list":
            context["stock"] = services.stock_table(self.warehouse)
            context["lent"] = services.lent_table(self.warehouse)
            context["labels"] = dict(self.warehouse.locations.values_list("pk", "path"))
        return context

    def perform_create(self, serializer):
        serializer.save()

    def destroy(self, request, *args, **kwargs):
        guarded(services.delete_article, self.get_object())
        return Response(status=204)

    @action(detail=False)
    def categories(self, request, warehouse=None):
        used = self.warehouse.articles.exclude(category="").order_by().values_list("category", flat=True).distinct()
        return Response(sorted({*used, *self.warehouse.categories}, key=str.lower))


def devices_of(warehouse):
    photo = Coalesce(newest_photo(device=OuterRef("pk")), newest_photo(article=OuterRef("article")))
    return warehouse.devices.select_related("article", "location", "recipient").annotate(photo_id=photo)


class DeviceViewSet(PhotoActions, Editable):
    serializer_class = DeviceSerializer
    search = (
        "inventory_number", "serial_number", "article__name", "article__category", "recipient__name", "location__path", "note",
    )
    owner = "device"

    def get_queryset(self):
        return self.pick(devices_of(self.warehouse), "status", "article", "location", "recipient")

    def perform_create(self, serializer):
        serializer.save()

    @action(detail=False)
    def next_number(self, request, warehouse=None):
        return Response({"number": services.next_number(self.warehouse)})


class DeviceByNumber(InWarehouse, APIView):
    """Für den Scanner: findet Inventar- oder Seriennummer exakt."""

    def get(self, request, warehouse):
        number = request.query_params.get("number", "").strip()
        devices = devices_of(self.warehouse)
        device = devices.filter(inventory_number__iexact=number).first() if number else None
        if not device and number:
            matches = devices.filter(serial_number__iexact=number)[:2]
            device = matches[0] if len(matches) == 1 else None
        if not device:
            return Response({"detail": f"Kein Gerät mit der Nummer {number}."}, status=404)
        return Response(DeviceSerializer(device, context={"request": request, "warehouse": self.warehouse}).data)


class PhotoView(InWarehouse, APIView):
    def get(self, request, warehouse, pk):
        field = "image" if request.query_params.get("size") == "full" else "thumb"
        data = self.warehouse.photos.filter(pk=pk).values_list(field, flat=True).first()
        if data is None:
            raise Http404
        return Response({"url": photos.as_url(data)})

    def delete(self, request, warehouse, pk):
        self.warehouse.photos.filter(pk=pk).delete()
        return Response(status=204)


class IdentifyView(InWarehouse, APIView):
    """Liest die Modellnummer vom Foto und schlägt sie nach. Gespeichert wird das Foto dabei nicht."""

    throttle_classes = [IdentifyThrottle]

    def post(self, request, warehouse):
        if not identify.available():
            return Response({"detail": "Dieser Server liest keine Modellnummern."}, status=404)
        result = identify.identify(guarded(photos.open_image, request.data.get("photo", "")))
        known = (c for c in self.warehouse.categories if c.lower() == result["category"].lower())
        return Response({**result, "category": next(known, result["category"])})


class BookingViewSet(InWarehouse, mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    serializer_class = BookingSerializer
    pagination_class = Pages

    def get_queryset(self):
        bookings = self.warehouse.bookings.select_related("user", "article", "device", "recipient")
        return Editable.pick(self, bookings, "device", "article", "recipient", "kind")


class PlaceTree(InWarehouse, APIView):
    """Alle Orte mit dem, was darin liegt. Daraus zeichnet die App Räume und Regale."""

    def get(self, request, warehouse):
        places = {
            p.pk: {"id": p.pk, "parent": p.parent_id, "kind": p.kind, "name": p.name, "label": p.path, "devices": [], "materials": []}
            for p in self.warehouse.locations.all()
        }
        for device in devices_of(self.warehouse).filter(location__isnull=False):
            places[device.location_id]["devices"].append({
                "id": device.pk, "number": device.inventory_number, "name": device.article.name,
                "category": device.article.category, "status": device.status, "photo": device.photo_id,
            })
        stock = services.stock_table(self.warehouse)
        articles = self.warehouse.articles.filter(pk__in=stock).annotate(photo_id=newest_photo(article=OuterRef("pk")))
        for article in articles:
            for place, quantity in stock[article.pk].items():
                places[place]["materials"].append({
                    "id": article.pk, "name": article.name, "category": article.category,
                    "quantity": quantity, "photo": article.photo_id,
                })
        return Response(list(places.values()))


class Overview(InWarehouse, APIView):
    def get(self, request, warehouse):
        today = timezone.localdate()
        counts = dict(self.warehouse.devices.order_by().values_list("status").annotate(Count("pk")))
        stock = services.stock_table(self.warehouse)
        low = []
        in_stock = Count("devices", filter=Q(devices__status=Device.Status.IN_STOCK))
        for article in self.warehouse.articles.filter(min_stock__gt=0).annotate(in_stock=in_stock):
            amount = article.in_stock if article.kind == Article.Kind.DEVICE else sum(stock.get(article.pk, {}).values())
            if amount < article.min_stock:
                low.append({"id": article.pk, "name": article.name, "stock": amount, "min_stock": article.min_stock})
        warranty = (
            self.warehouse.devices.exclude(status=Device.Status.RETIRED)
            .filter(warranty_until__range=(today, today + timedelta(days=self.warehouse.warranty_days)))
            .select_related("article").order_by("warranty_until")[:10]
        )
        recent = BookingViewSet.get_queryset(self)[:8]
        return Response({
            "counts": {status: counts.get(status, 0) for status in Device.Status.values},
            "low": low,
            "warranty": [
                {"id": d.pk, "number": d.inventory_number, "name": d.article.name, "until": d.warranty_until}
                for d in warranty
            ],
            "recent": BookingSerializer(recent, many=True, context={"request": request, "warehouse": self.warehouse}).data,
        })
