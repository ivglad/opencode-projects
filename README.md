# OpenCode Projects

**English** | [Русский](#русский)

Sidebar plugin for OpenCode Desktop (contract 1.21). Projects group chats from different servers into one place. Dragging a chat or using its context menu moves it between groups; files on disk are not changed.

## Benefits

- All chats from every listed server in one sidebar, with each chat's server name shown below its title.
- Projects are simple chat groups that may contain chats from different servers: rename, delete, and reorder them without changing working directories.
- Manual ordering with drag and drop: drag folders by their icon and chats by the handle that appears on hover.
- Sorting modes, manual and recently updated, configured globally and separately for each folder.
- Native-like styling: muted folder labels, two-line chat rows, compact age labels (`now`, `5m`, `2h`, `3d`), status dots, and the Soft Radar activity indicator for running chats.
- Status at a glance: permission requests and questions share an attention dot, errors use a red dot that clears once the chat has been viewed, unread replies use a blue dot, and collapsed folders show their most important status.
- "Unassigned" appears only when at least one chat belongs to it.
- JSON export through the system save dialog.
- Interface and documentation in English, with Russian localization included.

## Installation

Copy the contents of `plugin/` into `plugins/opencode-projects/` in the Desktop profile directory. On load, grant `server-write` for chat actions and `workspace-write` to save exports through the system dialog.

## Panel behavior

Click a project name to expand up to ten chats; longer lists scroll inside the folder. Click the "Projects" heading to collapse the whole panel. Panel height is limited to 520 points, leaving room beneath it for the native two-line rows and at least five visible Recent chats in the standard window.

Folder names use the muted native section-label color, and running chats show the same 5x5 dot-matrix activity indicator as desktop rows. Each chat row has a title line and a metadata line with its server and last-update age.

## Moving chats

In manual mode, drag a folder by its icon; neighboring folders part at the insertion point. Drag a chat by the handle that appears to the left of its title on hover; a thin neutral line marks the insertion point. Drop a chat on a project header to make it first. "Unassigned" stays at the bottom when it has chats.

The menu next to the plus button or the context menu on the "Projects" heading opens global project and chat order settings. The context menu on any folder opens its own "Chat sorting" submenu (Manual or Recently updated). Each folder keeps its own mode; in manual mode its chats can be reordered by dragging, while automatic mode hides drag handles and sorts by update time. A chat can still be dropped into an automatically sorted folder (its header highlights as a target) or moved with the chat context menu.

## Local setup

`plugin/local.js` is optional, ignored by Git, and exports an object with `name`, `serverId`, and `id`. It binds one chat to a project once on first launch.

## Testing

```
node --test test/sidebar.test.cjs
```

---

## Русский

Плагин боковой панели OpenCode Desktop (контракт 1.21). Проекты объединяют чаты с разных серверов в одном месте. Перетаскивание и контекстное меню переносят чат между группами; файлы на диске при этом не меняются.

### Преимущества

- Все чаты со всех перечисленных серверов в одной панели; под названием каждого чата показано имя его сервера.
- Проекты работают как простые группы чатов и могут содержать чаты с разных серверов: их можно переименовывать, удалять и менять их порядок без смены рабочего каталога.
- Ручной порядок задаётся перетаскиванием: папки тянут за значок, чаты за ручку, которая появляется при наведении.
- Два режима сортировки, ручной и по последнему обновлению, настраиваются глобально и отдельно для каждой папки.
- Оформление в стиле нативного сайдбара: приглушённые названия папок, двухстрочные чаты, компактные подписи времени (`now`, `5m`, `2h`, `3d`), точки статусов и точечный индикатор Soft Radar у работающих чатов.
- Статусы видны сразу: запрос разрешения и вопрос отмечены общей точкой внимания, ошибка красной точкой, которая сбрасывается после просмотра чата, непрочитанный ответ — синей точкой, а свёрнутая папка показывает самый важный статус.
- Раздел «Без проекта» показывается, только если в нём есть хотя бы один чат.
- Экспорт в JSON через системный диалог сохранения.
- Интерфейс и документация на английском, русская локализация прилагается.

### Установка

Скопируйте содержимое `plugin/` в каталог `plugins/opencode-projects/` профиля Desktop. При загрузке подтвердите разрешения `server-write` для действий с чатами и `workspace-write` для экспорта через системный диалог.

### Поведение панели

Клик по названию проекта раскрывает до десяти чатов; длинный список прокручивается внутри папки. Клик по заголовку «Проекты» сворачивает панель целиком. Высота панели ограничена 520 точками: в штатном окне под ней остаётся место для нативных двухстрочных строк и как минимум пяти видимых чатов в «Недавних».

Названия папок используют приглушённый цвет заголовков нативного сайдбара, а у работающих чатов показывается такой же точечный индикатор 5×5, как в строках OpenCode Desktop. Каждая строка чата состоит из названия и второй строки с сервером и временем последнего обновления.

### Перемещение чатов

В ручном режиме папку тянут за значок, соседние папки плавно раздвигаются в месте вставки. У чата ручка появляется слева от названия при наведении, а место вставки показывает тонкая нейтральная линия. Чат, отпущенный на заголовке проекта, становится первым. Раздел «Без проекта» всегда внизу, когда в нём есть чаты.

Меню рядом с кнопкой плюса или правый клик по заголовку «Проекты» открывают общие настройки порядка проектов и чатов. Правый клик по отдельной папке открывает её собственное подменю «Сортировка чатов» (вручную или по обновлению). У каждой папки свой режим: в ручном её чаты можно переставлять перетаскиванием, в автоматическом ручки скрыты, а порядок обновляется по дате переписки. Чат по-прежнему можно перетащить в автоматически сортируемую папку (её заголовок подсветится как цель) или перенести через контекстное меню самого чата.

### Локальная настройка

`plugin/local.js` необязателен, исключён из Git и экспортирует объект с полями `name`, `serverId`, `id`. Он однократно привязывает чат к проекту при первом запуске.

### Проверка

```
node --test test/sidebar.test.cjs
```
