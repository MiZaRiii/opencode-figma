// Patch an unpacked packages/desktop, never the running application.
// Usage: node desktop/figma/apply.mjs <absolute-path-to-packages/desktop>
//
// Every edit is anchored on text that occurs exactly once in Rune 2.6.3. If any anchor is
// missing, ambiguous, or the tree is half-patched, nothing is written and the script exits
// non-zero. Re-running on an already patched tree is a no-op.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'

const root = process.argv[2]
if (!root || !isAbsolute(root) || process.argv.length !== 3)
  throw Error('Usage: node desktop/figma/apply.mjs <absolute-path-to-packages/desktop>')

const src = join(root, 'apps', 'desktop', 'src')
const changes = []
const states = new Set()
const normalize = text => text.replaceAll('\r\n', '\n')
const count = (text, part) => text.split(part).length - 1

function patch(name, edits) {
  const file = join(src, name)
  const raw = readFileSync(file, 'utf8')
  let text = normalize(raw)
  for (const [before, after] of edits) {
    // Already patched: the replacement is present once and removing it uncovers no anchor.
    if (count(text, after) === 1 && !text.replace(after, '').includes(before)) {
      states.add('patched')
      continue
    }
    if (count(text, before) !== 1 || count(text, after) !== 0)
      throw Error(`${name}: incompatible or ambiguous Rune source at ${before.slice(0, 100)}`)
    states.add('original')
    text = text.replace(before, () => after)
  }
  if (text !== normalize(raw)) changes.push([file, raw.includes('\r\n') ? text.replaceAll('\n', '\r\n') : text])
}

const module = join(src, 'plugin_host/ui/slots/mizari.rs')
const rust = normalize(readFileSync(new URL('./mizari.rs', import.meta.url), 'utf8'))
if (existsSync(module)) {
  if (normalize(readFileSync(module, 'utf8')) !== rust) throw Error(`Refusing to overwrite ${module}`)
  states.add('patched')
} else {
  changes.push([module, rust])
  states.add('original')
}

// Window-local chat rectangle cell (per-window kernel slot, zero fields on App).
patch('plugin_host/native/embeds/machine.rs', [[
  'pub struct PluginEmbeds {\n    pub next_id: u64,',
  `pub struct PluginEmbeds {
    #[cfg(target_os = "windows")]
    pub mizari_card: Cell<Option<[f32; 4]>>,
    pub next_id: u64,`,
]])

// JS -> Rust channel: only the figma-view plugin can report, and only while rendering.
patch('plugin_host/native/embeds/service.rs', [[
  '    async_method(ctx, obj, binding::KEY_CREATE_ASYNC.as_str(), create_async)?;',
  `    async_method(ctx, obj, binding::KEY_CREATE_ASYNC.as_str(), create_async)?;
    #[cfg(target_os = "windows")]
    if vmx.half.id.as_ref() == crate::plugin_host::ui::slots::mizari::PLUGIN {
        use opencode_plugin_runtime::js::{arg_f64, method};
        method(ctx, obj, "MizariCard", |_, args| {
            if cx::rendering().as_deref() == Some(crate::plugin_host::ui::slots::mizari::PLUGIN) {
                let mut rect = [0.0_f32; 4];
                for (i, value) in rect.iter_mut().enumerate() {
                    *value = arg_f64(&args, i)? as f32;
                }
                cx::with_app(|app| {
                    app.kernel.slots.untracked(&EMBEDS).mizari_card.set((rect != [0.0; 4]).then_some(rect));
                });
            }
            Ok(Val::UNDEFINED)
        });
    }`,
]])

// Figma is a normal persistent Rune browser session: the sign-in survives restarts. Other
// plugins keep the ephemeral Private context.
patch('plugin_host/native/embeds/create.rs', [[
  `            s.workspace_panes.browser.host.open_tab_with_context(
                initial_url,
                Vec::new(),
                browser_pane::ContextKind::Private,
                false,
                true,
            )`,
  `            let context = if plugin_id.as_ref() == "figma-view" {
                browser_pane::ContextKind::Default
            } else {
                browser_pane::ContextKind::Private
            };
            s.workspace_panes.browser.host.open_tab_with_context(
                initial_url,
                Vec::new(),
                context,
                false,
                true,
            )`,
]])

// Register the submodule and let the native stage own the mizari overlay entry. The normal
// overlay renderer must not render the same slot twice.
patch('plugin_host/ui/slots.rs', [
  ['mod pills;', `mod pills;
#[cfg(target_os = "windows")]
pub(crate) mod mizari;`],
  ['    let pairs = render_ordered_pairs(app, p, found, |id| format!("slot:window.overlay:{id}"), ph, props, layer);',
   `    // The Figma stage is already mounted below native menus and dialogs in shell().
    #[cfg(target_os = "windows")]
    let found = found.into_iter().filter(|(i, _, id, _)| {
        &**id != mizari::SLOT || plugins.list[*i].manifest.id.as_str() != mizari::PLUGIN
    }).collect();
    let pairs = render_ordered_pairs(app, p, found, |id| format!("slot:window.overlay:{id}"), ph, props, layer);`],
])

// Stage + reparent the real native route into the reported chat rectangle.
patch('shell/view/mod.rs', [
  ['    let panel_body = draft_handoff(s, panel_body)',
   `    #[cfg(target_os = "windows")]
    let stage = crate::plugin_host::ui::slots::mizari::stage(s, p, cx, covered);
    #[cfg(target_os = "windows")]
    let panel_sz = stage.as_ref().map(|it| it.size()).unwrap_or(panel_sz);
    let panel_body = draft_handoff(s, panel_body)`],
  ['    let page = crate::dropzone::page(page);',
   `    let page = crate::dropzone::page(page);
    // Move, never clone, the complete route including its drop target. A placeholder
    // keeps the rest of the shell (sidebar, panel sizing and titlebar) stable.
    #[cfg(target_os = "windows")]
    let (page, stage) = match stage {
        Some(stage) => (col().key("mizari-placeholder"), Some(stage.mount(page, p))),
        None => (page, None),
    };`],
  ['    let window = crate::dropzone::screen(window, covered);',
   `    #[cfg(target_os = "windows")]
    let window = window.children(stage);
    let window = crate::dropzone::screen(window, covered);`],
])

// While the card is active, the timeline follows the card's chat width instead of the
// user's fixed timeline width. Without the card (or without the plugin) this is untouched.
patch('shell/view/session/host.rs', [[
  '    fn content_width(&self) -> f32 {\n        narrow::content_width(self).unwrap_or_else(|| self.settings.timeline_width.width().content())',
  `    fn content_width(&self) -> f32 {
        #[cfg(target_os = "windows")]
        if let Some(w) = crate::plugin_host::ui::slots::mizari::active_chat_width(self) {
            return w;
        }
        narrow::content_width(self).unwrap_or_else(|| self.settings.timeline_width.width().content())`,
]])

if (states.size !== 1) throw Error('Partially applied Figma patch: use a clean copy of packages/desktop')
for (const [file, text] of changes) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text, 'utf8')
}
console.log(`Figma native card: ${changes.length ? 'applied' : 'already applied'} (${changes.length} files)`)
