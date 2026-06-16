# Spike (Task 0) — результаты

Дата: 2026-06-16. Инсталляция: `posiflora.helpdeskeddy.com`. Плагин типа «Глобально» (popper).

## Вопросы и ответы

1. **`HDE.on("ready")` исполняется на загрузке без клика?** — ДА. В консоли `[spike] ready fired`.
2. **Исполняется на каждом разделе?** — подтверждён запуск на странице HDE; формально по всем разделам не гонялось, риск низкий (reboot-хук в плагине покрывает SPA-навигацию).
3. **Впрыск в `window.parent.document` работает?** — ДА. `[spike] parent DOM inject OK`, плашка добавляется в parent body.
4. **Переживает SPA-навигацию?** — не проверялось формально; впрыск подтверждён, дедуп/reboot реализованы.
5. **Путь к `operator_id`?** — НЕ в `HDE.getState()` (он отдаёт только `{plugin: {...}}`). ID лежит в parent-странице, элемент `#menuAppInitialState`, JSON → **`currentUser.userId`** (число, напр. 98). Рядом: `currentUser.userType` ('staff'), `currentUser.groupId`.
6. **`window.open(url, "_blank")`?** — ДА, новая вкладка открывается.

## Ключевые выводы (повлияли на код)

- `location.href` внутри плагина = адрес самого плагина (`/custom/<uuid>.html`), НЕ страница HDE. Для URL тикета использовать `window.parent.location.href`.
- `operator_id` читается из `JSON.parse(parent.document.getElementById("menuAppInitialState").innerHTML).currentUser.userId`. Применено в `plugin/plugin.html`.

## Решение

Риск №1 снят — подход A подтверждён. Продолжаем.
