# Balance для OpenCode Desktop (Rune) 2.6.x

Порт локального плагина `opencode-balance` под Rune 2.6.3. Показывает остаток API-баланса DeepSeek и лимиты подписок ChatGPT/Codex, позволяет переключить аккаунт OpenAI и восстановить дочерние сессии после смены аккаунта.

## Почему плагин отвалился в Rune

Старая GUI-часть была собрана под прежний `@opencode/plugin/gui` и экспортировалась как `./gui-experimental → ./dist/gui-experimental.cjs`. Rune 2.6.x такие готовые `.cjs`-бандлы **игнорирует** (в логе — предупреждение «OpenCode Desktop no longer loads GUI plugins built with the earlier SDK»). Кроме того, сменился транспорт GUI → сервер: вместо типизированного `client.rpc(Balance)` теперь используется `Server.RpcAsync(rpcId, method, input, options)`, который возвращает HTTP-конверт `{ ok, status, json: { output } }` (а не сам результат метода).

## Что сделано

- Серверная часть (`src/`) перенесена без изменений поведения: тот же RPC id `balance`, методы `get` и `activateAccount`, событие `changed`, инструмент `balance`, команда `/balance`, восстановление сессий `Продолжай` и те же ключи хранилища `handoff-<id>` / `retry-<id>`. Существующие данные и установленный серверный плагин совместимы.
- GUI-часть переписана под новый контракт: `gui/plugin.toml` (`id = "balance"`, `contract = "1.17"`, `server-write`) + CommonJS-модули `gui/init.js`, `gui/display.js`, `gui/rpc.js`, иконка `gui/icons/limits.svg`. Дерево интерфейса строится на `ui.*`-узлах, а не на Solid DOM.
- Вызовы сервера идут через `Server.RpcAsync` с `{ server, directory }`. Работа с локацией (сервер + сессия + папка) проверяется перед каждым запросом, ответ старой локации отбрасывается. Поддерживаются переключение аккаунтов, закрепление лимита на кнопке, обновление по событию `rpc.balance.changed`, `Server.Connected`, опрос раз в минуту и переключение отображения по выбранному провайдеру (`deepseek`/`openai`/`chatgpt`/`codex`).
- Старые ограничения Rune учтены: `pill` показывает короткую надпись, а кнопки «Обновить» и закрепления лимита — в popover.
- `package.json` обновлён до `@opencode/plugin` `2.6.3`; установщик `install.mjs` и тесты не содержат личных данных, путей и секретов.

## Установка

```powershell
node balance/install.mjs              # скопировать в <config>/local/balance и добавить ./local/balance в opencode.json
node balance/install.mjs --disable    # убрать из plugins, файлы оставить
node balance/install.mjs --uninstall  # убрать из plugins и удалить локальную копию
```

Профиль берётся из `OPENCODE_CONFIG_DIR`, иначе `XDG_CONFIG_HOME/opencode`, иначе `~/.config/opencode`. Перед изменением `opencode.json` создаётся резервная копия; при наличии `opencode.jsonc` установщик попросит добавить `./local/balance` в `plugins` вручную. Старый `dist/gui-experimental.cjs` из каталога плагина удаляется. `node_modules` для работы не нужны: серверный рантайм сам предоставляет `@opencode/plugin`, пакет ставится только для типизации и тестов.

## Проверка

Все команды ниже выполняются в изолированном временном профиле и ничего не пишут в рабочий профиль/репозиторий.

```powershell
# Типы (после npm install в каталоге balance)
npx tsc -p tsconfig.json          # серверная часть против @opencode/plugin 2.6.3 — 0 ошибок
npx tsc -p gui/tsconfig.json      # GUI JS с checkJs против реальных типов SDK — 0 ошибок

# Модульные тесты (Node 22.15+ / 24 с нативным TypeScript)
npm test                          # 58 тестов: view-state, usage, activation, recovery, account-order

# Интеграция: GUI в демо-режиме Rune (без сети и сервера)
node test/rune.demo.mjs <путь-к-opencode-desktop.exe>
# проверяет: плагин загрузился без ошибок, pill «Лимиты» отрисован, popover открывается,
# кнопка «Обновить» и сообщение об отсутствии сервера на месте

# Интеграция: серверная часть в standalone CLI (чистый профиль)
node test/server.smoke.mjs <путь-к-opencode-cli.exe>
# проверяет: плагин загрузился, balance/get → 200 по схеме, activateAccount(несуществующий) → 400 "unavailable"
```

### Что реально проверено

- `tsc` сервера (strict) против `@opencode/plugin@2.6.3` — чисто.
- `tsc` GUI (checkJs, реальные типы Rune SDK 2.6.3) — чисто; `node --check` по всем GUI-файлам — чисто.
- 58 модульных тестов — все зелёные (Node 24, нативное снятие типов).
- Rune 2.6.3 (`--demo --no-local-server --plugin-dir`, временный профиль): GUI-половина загрузилась, `show()` и `renderMenu()` отработали, pill и popover отрисованы, ошибок плагина/скрипта в stderr нет.
- OpenCode CLI 2.6.3 (`serve`, чистый временный профиль, плагин через `plugins: ["./local/balance"]`): серверный плагин загрузился, `balance/get` вернул `200` с валидным `output`, `activateAccount` вернул объявленную ошибку `unavailable`.

### Что не проверено (нужен живой профиль/сеть)

- Живые данные провайдеров: DeepSeek (`DEEPSEEK_API_KEY` / интеграция `deepseek`), реальные лимиты ChatGPT через OAuth-подключения OpenCode и переключение аккаунта `credential.activate` — в демо-режиме и чистом профиле их нет.
- Импорт старого `recovery`-хранилища на реальных данных — проверен только модульными тестами с синтетическими сессиями.
- Инструмент `balance` и команда `/balance` в живой сессии, а также восстановление дочерних сессий после `Продолжай` на реальном сервере.
- Отображение интеграций DeepSeek/OpenAI в живом окне Rune (в демо — только ветка «нет сервера»).
- Проверка на других версиях OpenCode, кроме 2.6.3.

## Структура

```
balance/
  package.json, tsconfig.json, install.mjs, README.md
  src/        серверная часть (перенесена как есть): index, rpc, usage, recovery, activation, view-state
  gui/        GUI-часть Rune: plugin.toml, init.js, display.js, rpc.js, icons/limits.svg, tsconfig.json
  test/       модульные тесты + rune.demo.mjs + server.smoke.mjs
```
