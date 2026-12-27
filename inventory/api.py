from datetime import timedelta

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework import mixins, serializers, viewsets
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from . import services
from .models import Article, Booking, Device, Location, Recipient


class Pages(PageNumberPagination):
    page_size = 50
    page_size_query_param = "size"
    max_page_size = 500


class ModelRules(serializers.ModelSerializer):
    """Prüft auch die Regeln, die am Modell stehen (eindeutige Namen ohne Groß/Klein usw.)."""

    def validate(self, data):
        obj = self.Meta.model()
        if self.instance:
            for field in self.instance._meta.concrete_fields:
                setattr(obj, field.attname, getattr(self.instance, field.attname))
            obj._state.adding = False
        for name, value in data.items():
            setattr(obj, name, value)
        try:
            obj.full_clean()
        except DjangoValidationError as error:
            raise serializers.ValidationError(serializers.as_serializer_error(error))
        return data


class LocationSerializer(ModelRules):
    label = serializers.CharField(read_only=True)

    class Meta:
        model = Location
        fields = ["id", "room", "shelf", "compartment", "label"]
        validators = []


class RecipientSerializer(ModelRules):
    devices = serializers.IntegerField(source="device_count", read_only=True, default=0)

    class Meta:
        model = Recipient
        fields = ["id", "kind", "name", "devices"]
        validators = []


class ArticleSerializer(ModelRules):
    stock = serializers.SerializerMethodField()

    class Meta:
        model = Article
        fields = ["id", "name", "category", "kind", "min_stock", "stock"]
        validators = []

    def get_stock(self, article):
        if article.kind == Article.Kind.DEVICE:
            count = getattr(article, "in_stock", None)
            return article.devices.filter(status=Device.Status.IN_STOCK).count() if count is None else count
        totals = self.context.get("totals")
        return totals.get(article.pk, 0) if totals is not None else sum(services.stock_by_location(article).values())


class DeviceSerializer(ModelRules):
    article_name = serializers.CharField(source="article.name", read_only=True)
    category = serializers.CharField(source="article.category", read_only=True)
    location_label = serializers.CharField(source="location.label", read_only=True, default="")
    recipient_name = serializers.CharField(source="recipient.name", read_only=True, default="")

    class Meta:
        model = Device
        fields = [
            "id", "article", "article_name", "category", "inventory_number", "serial_number", "status",
            "location", "location_label", "recipient", "recipient_name", "purchased_on", "warranty_until",
        ]
        read_only_fields = ["status", "recipient"]
        validators = []

    def validate_inventory_number(self, value):
        if "/" in value:
            raise serializers.ValidationError("Schrägstriche sind hier nicht erlaubt.")
        return value

    def validate(self, data):
        if self.instance:
            data.pop("location", None)  # den Ort ändern nur Buchungen
        elif not data.get("location"):
            raise serializers.ValidationError({"location": ["Bitte einen Lagerplatz wählen."]})
        return super().validate(data)

    def create(self, data):
        return services.create_device(user=self.context["request"].user, **data)


class BookingSerializer(serializers.ModelSerializer):
    username = serializers.CharField(source="user.username", read_only=True)
    article_name = serializers.CharField(source="article.name", read_only=True)
    inventory_number = serializers.CharField(source="device.inventory_number", read_only=True, default="")
    source_label = serializers.CharField(source="source.label", read_only=True, default="")
    target_label = serializers.CharField(source="target.label", read_only=True, default="")
    recipient_name = serializers.CharField(source="recipient.name", read_only=True, default="")

    class Meta:
        model = Booking
        fields = [
            "id", "created_at", "username", "kind", "article", "article_name", "device", "inventory_number",
            "quantity", "source", "source_label", "target", "target_label", "recipient", "recipient_name",
            "status", "note",
        ]
        extra_kwargs = {"article": {"required": False}}

    def create(self, data):
        try:
            return services.book(user=self.context["request"].user, **data)
        except DjangoValidationError as error:
            raise serializers.ValidationError(serializers.as_serializer_error(error))


class Editable(
    mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
    mixins.UpdateModelMixin, viewsets.GenericViewSet,
):
    pagination_class = Pages
    search = ()

    def filter_queryset(self, queryset):
        for word in self.request.query_params.get("q", "").split():
            match = Q()
            for field in self.search:
                match |= Q(**{f"{field}__icontains": word})
            queryset = queryset.filter(match)
        return queryset

    def pick(self, queryset, *names):
        for name in names:
            value = self.request.query_params.get(name, "")
            if value and (value.isdigit() or name in ("kind", "status")):
                queryset = queryset.filter(**{name: value})
        return queryset


class LocationViewSet(Editable):
    queryset = Location.objects.all()
    serializer_class = LocationSerializer
    search = ("room", "shelf", "compartment")


