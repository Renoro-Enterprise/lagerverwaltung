//! Fragt den Update-Server nach einer neuen Version. Seine Adresse steht fest in tauri.conf.json
//! und hat nichts mit dem Lagerserver zu tun, den der Benutzer einstellt.

#[cfg(windows)]
mod platform {
    use tauri::AppHandle;
    use tauri_plugin_updater::{Update, UpdaterExt};

    async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
        app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())
    }

    #[tauri::command]
    pub async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
        Ok(find(&app).await?.map(|update| update.version))
    }

    /// Installiert nur Pakete, deren Signatur zum Schlüssel in tauri.conf.json passt.
    #[tauri::command]
    pub async fn install_update(app: AppHandle) -> Result<(), String> {
        let update = find(&app).await?.ok_or("Es gibt keine neue Version.")?;
        update.download_and_install(|_, _| {}, || {}).await.map_err(|e| format!("Das Update ist fehlgeschlagen: {e}"))
    }
}

#[cfg(any(not(windows), test))]
fn newer(offered: &str, installed: &str) -> bool {
    let parts = |version: &str| version.split('.').map(|n| n.parse().unwrap_or(0)).collect::<Vec<u32>>();
    parts(offered) > parts(installed)
}

#[cfg(not(windows))]
mod platform {
    use std::time::Duration;

    use serde_json::Value;
    use tauri::AppHandle;
    use tauri_plugin_opener::OpenerExt;

    async fn find(app: &AppHandle) -> Result<Option<(String, String)>, String> {
        let feed = app.config().plugins.0["updater"]["endpoints"][0].as_str().ok_or("Der Update-Server fehlt.")?;
        // Ein eigener Client: Hier sind Weiterleitungen erlaubt, dafür ist nie ein Token dabei.
        let client = reqwest::Client::builder().timeout(Duration::from_secs(20)).build().map_err(|e| e.to_string())?;
        let reply = client.get(feed).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
        let info: Value = reply.json().await.map_err(|e| e.to_string())?;
        let (Some(version), Some(url)) = (info["version"].as_str(), info["android"]["url"].as_str()) else { return Ok(None) };
        Ok((super::newer(version, &app.package_info().version.to_string()) && url.starts_with("https://")).then(|| (version.into(), url.into())))
    }

    #[tauri::command]
    pub async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
        Ok(find(&app).await?.map(|(version, _)| version))
    }

    /// Android lädt die APK im Browser und fragt vor der Installation. Die Signatur prüft das System.
    #[tauri::command]
    pub async fn install_update(app: AppHandle) -> Result<(), String> {
        let (_, url) = find(&app).await?.ok_or("Es gibt keine neue Version.")?;
        app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
    }
}

pub use platform::*;

#[cfg(test)]
mod tests {
    #[test]
    fn versions_compare_as_numbers() {
        assert!(super::newer("1.10.0", "1.9.3"));
        assert!(!super::newer("1.2.0", "1.2.0"));
        assert!(!super::newer("1.1.9", "1.2.0"));
    }
}
