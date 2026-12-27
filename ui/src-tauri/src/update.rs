//! Fragt den Update-Server nach neuen Versionen und Mitteilungen. Seine Adresse steht fest in
//! tauri.conf.json und hat nichts mit dem Lagerserver zu tun, den der Benutzer einstellt.

use std::{sync::OnceLock, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

#[derive(Serialize, Deserialize)]
pub struct Notice {
    id: String,
    title: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    date: String,
}

#[derive(Serialize)]
pub struct News {
    /// Nur gesetzt, wenn die angebotene Version neuer ist als die installierte.
    version: Option<String>,
    changes: String,
    notices: Vec<Notice>,
}

fn newer(offered: &str, installed: &str) -> bool {
    let parts = |version: &str| version.split('.').map(|n| n.parse().unwrap_or(0)).collect::<Vec<u32>>();
    parts(offered) > parts(installed)
}

fn read(feed: &Value, installed: &str) -> News {
    News {
        version: feed["version"].as_str().filter(|v| newer(v, installed)).map(Into::into),
        changes: feed["notes"].as_str().unwrap_or_default().into(),
        // Eine unlesbare Mitteilung darf das Update nicht verdecken.
        notices: feed["notices"].as_array().into_iter().flatten().filter_map(|n| Notice::deserialize(n).ok()).collect(),
    }
}

async fn feed(app: &AppHandle) -> Result<Value, String> {
    // Ein eigener Client: Hier sind Weiterleitungen erlaubt, dafür ist nie ein Token dabei.
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    let client = CLIENT.get_or_init(|| reqwest::Client::builder().timeout(Duration::from_secs(20)).build().expect("TLS ist eingebaut"));
    let url = app.config().plugins.0["updater"]["endpoints"][0].as_str().ok_or("Der Update-Server fehlt.")?;
    let reply = client.get(url).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    reply.json().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<News, String> {
    Ok(read(&feed(&app).await?, &app.package_info().version.to_string()))
}

/// Installiert nur Pakete, deren Signatur zum Schlüssel in tauri.conf.json passt.
#[cfg(windows)]
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?.ok_or("Es gibt keine neue Version.")?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| format!("Das Update ist fehlgeschlagen: {e}"))
}

/// Android lädt die APK im Browser und fragt vor der Installation. Die Signatur prüft das System.
#[cfg(not(windows))]
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let feed = feed(&app).await?;
    read(&feed, &app.package_info().version.to_string()).version.ok_or("Es gibt keine neue Version.")?;
    let url = feed["android"]["url"].as_str().filter(|url| url.starts_with("https://")).ok_or("Die Adresse der neuen Version fehlt.")?;
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Lässt das Symbol in der Taskleiste blinken, wenn die App im Hintergrund ist.
#[tauri::command]
pub fn attention(window: tauri::WebviewWindow) {
    #[cfg(desktop)]
    let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
    #[cfg(not(desktop))]
    let _ = window;
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn versions_compare_as_numbers() {
        assert!(newer("1.10.0", "1.9.3"));
        assert!(!newer("1.2.0", "1.2.0"));
        assert!(!newer("1.1.9", "1.2.0"));
    }

    #[test]
    fn notices_arrive_without_a_new_version() {
        let news = read(&json!({ "version": "2.2.0", "notices": [{ "id": "1", "title": "Test" }, { "kaputt": true }] }), "2.2.0");
        assert!(news.version.is_none());
        assert_eq!(news.notices.len(), 1);
        assert_eq!(news.notices[0].title, "Test");
    }

    #[test]
    fn old_feed_without_notices_still_works() {
        let news = read(&json!({ "version": "2.3.0" }), "2.2.0");
        assert_eq!(news.version.as_deref(), Some("2.3.0"));
        assert!(news.notices.is_empty());
    }
}
