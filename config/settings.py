import os
from datetime import timedelta
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

# Debug ist aus, solange es nicht ausdrücklich eingeschaltet wird.
DEBUG = os.environ.get("DJANGO_DEBUG") == "1"
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or ("nur-fuer-entwicklung" if DEBUG else "")
ALLOWED_HOSTS = os.environ.get("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
TRUSTED_PROXY = os.environ.get("TRUSTED_PROXY", "")

# Eigene Server bleiben zu, bis der Betreiber die Registrierung öffnet.
REGISTRATION_OPEN = os.environ.get("REGISTRATION_OPEN") == "1"
# Die Website mit Doku und Lizenzen gehört zum Renoro-Server. Ohne sie zeigt der Server nur, dass er läuft.
WEBSITE = os.environ.get("WEBSITE") == "1"
MAX_WAREHOUSES = int(os.environ.get("MAX_WAREHOUSES") or 10)
MAX_PHOTOS = int(os.environ.get("MAX_PHOTOS") or 1000)
# Modellnummern vom Foto in der Produktdatenbank von UPCitemdb nachschlagen, 0 schaltet das ab
PRODUCT_LOOKUP = os.environ.get("PRODUCT_LOOKUP") != "0"
# Für Impressum und Datenschutz der Website
LEGAL = {key: os.environ.get(f"LEGAL_{key.upper()}", "") for key in ("name", "address", "email")}
DATA_UPLOAD_MAX_MEMORY_SIZE = 9 * 1024 * 1024  # ein Foto als Base64

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.staticfiles",
    "django_otp",
    "django_otp.plugins.otp_totp",
    "rest_framework",
    "axes",
    "accounts",
    "inventory",
    "website",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.csp.ContentSecurityPolicyMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "axes.middleware.AxesMiddleware",  # muss zuletzt stehen
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [{"BACKEND": "django.template.backends.django.DjangoTemplates", "APP_DIRS": True}]

if os.environ.get("POSTGRES_PASSWORD"):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": "lager",
            "USER": "lager",
            "PASSWORD": os.environ["POSTGRES_PASSWORD"],
            "HOST": os.environ.get("POSTGRES_HOST", "db"),
        }
    }
else:  # lokale Entwicklung ohne PostgreSQL
    DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": BASE_DIR / "dev.sqlite3"}}

AUTH_USER_MODEL = "accounts.User"
AUTHENTICATION_BACKENDS = [
    "axes.backends.AxesStandaloneBackend",
    "django.contrib.auth.backends.ModelBackend",
]
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator", "OPTIONS": {"min_length": 12}},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]
OTP_TOTP_ISSUER = "Renoro Lager"

# Nach 5 Fehlversuchen ist die IP-Adresse 15 Minuten gesperrt.
AXES_FAILURE_LIMIT = 5
AXES_COOLOFF_TIME = timedelta(minutes=15)
AXES_DISABLE_ACCESS_LOG = True  # erfolgreiche Anmeldungen merken wir uns nicht
AXES_LOCKOUT_PARAMETERS = ["ip_address"]
AXES_CLIENT_IP_CALLABLE = "accounts.ip.client_ip"
AXES_LOCKOUT_CALLABLE = "accounts.api.locked_response"

LANGUAGE_CODE = "de-de"
TIME_ZONE = "Europe/Berlin"
USE_TZ = True
STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
if not DEBUG:
    STORAGES = {
        "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
        "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
    }

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = True
    SECURE_REDIRECT_EXEMPT = [r"^health/$"]
    SECURE_HSTS_SECONDS = 60 * 60 * 24 * 30

SECURE_CSP = {
    "default-src": ["'self'"],
    "img-src": ["'self'", "data:"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "frame-ancestors": ["'none'"],
}

APP_TOKEN_MAX_IDLE = timedelta(days=30)
REST_FRAMEWORK = {
    "NON_FIELD_ERRORS_KEY": "__all__",
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "accounts.auth.AppTokenAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["accounts.auth.SignedIn"],
    "DEFAULT_THROTTLE_RATES": {"register": "10/hour", "code": "30/hour", "identify": "300/hour"},
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "TEST_REQUEST_DEFAULT_FORMAT": "json",
}
