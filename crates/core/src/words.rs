//! Names for parts without one of their own, in the language of the user interface

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

static GERMAN: AtomicBool = AtomicBool::new(false);

pub fn set_german(on: bool) {
    GERMAN.store(on, Relaxed);
}

pub fn german() -> bool {
    GERMAN.load(Relaxed)
}

pub fn word(english: &'static str, german: &'static str) -> &'static str {
    if self::german() { german } else { english }
}
