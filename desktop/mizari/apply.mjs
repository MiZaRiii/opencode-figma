// Apply MiZaRi's branding, isolated app data and signed self-update changes to an unpacked
// packages/desktop tree. Never edits a running app or D:\oc-mizari\src unless pointed there.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

const root = process.argv[2]
if (!root || !isAbsolute(root) || process.argv.length !== 3) {
  throw Error('Usage: node desktop/mizari/apply.mjs <absolute-path-to-packages/desktop>')
}
const normalize = text => text.replaceAll('\r\n', '\n')
const changes = []
const states = new Set()

function patch(relative, edits) {
  const file = join(root, relative)
  const raw = readFileSync(file, 'utf8')
  let text = normalize(raw)
  for (const [before, after] of edits) {
    const count = part => text.split(part).length - 1
    if (count(after) === 1) {
      states.add('patched')
      continue
    }
    if (count(before) !== 1) {
      throw Error(`${relative}: incompatible or ambiguous Rune source at ${before.slice(0, 120)}`)
    }
    states.add('original')
    text = text.replace(before, () => after)
  }
  if (text !== normalize(raw)) changes.push([file, raw.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text])
}

const updateModule = join(root, 'features/updater/src/mizari.rs')
const updateRs = normalize(readFileSync(new URL('./update.rs', import.meta.url), 'utf8'))
if (existsSync(updateModule)) {
  if (normalize(readFileSync(updateModule, 'utf8')) !== updateRs) {
    throw Error(`Refusing to overwrite ${updateModule}`)
  }
  states.add('patched')
} else {
  changes.push([updateModule, updateRs])
  states.add('original')
}

patch('features/updater/src/lib.rs', [[
  '#[cfg(not(target_arch = "wasm32"))]\nmod host;',
  '#[cfg(not(target_arch = "wasm32"))]\nmod host;\n#[cfg(not(target_arch = "wasm32"))]\nmod mizari;',
]])

patch('features/updater/Cargo.toml', [[
  'rune-update = { workspace = true, features = ["in-app", "tar-zst", "delta", "native-dialog"] }',
  'rune-update = { workspace = true, features = ["in-app", "tar-zst", "delta", "native-dialog", "ed25519"] }',
]])

patch('features/updater/src/config.rs', [
  [`    // Keep Ed25519 verification disabled until Anomaly embeds a real verifying public key so
    // enabling manifest signing server-side never bricks installed clients.
    cfg.trust = TrustPolicy {
        ed25519_public_keys: Vec::new(),
        signature_mode: SignatureMode::Disabled,
        enforce_monotonic_sequence: false,
        mac_team,
        windows_publisher,
    };`,
  `    // MiZaRi: our own signed release manifest; see \`mizari.rs\`.
    let _ = (&mac_team, &windows_publisher);
    cfg.trust = crate::mizari::trust();`],
  [`pub(crate) fn build_feed(service: &str, feed_channel: &str) -> Arc<dyn Feed> {
    let unified = is_unified_service(service);
    let artifact = if unified { "desktop" } else { "desktop-rune" };
    let protocol = if unified {
        AnomalyProtocol::UnifiedApi
    } else {
        AnomalyProtocol::Auto
    };
    Arc::new(AnomalyFeed::new(service, "opencode", artifact, feed_channel).with_protocol(protocol))
}`,
  `pub(crate) fn build_feed(service: &str, feed_channel: &str) -> Arc<dyn Feed> {
    let _ = (service, feed_channel);
    crate::mizari::feed()
}`],
])

patch('crates/win-install/src/product.rs', [
  ['pub const PUBLISHER: &str = "OpenCode";',
   'pub const PUBLISHER: &str = "MiZaRi";\npub const MIZARI_ID_PREFIX: &str = "io.github.mizariii.";'],
  ['        let protected_data_dirs = Vec::new();\n        let mut spec = ProductSpec::new(&self.name, &self.id, EXE, &self.version)\n            .with_folder(&self.folder)\n            .with_family(\n                STABLE_ID,\n                vec![\n                    LEGACY_RUNE_ID.to_owned(),\n                    "anomaly.opencode-rune.beta".to_owned(),\n                    "anomaly.opencode-rune.stable".to_owned(),\n                ],\n            )\n            .with_scheme(&self.scheme)',
   `        let protected_data_dirs = Vec::new();
        let (family_prefix, family_ids) = if self.id.starts_with(MIZARI_ID_PREFIX) {
            (self.id.clone(), Vec::new())
        } else {
            (
                STABLE_ID.to_owned(),
                vec![
                    LEGACY_RUNE_ID.to_owned(),
                    "anomaly.opencode-rune.beta".to_owned(),
                    "anomaly.opencode-rune.stable".to_owned(),
                ],
            )
        };
        let mut spec = ProductSpec::new(&self.name, &self.id, EXE, &self.version)
            .with_folder(&self.folder)
            .with_family(family_prefix, family_ids)
            .with_scheme(&self.scheme)`],
])

patch('crates/win-install/src/win/mod.rs', [
  ['pub fn other_installs(p: &Product) -> Vec<String> {\n    let Ok(key) = CURRENT_USER.open(ru::UNINSTALL_KEY) else {',
   'pub fn other_installs(p: &Product) -> Vec<String> {\n    // MiZaRi is a separate application family and never touches the official OpenCode install.\n    if p.id().starts_with("io.github.mizariii.") { return Vec::new(); }\n    let Ok(key) = CURRENT_USER.open(ru::UNINSTALL_KEY) else {'],
  ['fn hand_back_legacy_scheme(p: &Product) -> Option<String> {\n    if p.scheme().eq_ignore_ascii_case(OPENCODE_SCHEME) {\n        return None;\n    }\n    hand_back_opencode()\n}',
   'fn hand_back_legacy_scheme(p: &Product) -> Option<String> {\n    if p.id().starts_with("io.github.mizariii.") || p.scheme().eq_ignore_ascii_case(OPENCODE_SCHEME) {\n        return None;\n    }\n    hand_back_opencode()\n}'],
])

patch('apps/desktop/src/workspace/system/dirs.rs', [
  ['const APP_ID: &str = "rune-opencode";\nconst DEBUG_APP_ID: &str = "rune-opencode.debug";',
   'const APP_ID: &str = "mizari";\nconst DEBUG_APP_ID: &str = "mizari.debug";'],
  ['pub fn engine() -> Option<AppDirs> {\n    Some(app()?.sibling("co.anomaly.opencode"))\n}',
   'pub fn engine() -> Option<AppDirs> {\n    Some(app()?.sibling("mizari.engine"))\n}'],
])

if (states.size !== 1) throw Error('Partially applied MiZaRi patch: use a clean copy of packages/desktop')
for (const [file, text] of changes) writeFileSync(file, text, 'utf8')
console.log(`MiZaRi brand/updater: ${changes.length ? 'applied' : 'already applied'} (${changes.length} files)`)
