//! Private, window-local layout bridge for the Figma floating card.
//!
//! Only the card frame is script-owned. The route itself (timeline, composer, history,
//! attachments, popups) is the real native shell `page`, moved by `Stage::mount` instead of
//! being re-rendered by the plugin. The plugin reports the chat rectangle through
//! `Embeds.MizariCard([x, y, w, h])` (in stage points); Rust pins the native page there.
use opencode_plugin_spec::SlotName;
use rune::{Cx, El, col};
use rune_psychoscript::Data;
use crate::App;
use crate::palette::Pal;
use crate::route::Route;
use crate::plugin_host::native::embeds::EMBEDS;
use crate::plugin_host::services::map;
use super::hash_of;
use super::super::surfaces::render_opt_lazy;

/// Plugin id and slot id registered by `rune/init.js`.
pub(crate) const PLUGIN: &str = "figma-view";
pub(crate) const SLOT: &str = "mizari-v1";

/// A reported rectangle is only accepted when it is finite and fits the stage.
fn valid_card(rect: [f32; 4], stage_w: f32, stage_h: f32) -> bool {
    let [x, y, w, h] = rect;
    x.is_finite()
        && y.is_finite()
        && w.is_finite()
        && h.is_finite()
        && x >= 0.0
        && y >= 0.0
        && w >= 200.0
        && h >= 120.0
        && x + w <= stage_w + 0.5
        && y + h <= stage_h + 0.5
}

/// Timeline content width while the floating card owns the chat.
///
/// `session_view::TimelineHost::content_width` falls back to the user's fixed timeline
/// width; when the card is active we instead derive it from the reported chat panel width,
/// leaving the timeline's standard 16 pt side padding (`- 32`, as narrow mode does).
pub(crate) fn active_chat_width(app: &App) -> Option<f32> {
    let [_, _, w, _] = app.kernel.slots.try_untracked(&EMBEDS)?.mizari_card.get()?;
    (w > 32.0).then(|| (w - 32.0).max(0.0))
}

pub(crate) struct Stage {
    frame: El,
    built: El,
    card: [f32; 4],
}

impl Stage {
    /// Chat panel size `(width, height)` used to constrain draft/panel layout.
    pub(crate) fn size(&self) -> (f32, f32) {
        let [_, _, w, h] = self.card;
        (w, h)
    }

    /// Moves the already-built native page into the chat rectangle inside the stage.
    pub(crate) fn mount(self, page: El, p: &Pal) -> El {
        let [x, y, w, h] = self.card;
        let host = col()
            .key("mizari-native-chat")
            .pin(Some(x), Some(y), None, None)
            .w(w)
            .h(h)
            .hit()
            .fill(p.bg_base)
            .clip_corners([0.0, 0.0, 7.0, 7.0])
            .child(page.grow(1.0).w_full().min_h(0.0));
        // Native page at the bottom (shows through the transparent chat hole); the plugin's
        // toolbar, Figma embed and resize handles paint above it and stay hit-testable.
        self.frame.child(host).child(self.built)
    }
}

/// Evaluates the plugin's `window.overlay` card slot inline in `shell()` so the native route
/// can be reparented into it. The slot keeps its real Rune surface key, so dependency
/// recording, memoization and embed mount/unmount accounting stay the same as a normal slot.
pub(crate) fn stage(app: &App, p: &Pal, cx: &mut Cx<App>, covered: bool) -> Option<Stage> {
    let plugins = rune::Tracked::untracked(&app.plugins);
    let (i, plugin) = plugins.running().find(|(_, pl)| pl.manifest.id.as_str() == PLUGIN)?;
    let f = plugin
        .half
        .contribs
        .borrow()
        .slots
        .iter()
        .find(|s| s.spec.at == SlotName::WindowOverlay && s.spec.id == SLOT)?
        .f("render")
        .cloned()?;

    let can_show = !covered
        && !app.settings_open()
        && matches!(&*app.route, Route::Session { .. } | Route::Draft(_));
    let chrome = crate::view::chrome();
    let top = chrome.top();
    let bottom = chrome.foot() + 8.0;
    let [width, height] = cx.layout_size("zoom")?;
    // Stage anchors are 8 pt in from the window sides, matching the frame pin below.
    let w = width.round() - 16.0;
    let h = height.round() - top - bottom;
    if !can_show || w <= 0.0 || h <= 0.0 {
        return None;
    }

    let stamp = hash_of(&(w.to_bits(), h.to_bits(), app.active_session_id()));
    // The plugin returns a non-null placeholder when its mode is not "floating", so the
    // surface is never marked empty and re-evaluates on every `changed` signal.
    // It reports `[0, 0, 0, 0]` (cell `None`) for dock/compact/closed modes.
    let built = render_opt_lazy(app, p, i, "slot:window.overlay:mizari-v1", &f, stamp, || {
        map([
            ("show", Data::Bool(true)),
            ("width", Data::Number(f64::from(w))),
            ("height", Data::Number(f64::from(h))),
            ("left", Data::Number(8.0)),
            ("top", Data::Number(f64::from(top))),
        ])
    })?;

    let card = app.kernel.slots.try_untracked(&EMBEDS)?.mizari_card.get();
    let card = card.filter(|rect| valid_card(*rect, w, h))?;

    let frame = col()
        .key("mizari-stage")
        .pin(Some(8.0), Some(top), Some(8.0), Some(bottom))
        .unmirrored();
    Some(Stage { frame, built, card })
}
