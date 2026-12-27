from ipaddress import ip_address, ip_network

from django.conf import settings

# Veröffentlicht unter https://www.cloudflare.com/ips/
CLOUDFLARE = [ip_network(n) for n in (
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
    "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
    "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
    "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
    "2a06:98c0::/29", "2c0f:f248::/32",
)]


def parse(value):
    try:
        return ip_address(value.strip())
    except ValueError:
        return None


def client_ip(request):
    """Weitergereichte Adressen zählen nur vom eigenen Proxy, die von Cloudflare nur aus dessen Netzen."""
    remote = request.META.get("REMOTE_ADDR", "")
    if not settings.TRUSTED_PROXY or remote != settings.TRUSTED_PROXY:
        return remote
    peer = parse(request.META.get("HTTP_X_FORWARDED_FOR", "").split(",")[-1])
    if peer is None:
        return remote
    if any(peer in network for network in CLOUDFLARE):
        visitor = parse(request.META.get("HTTP_CF_CONNECTING_IP", ""))
        if visitor:
            return str(visitor)
    return str(peer)
