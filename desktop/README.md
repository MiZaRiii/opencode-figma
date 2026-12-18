# MiZaRi: сборка, патчи и обновления

MiZaRi — форк OpenCode Desktop (Rune) для Windows x64. Исходники OpenCode не копируются в этот репозиторий: workflow забирает официальный тег `v<версия>`, применяет патчи из `desktop/` и собирает установщик. Это позволяет получать обновления OpenCode, не теряя интеграцию Figma.

## Что где лежит

| Путь | Назначение |
|---|---|
| `desktop/mizari/apply.mjs` | Брендинг MiZaRi, изоляция каталогов данных, собственный feed обновлений |
| `desktop/mizari/update.rs` | Подписанный `StaticJsonFeed`, публичный ключ Ed25519, политика доверия |
| `desktop/figma/apply.mjs` | Минимальные изменения ядра Rune для плавающей нативной карточки чата |
| `desktop/figma/mizari.rs` | Код хоста для перемещения штатной страницы сессии в карточку |
| `desktop/release/make-manifest.mjs` | Генерация и подпись `mizari-update.json` |
| `desktop/release/plan.mjs` | Выбор версии/ревизии для очередного запуска workflow |
| `rune/` | GUI-плагин Rune: Figma, панель, команда `/mizari` |
| `balance/` | Отдельный плагин лимитов и баланса для Rune |
| `install-mizari.mjs` | Установка обоих плагинов в `~/.config/opencode` |
| `test/rune.live.mjs` | Сквозной сценарий Rune с `--snap`, `--tree` и CEF |
| `test/mizari.manifest.test.mjs` | Проверка подписи и формата манифеста обновлений |
| `.github/workflows/mizari-windows.yml` | Автосборка, подпись манифеста и публикация выпуска |

## Идентичность сборки

Значения передаются переменными окружения при компиляции; приложение меняет их только при сборке.

| Переменная | Значение |
|---|---|
| `OPENCODE_RUNE_WINDOW_TITLE` | `MiZaRi` |
| `OPENCODE_RUNE_BUNDLE_ID` | `io.github.mizariii.mizari` |
| `OPENCODE_RUNE_URL_SCHEME` | `mizari` |
| `OPENCODE_RUNE_BUILD_CHANNEL` | `stable` |
| `OPENCODE_RUNE_VERSION` | например `2.6.3-mizari.1` |

`desktop/mizari/apply.mjs` меняет:

- `features/updater/src/config.rs` — `build_feed()` возвращает `crate::mizari::feed()`, `cfg.trust` берётся из `crate::mizari::trust()`;
- `features/updater/src/lib.rs` — подключает модуль `mizari`;
- `crates/win-install/src/product.rs` — издатель `MiZaRi`, отдельное семейство продукта для ID `io.github.mizariii.*`;
- `crates/win-install/src/win/mod.rs` — MiZaRi не трогает установку и URL-схемы официального OpenCode;
- `apps/desktop/src/workspace/system/dirs.rs` — каталоги данных `mizari` / `mizari.stable` вместо `rune-opencode`, отдельный каталог движка `mizari.engine`.

Официальный OpenCode и его профиль не изменяются.

## Как обновляется приложение

1. GitHub Actions по расписанию (каждые 6 часов) или вручную запрашивает последнюю стабильную версию OpenCode.
2. `plan.mjs` смотрит существующие релизы `MiZaRiii/opencode-figma`. Для нового upstream берётся ревизия `1`, для повторной сборки того же upstream — следующая (`2`, `3`, …). Тег релиза: `v<upstream>-mizari.<N>`.
3. Job `build-windows` клонирует официальный тег OpenCode, применяет `desktop/mizari/apply.mjs` и `desktop/figma/apply.mjs`, собирает `release-thin` без PGO и упаковывает установщик.
4. `make-manifest.mjs` считает SHA-256 архива `MiZaRi-<version>-windows-x64.tar.zst`, формирует каноническое сообщение Rune и подписывает его Ed25519. Подпись лежит в `release.targets["windows-x64-zst"].signature`.
5. Job `publish` создаёт обычный (не prerelease) GitHub Release с установщиком, архивом, `mizari-update.json` и `SHA256SUMS.txt`. Флаг `--latest` делает его источником `releases/latest/download/mizari-update.json`.

В приложении работает штатный updater OpenCode Rune и его кнопка/тост обновления. Он:

- получает манифест с `https://github.com/MiZaRiii/opencode-figma/releases/latest/download/mizari-update.json`;
- проверяет подпись Ed25519 (обязательна), SHA-256, размер, версию и цель `windows-x64-zst`;
- скачивает архив, распаковывает, заменяет исполняемые файлы и перезапускается;
- **не трогает** `~/.config/opencode`: плагины Figma и Balance, настройки, авторизации и история остаются.

Поскольку сборка не подписана сертификатом Authenticode, в `TrustPolicy` отключена только проверка издателя Windows (иначе Rune отклонял бы любой наш бинарник). Подпись манифеста остаётся обязательной и привязана к версии, размеру и SHA-256 архива. Windows SmartScreen при первом запуске неподписанного установщика может показать предупреждение.