class RecipientViewSet(Editable):
    queryset = Recipient.objects.annotate(device_count=Count("devices")).order_by("name")
    serializer_class = RecipientSerializer
    search = ("name",)


class ArticleViewSet(Editable):
    serializer_class = ArticleSerializer
    search = ("name", "category")

    def get_queryset(self):
        in_stock = Count("devices", filter=Q(devices__status=Device.Status.IN_STOCK))
        return self.pick(Article.objects.annotate(in_stock=in_stock).order_by("name"), "kind")

    def get_serializer_context(self):
        context = super().get_serializer_context()
        if self.action == "list":
            context["totals"] = services.material_totals()
        return context

    def retrieve(self, request, *args, **kwargs):
        article = self.get_object()
        data = self.get_serializer(article).data
        stock = services.stock_by_location(article) if article.kind == Article.Kind.MATERIAL else {}
        places = Location.objects.in_bulk(stock)
        data["places"] = [
            {"location": pk, "label": str(place), "quantity": stock[pk]} for pk, place in places.items()
        ]
        return Response(data)


class DeviceViewSet(Editable):
    serializer_class = DeviceSerializer
    search = (
        "inventory_number", "serial_number", "article__name", "article__category", "recipient__name",
        "location__room", "location__shelf", "location__compartment",
    )

    def get_queryset(self):
        devices = Device.objects.select_related("article", "location", "recipient")
        return self.pick(devices, "status", "article", "location", "recipient")


class DeviceByNumber(APIView):
    """Für den Scanner: findet Inventar- oder Seriennummer exakt."""

    def get(self, request):
        number = request.query_params.get("number", "").strip()
        devices = Device.objects.select_related("article", "location", "recipient")
        device = devices.filter(inventory_number__iexact=number).first() if number else None
        if not device and number:
            matches = devices.filter(serial_number__iexact=number)[:2]
            device = matches[0] if len(matches) == 1 else None
        if not device:
            return Response({"detail": f"Kein Gerät mit der Nummer {number}."}, status=404)
        return Response(DeviceSerializer(device, context={"request": request}).data)


class BookingViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    serializer_class = BookingSerializer
    pagination_class = Pages

    def get_queryset(self):
        bookings = Booking.objects.select_related("user", "article", "device", "source", "target", "recipient")
        return Editable.pick(self, bookings, "device", "article", "recipient", "kind")


class Overview(APIView):
    def get(self, request):
        today = timezone.localdate()
        counts = dict(Device.objects.order_by().values_list("status").annotate(Count("pk")))
        totals = services.material_totals()
        low = []
        in_stock = Count("devices", filter=Q(devices__status=Device.Status.IN_STOCK))
        for article in Article.objects.filter(min_stock__gt=0).annotate(in_stock=in_stock):
            stock = article.in_stock if article.kind == Article.Kind.DEVICE else totals.get(article.pk, 0)
            if stock < article.min_stock:
                low.append({"id": article.pk, "name": article.name, "stock": stock, "min_stock": article.min_stock})

        warranty = (
            Device.objects.exclude(status=Device.Status.RETIRED)
            .filter(warranty_until__range=(today, today + timedelta(days=60)))
            .select_related("article").order_by("warranty_until")[:10]
        )

        # Regalansicht: was liegt in welchem Fach.
        places = {
            place.pk: {"id": place.pk, "room": place.room, "shelf": place.shelf, "compartment": place.compartment,
                       "devices": [], "materials": []}
            for place in Location.objects.all()
        }
        for device in Device.objects.filter(location__isnull=False).select_related("article"):
            places[device.location_id]["devices"].append(
                {"id": device.pk, "number": device.inventory_number, "name": device.article.name,
                 "category": device.article.category, "status": device.status}
            )
        amounts = {}
        moves = Booking.objects.filter(device=None).order_by()
        for field, sign in (("target", 1), ("source", -1)):
            for place, article, name, quantity in moves.filter(**{f"{field}__isnull": False}).values_list(
                field, "article", "article__name", "quantity"
            ):
                key = (place, article, name)
                amounts[key] = amounts.get(key, 0) + sign * quantity
        for (place, article, name), quantity in amounts.items():
            if quantity:
                places[place]["materials"].append({"id": article, "name": name, "quantity": quantity})

        recent = BookingViewSet.get_queryset(self)[:8]
        return Response({
            "counts": {status: counts.get(status, 0) for status in Device.Status.values},
            "low": low,
            "warranty": [
                {"id": d.pk, "number": d.inventory_number, "name": d.article.name, "until": d.warranty_until}
                for d in warranty
            ],
            "places": list(places.values()),
            "recent": BookingSerializer(recent, many=True).data,
        })
