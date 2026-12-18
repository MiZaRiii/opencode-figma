//! MiZaRi distribution feed. Official OpenCode feeds use another app identity and signing
//! publisher; this build updates only from signed MiZaRi releases.

use std::sync::Arc;

use rune_update::feed::{Feed, StaticJsonFeed};
use rune_update::trust::{MacTeamPolicy, SignatureMode, TrustPolicy, WindowsPublisherPolicy};

pub(crate) const APP: &str = "mizari";
pub(crate) const ARTIFACT: &str = "desktop";
pub(crate) const CHANNEL: &str = "stable";
pub(crate) const MANIFEST_URL: &str =
    "https://github.com/MiZaRiii/opencode-figma/releases/latest/download/mizari-update.json";

/// Ed25519 public key for MiZaRi's `mizari-update.json`. The private half lives only in the
/// protected release workflow; an unsigned or altered manifest is rejected.
const UPDATE_PUBLIC_KEY: [u8; 32] = [
    117, 26, 185, 201, 107, 121, 196, 253, 174, 76, 15, 49, 213, 154, 40, 119,
    78, 141, 28, 195, 35, 236, 151, 47, 58, 31, 90, 42, 238, 57, 39, 10,
];

pub(crate) fn feed() -> Arc<dyn Feed> {
    // Local update drills use a loopback manifest; signatures still have to verify.
    #[cfg(debug_assertions)]
    let manifest = std::env::var("MIZARI_UPDATE_FEED").unwrap_or_else(|_| MANIFEST_URL.to_owned());
    #[cfg(not(debug_assertions))]
    let manifest = MANIFEST_URL.to_owned();
    Arc::new(
        StaticJsonFeed::new(manifest)
            .with_id("mizari")
            .with_expected_identity(APP, ARTIFACT, CHANNEL)
            .with_preferred_targets(vec!["windows-x64-zst".to_owned(), "windows-x64".to_owned()])
            .with_allow_origin_absolute_paths(true)
            .with_require_rollout_percent(true),
    )
}

/// Manifest Sha256 + Ed25519 are checked for every update. MiZaRi builds are self-signed by
/// their release feed rather than Authenticode-signed by Anomaly; disable only that publisher
/// check so Rune can install our archives. Authenticode is still enforced by Windows for
/// binaries signed by other parties, and the signed manifest pins every byte of the archive.
pub(crate) fn trust() -> TrustPolicy {
    TrustPolicy {
        ed25519_public_keys: vec![UPDATE_PUBLIC_KEY],
        signature_mode: SignatureMode::Required,
        enforce_monotonic_sequence: false,
        mac_team: MacTeamPolicy::Disabled,
        windows_publisher: WindowsPublisherPolicy::Disabled,
    }
}
