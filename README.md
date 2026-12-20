# OpenCode Projects

**English** | [Русский](#русский)

![OpenCode Projects preview](assets/preview.png)

Sidebar plugin for OpenCode Desktop. Chats are grouped into projects inside each server, giving a clear server → project → chat path. Moving a chat to another project changes its OpenCode project directory through the server API; files on disk stay where they are.

## Benefits

- All servers, projects, and chats in one sidebar.
- Projects per server: create from the server header, rename, delete, and reorder.
- Manual or Recent sorting for servers, projects, and chats, with per-project chat sorting.
- Smooth drag-and-drop at every level and a context menu for moving chats within a server.
- Real project moves through OpenCode's session move API, with a working directory per project.
- Move or detach chats from OpenCode's native session menu, with project badges on native session rows and a project picker in the session header.
- Clear statuses: permission requests and questions, errors that clear after viewing, unread replies, and working chats; collapsed sections show the top priority status.
- Six chats per page with "Load more", JSON export, and English/Russian UI.

## Installation

Copy `plugin/` into `plugins/opencode-projects/` in the Desktop profile directory. OpenCode Desktop 2.6.4 or newer is required (plugin contract 1.22). Grant `server-write` for chat actions and `workspace-write` for export through the system save dialog.

## Usage

Click a server or project name to collapse or expand it; click "Projects" to collapse the panel. The plus button in a server header creates a project in that server, and the plus in the Projects header uses the active server.

**Smart collapse** is toggled by a switch in Settings (enabled by default): servers start open, projects start collapsed, and each collapsed project shows chats with a status (working, waiting for permission or an answer, error, unread), the currently selected chat, pinned chats, and idle chats changed within the configured **Active chats** window (6, 12, 24, 48, or 72 hours; 24 hours by default). Other idle chats stay hidden; the Active chats window applies to smart-collapsed projects, while a manually expanded project shows its full list. Hover the Smart collapse switch or Active chats for a short tooltip. Pin or unpin a chat from its context menu; pinned chats use OpenCode's standard pin icon, never collapse, and sort first. Projects can be expanded manually and servers can be collapsed manually; manually collapsing an expanded project while Smart collapse is on folds it completely, leaving only pinned chats and the selected chat visible. Toggling Smart collapse off and on resets manual server, project expansion and project collapse states, opens all servers and collapses all projects again, while turning it off restores the normal tree. Reopening a project resets its chat page to six.

Drag a server icon, folder icon, or chat handle to reorder items in Manual mode. Drop a chat on a project header to make it first. Cross-server moves are blocked; the chat context menu lists projects from the same server.

Moving a chat to another project by drag-and-drop, the chat menu, or the native session menu really moves it: the plugin calls the server's session move endpoint with the target project's working directory, so later turns run in that project. Busy chats use queue delivery and move after the current turn finishes. If the server rejects the move, the chat stays in its source project. Moving to Unassigned only detaches the chat from the plugin project.

A project's Working directory can be changed from its context menu. For existing projects the plugin picks the chats' shared directory, a clear majority directory, or a directory matching the project name; only truly ambiguous projects ask for it on the first move or new chat. New chats in a project use that directory.

The settings-gear button or right-click on the Projects heading opens **Settings**: hovering (or clicking) **Sorting** opens the native nested menu with Servers, Projects, and Chats choices, each with Manual and Recent options. **Smart collapse** is a switch with a tooltip; clicking its label or the switch toggles it, and while it is enabled **Active chats** opens the 6/12/24/48/72-hour window choice with its own tooltip. A project's hover settings-gear button opens a compact project settings window; hovering its **Sorting** row opens the native nested Chat sorting menu (Manual/Recent) anchored to that row so it stays open while choosing; the project context menu also sets Chat sorting. Recent mode hides drag handles and sorts by the last completed turn/idle time, treating chats that are still working as the freshest; Manual mode keeps the chosen order.

Right-click a session in the native sidebar, tab strip, Home, or session header and choose Move to project or Remove from project. The project chip in the session header opens the same picker and shows Unassigned when the chat has no project. Assigned chats get their project name as a badge in native session lists.

## Local setup

`plugin/local.js` is optional, ignored by Git, and exports `{ name, serverId, id }`. It binds one chat to a project on first launch.

## Testing

```
node --test test/sidebar.test.cjs
```

---

## Русский

Плагин боковой панели OpenCode Desktop. Чаты объединяются в проекты внутри серверов, поэтому путь к каждому чату: сервер → проект → чат. Перенос чата в другой проект меняет его рабочий каталог в OpenCode через API сервера; файлы на диске остаются на местах.

### Преимущества

- Все серверы, проекты и чаты в одной панели.
- Проекты внутри серверов: создание из заголовка сервера, переименование, удаление и изменение порядка.
- Ручная сортировка или по недавним для серверов, проектов и чатов; у каждого проекта свой режим сортировки чатов.
- Плавное перетаскивание на всех уровнях и контекстное меню для переноса чатов внутри сервера.
- Настоящий перенос чатов через API сессий OpenCode и рабочий каталог у каждого проекта.
- Перенос и открепление чатов из нативного меню сессии OpenCode, бейджи проектов в нативных строках сессий и выбор проекта в заголовке сессии.
- Понятные статусы: запрос разрешения и вопрос, ошибка со сбросом после просмотра, непрочитанный ответ и работающий чат; свёрнутые разделы показывают самый важный статус.
- По шесть чатов на странице с кнопкой «Загрузить ещё», экспорт в JSON и интерфейс на английском и русском.

### Установка

Скопируйте `plugin/` в каталог `plugins/opencode-projects/` профиля Desktop. Требуется OpenCode Desktop 2.6.4 или новее (контракт плагина 1.22). Выдайте разрешения `server-write` для действий с чатами и `workspace-write` для экспорта через системный диалог.

### Использование

Клик по названию сервера или проекта сворачивает и раскрывает его; клик по «Проекты» сворачивает панель. Кнопка «плюс» в заголовке сервера создаёт проект в этом сервере, а «плюс» в общем заголовке использует активный сервер.

**Умное сворачивание** переключается свитчем в «Настройках» (включено по умолчанию): серверы начинают раскрытыми, проекты — свёрнутыми, а каждый свёрнутый проект показывает чаты со статусами (в работе, ожидает разрешения или ответа, ошибка, непрочитанный ответ), выбранный сейчас чат, закреплённые чаты и обычные чаты, изменённые за выбранное окно **«Активные чаты»** (6, 12, 24, 48 или 72 часа; по умолчанию 24 часа). Остальные обычные чаты скрыты; окно «Активные чаты» действует для умно свёрнутых проектов, а вручную раскрытый проект показывает полный список. При наведении на свитч или «Активные чаты» показывается краткая подсказка. Чат можно закрепить или открепить в контекстном меню; закреплённые чаты используют стандартную иконку закрепления OpenCode, никогда не сворачиваются и идут первыми. Проекты можно раскрывать вручную, а серверы сворачивать вручную; ручное сворачивание раскрытого проекта при включённом умном сворачивании сворачивает его полностью, оставляя видимыми только закреплённые чаты и выбранный чат. Переключение «Умного сворачивания» выключить и включить снова сбрасывает ручные состояния серверов, раскрытия и сворачивания проектов, раскрывает все серверы и сворачивает все проекты заново, а выключение возвращает обычное дерево. Повторное раскрытие проекта снова показывает первые шесть чатов.

В ручном режиме тяните иконку сервера, иконку папки или ручку чата, чтобы изменить порядок. Бросьте чат на заголовок проекта, чтобы поставить его первым. Перенос между серверами запрещён; контекстное меню чата показывает проекты его сервера.

Перенос чата в другой проект перетаскиванием, через меню чата или нативное меню сессии действительно перемещает его: плагин вызывает endpoint переноса сессии с рабочим каталогом целевого проекта, поэтому следующие ходы выполняются уже в нём. Работающие чаты переносятся с доставкой `queue`, после завершения текущего хода. Если сервер отклонил перенос, чат остаётся в исходном проекте. Перенос в «Без проекта» только открепляет чат от проекта плагина.

Рабочий каталог проекта можно изменить в контекстном меню проекта. Для существующих проектов плагин выбирает общий каталог чатов, явный каталог большинства или каталог, совпадающий с названием проекта; запрос появляется только у действительно неоднозначных проектов при первом переносе или новом чате. Новые чаты в проекте используют этот каталог.

Кнопка с иконкой шестерёнки настроек или правый клик по заголовку «Проекты» открывает **Настройки**: при наведении (или нажатии) на **«Сортировка»** открывается нативное вложенное меню с пунктами «Серверы», «Проекты» и «Чаты» и режимами «Вручную» и «Недавние». **Умное сворачивание** выполнено свитчем с подсказкой; клик по его названию или по свитчу переключает его, а пока оно включено, пункт **«Активные чаты»** с подсказкой открывает выбор окна 6/12/24/48/72 часа. Кнопка с шестерёнкой при наведении на проект открывает компактное окно настроек проекта; при наведении на его пункт **«Сортировка»** открывается нативное вложенное меню сортировки чатов («Вручную» / «Недавние»), привязанное к этому пункту, поэтому не пропадает при выборе; контекстное меню проекта также задаёт сортировку его чатов. В режиме «Недавние» ручки скрыты, порядок идёт по времени последнего завершённого хода: работающие чаты считаются самыми свежими. В ручном режиме сохраняется выбранный порядок.

В нативной боковой панели, полосе вкладок, на Home или в заголовке сессии откройте контекстное меню чата и выберите «Переместить в проект» или «Убрать из проекта». Название проекта в заголовке сессии открывает тот же выбор; для чата без проекта показывается «Без проекта». У чатов из проектов в нативных списках сессий появляется бейдж с названием проекта.

### Локальная настройка

`plugin/local.js` необязателен, исключён из Git и экспортирует `{ name, serverId, id }`. Он один раз привязывает чат к проекту при первом запуске.

### Проверка

```
node --test test/sidebar.test.cjs
```
