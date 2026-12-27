from rest_framework.throttling import SimpleRateThrottle

from .ip import client_ip


class ByAddress(SimpleRateThrottle):
    """Zählt je IP-Adresse und Serverprozess. Das bremst Automaten, Menschen merken nichts davon."""

    def get_cache_key(self, request, view):
        return f"{self.scope}:{client_ip(request)}"


class RegisterThrottle(ByAddress):
    scope = "register"


class CodeThrottle(ByAddress):
    scope = "code"
