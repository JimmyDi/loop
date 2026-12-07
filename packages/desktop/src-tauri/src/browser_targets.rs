use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use tauri::Url;

#[derive(Default)]
pub struct BrowserTargets {
    visible: Mutex<HashMap<String, String>>,
    awaiting_commit: Mutex<HashSet<String>>,
    hidden: Mutex<HashMap<String, (String, Url)>>,
    terminated: Mutex<HashSet<String>>,
}

impl BrowserTargets {
    pub fn creating(&self, label: &str) {
        self.awaiting_commit.lock().unwrap().insert(label.into());
    }

    pub fn committed(&self, label: &str) {
        self.awaiting_commit.lock().unwrap().remove(label);
        self.terminated.lock().unwrap().remove(label);
    }

    #[cfg(target_os = "macos")]
    pub fn terminated(&self, label: &str) {
        self.terminated.lock().unwrap().insert(label.into());
    }

    pub fn ready(&self, label: &str) -> bool {
        !self.awaiting_commit.lock().unwrap().contains(label)
    }

    pub fn show(&self, label: &str, session: String) {
        self.visible.lock().unwrap().insert(label.into(), session);
    }

    pub fn hide(&self, label: &str, address: Option<Url>) {
        let owner = self.visible.lock().unwrap().remove(label);
        if let (Some(owner), Some(address)) = (owner, address.filter(crate::browser::web_url)) {
            self.hidden.lock().unwrap().insert(owner, (label.into(), address));
        }
    }

    pub fn forget(&self, label: &str) {
        self.hide(label, None);
        self.hidden.lock().unwrap().retain(|_, (previous, _)| previous != label);
        self.terminated.lock().unwrap().remove(label);
        self.awaiting_commit.lock().unwrap().remove(label);
    }

    pub fn hidden_address(&self, session: &str) -> Option<Url> {
        self.hidden.lock().unwrap().get(session).map(|(_, url)| url.clone())
    }

    pub fn is_terminated(&self, label: &str) -> bool {
        self.terminated.lock().unwrap().contains(label)
    }

    pub fn target(&self, session: &str) -> Result<String, String> {
        let targets = self.visible.lock().unwrap();
        let mut matches = targets.iter().filter(|(_, owner)| *owner == session);
        let (label, _) = matches
            .next()
            .ok_or("Open a browser tab in this chat first")?;
        if matches.next().is_some() {
            return Err("The active browser tab is changing. Try again.".into());
        }
        Ok(label.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_target_waits_for_the_first_commit_even_if_hidden_and_shown() {
        let targets = BrowserTargets::default();
        targets.creating("browser-a");
        targets.show("browser-a", "chat".into());
        assert_eq!(targets.target("chat").unwrap(), "browser-a");
        assert!(!targets.ready("browser-a"));
        targets.hide("browser-a", None);
        targets.show("browser-a", "chat".into());
        assert!(!targets.ready("browser-a"));
        targets.committed("browser-a");
        assert!(targets.ready("browser-a"));
        targets.creating("browser-b");
        targets.forget("browser-b");
        assert!(targets.ready("browser-b"));
    }

    #[test]
    fn hidden_browser_addresses_are_scoped_to_the_chat() {
        let targets = BrowserTargets::default();
        let first = Url::parse("https://example.test/first").unwrap();
        let second = Url::parse("https://example.test/second").unwrap();
        targets.show("browser-a", "chat-a".into());
        targets.hide("browser-a", Some(first.clone()));
        targets.show("browser-b", "chat-b".into());
        targets.hide("browser-b", Some(second.clone()));
        assert_eq!(targets.hidden.lock().unwrap()["chat-a"].1, first);
        assert_eq!(targets.hidden.lock().unwrap()["chat-b"].1, second);
        targets.forget("browser-a");
        assert!(!targets.hidden.lock().unwrap().contains_key("chat-a"));
    }
}
