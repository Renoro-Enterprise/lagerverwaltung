use tauri::Url;

pub const DEFAULT_SERVER: &str = "https://lager.renoro.de";

/// Unverschlüsselt nur zum eigenen Rechner, sonst liefe das Passwort offen durchs Netz.
pub fn server(text: &str) -> Result<String, String> {
    let url = Url::parse(text).map_err(|_| "Das ist keine gültige Adresse.")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "10.0.2.2"));
    match url.scheme() {
        "https" if url.host_str().is_some() => {}
        "http" if local => {}
        _ => return Err("Die Adresse muss mit https:// beginnen.".into()),
    }
    Ok(url.origin().ascii_serialization())
}

/// Die Oberfläche darf nur die Schnittstelle des eingestellten Servers aufrufen.
pub fn api(server: &str, path: &str) -> Result<Url, String> {
    let bad = || "Ungültige Anfrage".to_string();
    if !path.starts_with('/') {
        return Err(bad());
    }
    let url = Url::parse(&format!("{server}/api{path}")).map_err(|_| bad())?;
    let same = url.origin().ascii_serialization() == server;
    if same && url.path().starts_with("/api/") { Ok(url) } else { Err(bad()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_never_travels_unencrypted() {
        assert_eq!(server("https://lager.renoro.de/geraete?x=1").unwrap(), "https://lager.renoro.de");
        assert_eq!(server("http://127.0.0.1:8731").unwrap(), "http://127.0.0.1:8731");
        for bad in ["http://lager.renoro.de", "http://127.0.0.1.example.com", "file:///etc/passwd", "javascript:1", "lager"] {
            assert!(server(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn requests_stay_inside_the_api() {
        let own = "https://lager.renoro.de";
        assert_eq!(api(own, "/devices/?q=a b").unwrap().as_str(), "https://lager.renoro.de/api/devices/?q=a%20b");
        for bad in ["", "devices", "@example.com/", "/../download/x", "/%2e%2e/health/", "/..\\health/"] {
            assert!(api(own, bad).is_err(), "{bad}");
        }
    }
}
