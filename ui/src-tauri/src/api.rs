use std::time::Duration;

use reqwest::{header::CONTENT_TYPE, Method, StatusCode};
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::{address, settings::Settings};

pub struct Client(reqwest::Client);

impl Client {
    pub fn new() -> Self {
        // Weiterleitungen folgt die App nicht, sonst könnte das Token bei einem anderen Server landen.
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(60)) // Fotos brauchen am Handy ihre Zeit
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("TLS ist eingebaut");
        Self(client)
    }
}

#[derive(Serialize)]
pub struct Reply {
    status: u16,
    data: Value,
}

#[tauri::command]
pub async fn request(client: State<'_, Client>, settings: State<'_, Settings>, method: String, path: String, body: Option<Value>) -> Result<Reply, String> {
    let method = match method.as_str() {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "PATCH" => Method::PATCH,
        "DELETE" => Method::DELETE,
        _ => return Err("Ungültige Anfrage".into()),
    };
    let server = settings.server();
    let mut call = client.0.request(method, address::api(&server, &path)?).header(CONTENT_TYPE, "application/json");
    if let Some(token) = settings.token() {
        call = call.bearer_auth(token);
    }
    if let Some(body) = body {
        call = call.json(&body);
    }
    let reply = call.send().await.map_err(|e| e.to_string())?;
    let status = reply.status();
    let text = reply.text().await.map_err(|e| e.to_string())?;
    // Eine Fehlerseite statt JSON wird zu null.
    let mut data: Value = serde_json::from_str(&text).unwrap_or_default();

    // Nur diese beiden Aufrufe stellen ein Token aus. Bei ihnen heißt 401 nicht, dass man abgemeldet ist.
    let login = matches!(path.as_str(), "/auth/login/" | "/auth/pair/claim/");
    let issued = if login { data.as_object_mut().and_then(|o| o.remove("token")) } else { None };
    if let Some(token) = issued.as_ref().and_then(Value::as_str) {
        settings.set_token(Some(token))?;
    } else if path == "/auth/logout/" || (path == "/auth/me/" && status == StatusCode::NO_CONTENT) || (status == StatusCode::UNAUTHORIZED && !login) {
        settings.set_token(None)?;
    }
    Ok(Reply { status: status.as_u16(), data })
}

#[tauri::command]
pub fn get_server(settings: State<'_, Settings>) -> String {
    settings.server()
}

#[tauri::command]
pub fn set_server(settings: State<'_, Settings>, url: String) -> Result<(), String> {
    settings.set_server(address::server(&url)?)
}
