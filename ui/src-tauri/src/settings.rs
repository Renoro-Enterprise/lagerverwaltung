use std::{fs, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};

use crate::address::DEFAULT_SERVER;

#[derive(Clone, Default, Serialize, Deserialize)]
struct Data {
    #[serde(default)]
    server: String,
    #[serde(default)]
    token: String,
}

/// Server und Anmeldetoken. Die Oberfläche bekommt das Token nie zu sehen.
pub struct Settings {
    file: PathBuf,
    data: Mutex<Data>,
}

impl Settings {
    pub fn load(folder: PathBuf) -> Self {
        let file = folder.join("app.json");
        let data = fs::read(&file).ok().and_then(|raw| serde_json::from_slice(&raw).ok()).unwrap_or_default();
        Self { file, data: Mutex::new(data) }
    }

    pub fn server(&self) -> String {
        let data = self.data.lock().unwrap();
        if data.server.is_empty() { DEFAULT_SERVER.into() } else { data.server.clone() }
    }

    pub fn token(&self) -> Option<String> {
        let stored = self.data.lock().unwrap().token.clone();
        if stored.is_empty() { None } else { protect::open(&stored) }
    }

    /// Ein Token gilt nur für den Server, der es ausgestellt hat.
    pub fn set_server(&self, server: String) -> Result<(), String> {
        if server == self.server() {
            return Ok(());
        }
        self.write(Data { server, token: String::new() })
    }

    pub fn set_token(&self, token: Option<&str>) -> Result<(), String> {
        let token = match token {
            Some(token) => protect::seal(token).ok_or("Das Token ließ sich nicht sicher speichern.")?,
            None => String::new(),
        };
        let server = self.data.lock().unwrap().server.clone();
        self.write(Data { server, token })
    }

    fn write(&self, next: Data) -> Result<(), String> {
        let mut data = self.data.lock().unwrap();
        let save = || -> std::io::Result<()> {
            fs::create_dir_all(self.file.parent().unwrap())?;
            let draft = self.file.with_extension("tmp");
            fs::write(&draft, serde_json::to_vec(&next)?)?;
            fs::rename(draft, &self.file)
        };
        save().map_err(|e| format!("Die Einstellungen ließen sich nicht speichern: {e}"))?;
        *data = next;
        Ok(())
    }
}

/// Windows verschlüsselt das Token für den angemeldeten Benutzer (DPAPI).
#[cfg(windows)]
mod protect {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB},
    };

    fn run(input: &[u8], seal: bool) -> Option<Vec<u8>> {
        let source = CRYPT_INTEGER_BLOB { cbData: input.len().try_into().ok()?, pbData: input.as_ptr().cast_mut() };
        let mut result = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let none = std::ptr::null_mut();
        // SAFETY: Beide Strukturen leben während des Aufrufs. Den Ergebnispuffer legt Windows an, er wird kopiert und freigegeben.
        unsafe {
            let ok = if seal {
                CryptProtectData(&source, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut result)
            } else {
                CryptUnprotectData(&source, none, std::ptr::null(), std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut result)
            };
            if ok == 0 || result.pbData.is_null() {
                return None;
            }
            let copy = std::slice::from_raw_parts(result.pbData, result.cbData as usize).to_vec();
            LocalFree(result.pbData.cast());
            Some(copy)
        }
    }

    pub fn seal(token: &str) -> Option<String> {
        Some(STANDARD.encode(run(token.as_bytes(), true)?))
    }

    pub fn open(stored: &str) -> Option<String> {
        String::from_utf8(run(&STANDARD.decode(stored).ok()?, false)?).ok()
    }
}

/// Auf Android liegt die Datei im privaten Speicher der App, Sicherungen sind abgeschaltet.
#[cfg(not(windows))]
mod protect {
    pub fn seal(token: &str) -> Option<String> { Some(token.into()) }
    pub fn open(stored: &str) -> Option<String> { Some(stored.into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_survives_restart_is_sealed_and_bound_to_its_server() {
        let folder = std::env::temp_dir().join(format!("lager-test-{}", std::process::id()));
        let settings = Settings::load(folder.clone());
        assert_eq!(settings.server(), DEFAULT_SERVER);
        settings.set_token(Some("geheim-123")).unwrap();
        if cfg!(windows) {
            assert!(!fs::read_to_string(folder.join("app.json")).unwrap().contains("geheim"));
        }
        let again = Settings::load(folder.clone());
        assert_eq!(again.token().as_deref(), Some("geheim-123"));
        again.set_server("https://anders.example".into()).unwrap();
        assert_eq!(again.token(), None);
        fs::remove_dir_all(folder).unwrap();
    }
}
