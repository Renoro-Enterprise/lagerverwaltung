mod address;
mod api;
mod settings;
mod update;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0)
}

#[tauri::command]
fn fullscreen(window: tauri::WebviewWindow) {
    #[cfg(desktop)]
    let _ = window.is_fullscreen().and_then(|on| window.set_fullscreen(!on));
    #[cfg(mobile)]
    let _ = window;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    #[cfg(windows)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_opener::init());

    builder
        .invoke_handler(tauri::generate_handler![
            api::request, api::get_server, api::set_server, update::check_update, update::install_update, update::attention, quit, fullscreen
        ])
        .setup(|app| {
            app.manage(settings::Settings::load(app.path().app_config_dir()?));
            app.manage(api::Client::new());
            // Das Fenster zeigt nur die eingebaute Oberfläche, nie fremde Seiten.
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .on_navigation(|url| url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost") || (cfg!(debug_assertions) && url.host_str() == Some("localhost")));
            #[cfg(desktop)]
            let window = window.title("Renoro Lager").inner_size(1320.0, 860.0).min_inner_size(420.0, 560.0).center();
            window.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Die App konnte nicht starten");
}
