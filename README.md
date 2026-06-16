# HDE Timer Widget

Плагин для HelpDeskEddy (HDE): плавающий виджет с таймерами-напоминаниями «вернуться в тикет». Самоконтроль времени возврата к обращению. У каждого оператора — свой пул таймеров, серверное хранение, цветовой светофор и оповещения.

Документы: [спека](docs/superpowers/specs/2026-06-16-hde-timer-widget-design.md) · [план](docs/superpowers/plans/2026-06-16-hde-timer-widget.md).

## Структура

```
backend/   Node/Express + node:sqlite REST API (хранит таймеры по operator_id)
  src/db.js        схема SQLite (node:sqlite, без нативной сборки)
  src/timers.js    чистая логика таймеров (now инжектится)
  src/app.js       express-приложение: cors, static, auth, маршруты
  src/server.js    entrypoint
  public/widget.js СБОРКА виджета (отдаётся без авторизации)
widget/    исходники виджета
  src/format.js    чистые функции (parse/format/color/remaining)
  src/api.js       fetch-клиент + коррекция рассинхрона часов
  src/widget.js    DOM-рендер, тик, оповещения
  src/bootstrap.js монтаж в parent-документ + стили
plugin/plugin.html blob для вставки в админку HDE
```

## Сборка виджета

```bash
cd widget && npm install && npm run build   # → backend/public/widget.js
```

## Запуск бэкенда

Требуется Node 22.5+ / 24 (встроенный `node:sqlite`).

```bash
cd backend && npm install
cp .env.example .env        # заполнить PLUGIN_SECRET, HDE_ORIGIN, PORT, DB_PATH
npm start                   # node --experimental-sqlite src/server.js
```

Сервер падает на старте, если `PLUGIN_SECRET` или `HDE_ORIGIN` не заданы.

Проверка: `https://<host>/widget.js` → 200; `GET /timers` без секрета → 401.

## Тесты

```bash
cd backend && npm test   # 16 тестов (timers + api)
cd widget  && npm test   #  8 тестов (format + api)
```

## Настройка плагина в HDE

1. Админка HDE → создать плагин типа **Глобально**, вставить содержимое `plugin/plugin.html` в раздел HTML/JS.
2. **Серверная переменная** `PLUGIN_SECRET` = тот же секрет, что у бэкенда.
3. **Клиентская переменная** `API_BASE` = базовый URL бэкенда (напр. `https://your-host`).
4. **operator_id**: `plugin.html` берёт его из родительской страницы — `JSON.parse(parent.document.getElementById("menuAppInitialState").innerHTML).currentUser.userId` (подтверждено спайком, см. [docs/spike-notes.md](docs/spike-notes.md); `HDE.getState()` ID оператора НЕ отдаёт). Путь может отличаться между версиями HDE — при пустом operator_id виджет не монтируется и пишет warning; тогда сверить структуру `menuAppInitialState` в консоли.

## Переменные окружения (backend/.env)

| Переменная | Назначение |
|---|---|
| `PORT` | порт бэкенда (по умолчанию 3000) |
| `DB_PATH` | путь к файлу SQLite (`:memory:` для тестов) |
| `PLUGIN_SECRET` | общий секрет; плагин шлёт его в заголовке `X-Plugin-Secret` |
| `HDE_ORIGIN` | origin инсталляции HDE для CORS |

## Модель угроз и ограничения

- **Секрет виден в браузере.** `plugin.html` подставляет `PLUGIN_SECRET` в клиентский код — любой залогиненный оператор может прочитать его в DevTools. Секрет отсекает только анонимный доступ из интернета, **не** защищает от выдачи себя за другого оператора (operator_id передаётся клиентом). Для внутреннего инструмента самоконтроля это сознательный компромисс. Нужна строгая защита — переводить запросы на HDE-прокси (`HDE.request` с auth) и валидировать оператора на сервере.
- **Оповещения работают только при открытом браузере** (любая вкладка, в т.ч. фоновая). Полностью закрытый браузер сигнала не даст — push без открытой вкладки требует service worker + server push (вне MVP).
- **Персистентность виджета** после полного F5 зависит от того, что JS глобального плагина исполняется на каждой загрузке страницы (подтверждается спайком, Task 0).
