# OpenCode Projects

**English** | [Русский](#русский)

Sidebar plugin for OpenCode Desktop (contract 1.21). Projects group chats from different servers into one place. Dragging a chat or using its context menu moves it between groups; files on disk are not changed.

## Benefits

- All chats from every connected server in one sidebar.
- Projects are simple chat groups: rename, delete, and reorder them, and move chats without changing working directories.
- Manual ordering with drag and drop: drag folders by their icon and chats by the handle that appears on hover.
- Two sorting modes, manual and recently updated, configured separately for projects and chats.
- Status at a glance: permission requests and questions share one attention dot, errors use a red dot, and collapsed folders show their most important status.
- JSON export through the system save dialog.
- Interface and documentation in English, with Russian localization included.

## Installation

Copy the contents of `plugin/` into `plugins/opencode-projects/` in the Desktop profile directory. On load, grant `server-write` for chat actions and `workspace-write` to save exports through the system dialog.

## Panel behavior

Click a project name to expand up to ten chats; longer lists scroll. Click the "Projects" heading to collapse the whole panel. Panel height is limited to 800 points.

Permission requests and questions show a shared attention dot, errors show a red dot. A collapsed folder shows its most important status. The contract does not expose read status.

## Moving chats

In manual mode, drag a folder by its icon; neighboring folders part at the insertion point. Drag a chat by the handle that appears to the left of its name on hover; a thin line marks the insertion point. Drop a chat on a project header to make it first. "Unassigned" always stays at the bottom.

The menu next to the plus button or the context menu on the "Projects" heading opens separate project and chat order settings. With recently updated sorting, the newest chats and projects with the newest chat come first. Dragging is disabled in this mode; use the context menu to move a chat to another project.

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

- Все чаты со всех подключённых серверов в одной панели.
- Проекты работают как простые группы чатов: их можно переименовывать, удалять и менять их порядок, а чаты переносить без смены рабочего каталога.
- Ручной порядок задаётся перетаскиванием: папки тянут за значок, чаты за ручку, которая появляется при наведении.
- Два режима сортировки, ручной и по последнему обновлению, настраиваются отдельно для проектов и чатов.
- Статусы видны сразу: запрос разрешения и вопрос отмечены общей точкой внимания, ошибка красной точкой, а свёрнутая папка показывает самый важный статус.
- Экспорт в JSON через системный диалог сохранения.
- Интерфейс и документация на английском, русская локализация прилагается.

### Установка

Скопируйте содержимое `plugin/` в каталог `plugins/opencode-projects/` профиля Desktop. При загрузке подтвердите разрешения `server-write` для действий с чатами и `workspace-write` для экспорта через системный диалог.

### Поведение панели

Клик по названию проекта раскрывает до десяти чатов, длинный список прокручивается. Клик по заголовку «Проекты» сворачивает панель целиком. Высота панели ограничена 600 точками: в штатном боковом меню остаётся место для системных кнопок, заголовка «Недавние» и как минимум пяти их строк.

Запрос разрешения и вопрос показываются общей точкой внимания, ошибка красной точкой (после просмотра чата она сбрасывается), непрочитанный завершённый ответ — синей точкой. В свёрнутой папке виден самый важный статус. Статусы непрочитанного и ошибки сверяются с серверными отметками просмотра.

### Перемещение чатов

В ручном режиме папку тянут за значок, соседние папки раздвигаются в месте вставки. У чата ручка появляется слева от названия при наведении, а место вставки показывает тонкая линия. Чат, отпущенный на заголовке проекта, становится первым. Раздел «Без проекта» всегда внизу.

Меню рядом с кнопкой плюса или правый клик по заголовку «Проекты» открывают настройки порядка проектов и общий режим для всех чатов. При сортировке по обновлению сверху идут чаты с самой свежей перепиской и проекты с самым свежим чатом.

Правый клик по отдельной папке открывает её настройки: «Сортировка чатов» → «Вручную» или «По обновлению». У каждой папки свой режим, не зависящий от остальных. В ручном режиме её чаты можно переставлять перетаскиванием, в автоматическом ручки скрыты и порядок обновляется по дате переписки. Перенести чат в автоматически сортируемую папку можно перетаскиванием с подсветкой её заголовка или через контекстное меню самого чата.

### Локальная настройка

`plugin/local.js` необязателен, исключён из Git и экспортирует объект с полями `name`, `serverId`, `id`. Он однократно привязывает чат к проекту при первом запуске.

### Проверка

```
node --test test/sidebar.test.cjs
```
