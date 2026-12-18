# OpenCode Projects

**English** | [Русский](#русский)

Sidebar plugin for OpenCode Desktop (contract 1.21). Projects live inside servers, so every chat has a clear server → project → chat path. Dragging a chat or using its context menu moves it between projects; files on disk are not changed.

## Benefits

- Servers at the top level as dim section dividers with the same breathing gap as Recent and Automations, each with its own projects and chats; projects align with the server headings. In manual server mode, drag a server icon to reorder servers.
- Create a project directly in a server with the plus button on that server's header. A project belongs to one server and can contain only that server's chats.
- Existing projects keep their chats. Legacy folders without an owner are assigned automatically, and mixed folders are split per server without losing assignments.
- The sliders button in the Projects header opens a native-style, localized settings menu: "Server sorting", "Project sorting" and "Chat sorting" each show their current value and open a submenu with Manual / Recent.
- All projects inside a server can be ordered manually by dragging a project's folder icon or by recent activity.
- Each project has its own chat sorting mode (manual or recent), opened from the project's context menu.
- A project expands to six chats at a time; the "Load more" row at the bottom reveals the next six, and reopening the project starts at six again.
- Single-line chat rows with the native-like title colors; the right side shows the last-update age (`now`, `5m`, `2h`, `3d`) only when the chat has no status or loader. A status dot or loader replaces the age while active.
- Status at a glance: permission requests and questions share an attention dot, errors use a red dot that clears once the chat has been viewed, unread replies use a blue dot, and collapsed servers/projects show their most important status.
- Soft Radar activity indicator (5x5 animated dots) for working chats, with independent keys per loader so several loaders animate together. The animation timer stops when no loader is visible.
- "Unassigned" appears under a server only when that server has unassigned chats.
- JSON export through the system save dialog. Interface and documentation in English, with Russian localization included.

## Installation

Copy the contents of `plugin/` into `plugins/opencode-projects/` in the Desktop profile directory. On load, grant `server-write` for chat actions and `workspace-write` to save exports through the system dialog.

## Panel behavior

Click a server or project name to collapse or expand it. The plus button on a server header creates a project directly in that server; the plus button in the overall Projects header uses the active server. Click the "Projects" heading to collapse the whole panel. An expanded project shows six chats and a bottom "Load more" row while more remain; the panel height is limited so at least five native Recent rows stay visible in the standard window.

## Moving chats and projects

All three drag interactions share the same animated style: the dragged item dims, a transparent preview follows the cursor, and neighboring rows part smoothly around the insertion seam.

In manual servers mode, drag a server's icon to reorder servers. In manual projects mode, drag a project's folder icon to reorder it inside its server. In manual chats mode for a project, drag a chat by the hover grip handle; drop it on a project header to make it first, or onto another project of the same server. Cross-server moves are rejected; use the chat context menu to move a chat only between projects of its own server.

The sliders button in the Projects header (and right-click on the heading) opens the localized list options menu. It contains submenu rows for Server, Project and Chat sorting, each displaying the current Manual or Recent value. Each project's context menu opens "Chat sorting" for that project alone. In recent mode drag handles are hidden and items sort by recent activity or update time; in manual mode their order is persisted.

## Local setup

`plugin/local.js` is optional, ignored by Git, and exports an object with `name`, `serverId`, and `id`. It binds one chat to a project in that server once on first launch.

## Testing

```
node --test test/sidebar.test.cjs
```

---

## Русский

Плагин боковой панели OpenCode Desktop (контракт 1.21). Проекты принадлежат серверам, поэтому путь к каждому чату — сервер → проект → чат. Перетаскивание и контекстное меню переносят чат между проектами; файлы на диске не меняются.

### Преимущества

- Серверы на верхнем уровне как приглушённые разделители с тем же отступом, что между «Недавними» и «Автоматизациями», у каждого свои проекты и чаты в них; проекты выровнены с заголовками серверов, без дополнительного отступа. В ручном режиме серверы переставляются перетаскиванием за иконку.
- Проект создаётся сразу внутри сервера кнопкой «плюс» в его заголовке. Проект принадлежит одному серверу и может содержать только его чаты.
- Существующие проекты сохраняют чаты. Старые папки без владельца автоматически распределяются по серверам, а смешанные папки разделяются без потери привязок.
- Кнопка с ползунками в заголовке «Проекты» открывает нативное по стилю локализованное меню настроек: «Сортировка серверов», «Сортировка проектов» и «Сортировка чатов» показывают текущее значение и открывают подменю «Вручную» / «Недавние».
- Проекты внутри каждого сервера сортируются вручную перетаскиванием за иконку папки или по недавней активности.
- У каждого проекта свой режим сортировки чатов (вручную или по недавним), открывается правым кликом по проекту.
- Проект раскрывается порциями по шесть чатов; строка «Загрузить ещё» внизу открывает следующие шесть, а повторное раскрытие проекта снова начинается с шести.
- Однострочные чаты с нативными цветами названий; справа показывается возраст изменения (`now`, `5m`, `2h`, `3d`), только когда у чата нет статуса или лоадера. Точка статуса или лоадер заменяют время.
- Статусы видны сразу: запрос разрешения и вопрос отмечены общей точкой внимания, ошибка — красной точкой, которая сбрасывается после просмотра, непрочитанный ответ — синей точкой, свёрнутые серверы и проекты показывают самый важный статус.
- Индикатор работы Soft Radar (анимированная сетка 5×5) с уникальными ключами у каждого лоадера, поэтому несколько лоадеров анимируются одновременно. Таймер анимации останавливается, когда видимых лоадеров нет.
- Раздел «Без проекта» появляется под сервером, только если у этого сервера есть непривязанные чаты.
- Экспорт в JSON через системный диалог сохранения. Интерфейс и документация на английском, русская локализация прилагается.

### Установка

Скопируйте содержимое `plugin/` в каталог `plugins/opencode-projects/` профиля Desktop. При загрузке подтвердите разрешения `server-write` для действий с чатами и `workspace-write` для экспорта через системный диалог.

### Поведение панели

Клик по названию сервера или проекта сворачивает и раскрывает его. Кнопка «плюс» в заголовке сервера сразу создаёт проект в этом сервере; «плюс» в общем заголовке «Проекты» использует активный сервер. Клик по заголовку «Проекты» сворачивает панель целиком. Раскрытый проект показывает шесть чатов и строку «Загрузить ещё» внизу, пока есть остальные; высота панели ограничена так, чтобы в штатном окне оставалось место как минимум для пяти строк «Недавних».

### Перемещение чатов и проектов

Все три перетаскивания оформлены одинаково: перетаскиваемый элемент приглушается, прозрачный предпросмотр следует за курсором, а соседние строки плавно расходятся вокруг места вставки.

В ручном режиме серверов потяните за иконку сервера, чтобы изменить порядок серверов. В ручном режиме проектов потяните за иконку папки, чтобы переставить проект внутри его сервера. В ручном режиме чатов потяните чат за ручку слева от названия; отпустите на заголовке проекта, чтобы сделать его первым, или на другом проекте того же сервера. Между серверами перенос запрещён; через контекстное меню чата доступны только проекты его сервера.

Кнопка с ползунками в заголовке «Проекты» (и правый клик по заголовку) открывает локализованное меню параметров списка. В нём строки-подменю для сортировки серверов, проектов и чатов; у каждой показано текущее значение «Вручную» или «Недавние». Правый клик по проекту открывает «Сортировку чатов» только для этого проекта. В режиме «Недавние» ручки скрыты, а порядок задаётся недавней активностью или временем обновления; в ручном он сохраняется.

### Локальная настройка

`plugin/local.js` необязателен, исключён из Git и экспортирует объект с полями `name`, `serverId`, `id`. Он однократно привязывает чат к проекту на указанном сервере при первом запуске.

### Проверка

```
node --test test/sidebar.test.cjs
```
