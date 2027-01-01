mod account;
mod executable;
mod output;
mod transport;
mod turn;
mod wire;

pub use account::{cancel_login, connect, login, logout, WireConnection};
use std::sync::atomic::{AtomicU64, Ordering};
use transport::Client;
pub use turn::{answer, cancel, run, CodexState};
pub use wire::{WireAnswer, WireError, WireEvent, WireResult, WireTurn};

fn chrono_id() -> String {
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("{}-{}", timestamp, SEQUENCE.fetch_add(1, Ordering::Relaxed))
}

#[cfg(all(test, unix))]
#[path = "codex_tests.rs"]
mod integration_tests;