Секрет репозитория `MIZARI_UPDATE_SIGNING_KEY` содержит base64 64-байтного ключа Ed25519 (32 байта seed + 32 байта public key). Публичная половина зашита в `desktop/mizari/update.rs`. Если секрет утерян, обновления перестанут проходить проверку у уже установленных копий; ротация ключа потребует новой сборки с новым публичным ключом и ручной установки. Резервная копия ключа должна храниться вне репозитория.

### Ручной запуск сборки

В GitHub: **Actions → MiZaRi Windows release → Run workflow**. Поля:

- `upstream_version` — пусто для последней стабильной версии или конкретная, например `2.6.3`;
- `force` — включить, чтобы пересобрать уже выпущенную версию как следующую ревизию (`-mizari.2`).

Локальная проверка манифеста без сети:

```powershell
node test/mizari.manifest.test.mjs
```

## Локальная сборка из исходников

Нужны Node.js 22.15+, Git, Rust 1.99.1 (`x86_64-pc-windows-msvc`) и MSVC Build Tools с Windows SDK 10.0.26100+ (на GitHub runner `windows-2025` они уже есть). Первая сборка Ghostty через `zig build` скачивает Zig 0.17.0 в `%LOCALAPPDATA%\seer\ghostty-vt`; после прогрева кэша повторные сборки быстрые.

```powershell
git clone --depth 1 --filter=blob:none --sparse --branch v2.6.3 https://github.com/anomalyco/opencode.git upstream
git -C upstream sparse-checkout set packages/desktop
node $PWD\desktop\mizari\apply.mjs "$PWD\upstream\packages\desktop"
node $PWD\desktop\figma\apply.mjs "$PWD\upstream\packages\desktop"
```

Для быстрой проверки интерфейса:

```powershell
cd upstream\packages\desktop
$env:OPENCODE_RUNE_VERSION='2.6.3-mizari.1'
$env:OPENCODE_RUNE_BUILD_CHANNEL='stable'
$env:OPENCODE_RUNE_WINDOW_TITLE='MiZaRi'
$env:OPENCODE_RUNE_BUNDLE_ID='io.github.mizariii.mizari'
$env:OPENCODE_RUNE_URL_SCHEME='mizari'
cargo build --locked --profile dev-fast -p opencode-desktop-library -p opencode-desktop-thin
```

Для эксплуатационной сборки и установщика:

```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File apps/installer/scripts/package.ps1 -Out "$PWD\release" -Profile release-thin -NoPgo
```

Скрипт создаёт `OpenCode-Rune-<version>-windows-x64.tar.zst`, `.zip` и `-setup.exe`; workflow переименовывает архив и установщик в `MiZaRi-…`. Официальный PGO-профиль не используется (`-NoPgo`), поэтому скорость немного ниже релизной сборки Anomaly, но полностью сохраняется функциональность.

## Локальная проверка обновления

Debug-сборка (`dev-fast`) позволяет подменить URL манифеста:

```powershell
$env:MIZARI_UPDATE_FEED='http://127.0.0.1:8765/mizari-update.json'
$env:OPENCODE_RUNE_UPDATE_INITIAL_DELAY_MS='1500'
```

Сервер на `127.0.0.1` должен отдавать подписанный манифест, а в манифесте URL архива должен быть доступен по HTTPS (или loopback в debug-сборке). Для изолированного профиля используй `RUNE_DIRS_ROOT` и `OPENCODE_RUNE_ALLOW_HARNESS_UPDATES=1`. В release-сборке адрес жёстко указывает на GitHub Releases; подпись проверяется в обоих случаях.

Проверить подпись манифеста можно `node test/mizari.manifest.test.mjs`; после реального выпуска — через **Настройки → Обновления → Проверить обновления** в приложении.

## Если обновился OpenCode

Патчи намеренно маленькие и падают при несовпадении якорей (`incompatible or ambiguous Rune source`). Если workflow упал после выхода новой версии OpenCode:

1. Открой лог job `build-windows`, найди файл и строку из ошибки `apply.mjs`.
2. Сравни изменённый участок нового тега с исходником из `D:\oc-mizari\src` (или свежим клоном).
3. Обнови якорь в соответствующем `desktop/*/apply.mjs`, проверь на временной копии, отправь коммит в `main` и запусти **Run workflow** с `force=true`.
4. Предыдущий выпуск MiZaRi остаётся доступен для установки и отката.

## Плагины

```powershell
node install-mizari.mjs           # Figma + Balance в профиль OpenCode
node install-mizari.mjs --no-balance
node install-mizari.mjs --disable
```

Плагины лежат в `~/.config/opencode/local/figma-view-rune` и `~/.config/opencode/local/balance`; они не входят в само приложение и переживают его обновления. Подробнее о режимах Figma и проверке — [docs/mizari.md](../docs/mizari.md), о Balance — [balance/README.md](../balance/README.md).
