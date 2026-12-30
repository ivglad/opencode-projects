# OpenCode Projects

**English** | [Русский](#русский)

![OpenCode Projects interface overview with sample projects and chats](assets/preview.png)

Sidebar plugin for OpenCode Desktop. Chats are grouped into projects inside each server, giving a clear server → project → chat path. Moving a chat to another project changes its OpenCode project directory through the server API; files on disk stay where they are.

## Features

- **Project hierarchy:** organize chats by server and project; create, rename, and delete projects, and collapse servers and projects independently. Missing project assignments are recovered from native project IDs and working directories. Existing assignments and directories are preserved; explicit Unassigned choices and deleted projects stay unassigned until restored.
- **Smart collapse:** keep working chats, permission requests, questions, unread replies, errors, pinned chats, the selected chat, and recent chats visible in collapsed projects. Toggle it directly from the sidebar; choose an activity window of 6, 12, 24, 48, or 72 hours globally or per project.
- **Pinned chats:** keep important chats visible at the top of their project, even in collapsed projects.
- **Sorting:** Manual or Recent modes for servers, projects, and chats, with a separate chat sorting override for each project. Recent follows the last completed turn and prioritizes working chats.
- **Drag-and-drop:** reorder servers, projects, and chats in Manual mode and move chats between manually sorted projects on the same server.
- **Real project moves:** move sessions through OpenCode's API, with a working directory for each project. New turns and new chats use that directory.
- **Session integration:** move or detach chats from OpenCode's native session menu, see project badges in session lists, and choose a project from the session header.
- **Chat status:** see active work with an animated dot grid, unread replies, errors that clear after viewing, and permission or question indicators. Completion and viewing events refresh status on the affected server without waiting for other servers. Running subagents and background jobs keep their root chat working even after the main turn finishes. Status indicators take precedence over compact age labels; collapsed sections show the highest-priority hidden status.
- **Chats with status:** the list button in the Projects header expands a live list above the servers, including working chats, unread replies, errors, questions and permission requests across all servers, even inside collapsed projects. The list's visibility is remembered between app launches; while enabled it hides itself and takes no space when no chats have status. Each row shows the server, project and age. Click a chat to open it, expand its containing project and scroll to its row.
- **Chat management:** open, rename, pin, move, hide, delete, and export chats to JSON. Expanded projects display six chats at a time with "Load more".
- **Native interface:** OpenCode icons, nested menus, theme colors, and dialogs, with English and Russian localization. Project assignments, sorting, pins, and collapse preferences persist across restarts.

## Installation

Download the ZIP from [GitHub Releases](https://github.com/ivglad/opencode-projects/releases/latest) and extract the `opencode-projects/` folder into the `plugins/` directory of your Desktop profile. For a source installation, copy `plugin/` to `plugins/opencode-projects/`. OpenCode Desktop 2.6.4 or newer is required (plugin contract 1.22). Grant `server-write` for chat actions and `workspace-write` for export through the system save dialog.

## Usage

Click a server or project name to collapse or expand it; click "Projects" to collapse the panel. The plus button in a server header creates a project in that server, and the plus in the Projects header uses the active server.

### Smart collapse and pins

Smart collapse is enabled by default. Servers start open, projects start collapsed, and the sidebar keeps chats with a status, the selected chat, pinned chats, and recent idle chats visible. Set the **Active chats** window in Settings; the default is 24 hours. Each project can override the global window from its own Settings menu or choose Use global setting.

Pin or unpin a chat using the pin button on the right of its row (replaces the age on hover) or from its context menu. Pinned chats use OpenCode's standard pin icon, stay visible in collapsed projects, and sort first. Expand a project to see its full history in pages of six; collapse it again to return to the smart view. Servers can still be collapsed manually. Turning Smart collapse off restores normal collapse preferences; turning it back on resets manual server and project overrides.

### Sorting and drag-and-drop

Click the sliders icon or right-click the Projects heading to open Settings. Hover **Sort** to choose Servers, Projects, or Chats, then Manual or Recent. The project sliders button and project context menu set sorting for that project's chats. Recent hides drag handles and uses the last completed turn/idle time; working chats come first. Manual preserves the chosen order.

Toggle Smart collapse using the collapse icon beside Settings or the checked menu item. Both Smart collapse and Active chats have short explanatory text in Settings.

Drag a server icon, folder icon, or chat handle to reorder items in Manual mode, including visible chats in collapsed projects. Both source and destination projects must use Manual chat sorting for drag-and-drop. Drop a chat on a project header to make it first. Use **Move to project** in the chat menu or header picker to move between connected servers. Cross-server moves show a progress notification, import the completed transcript into the destination directory and archive the original only after a successful import. The destination project expands and the transferred chat opens when the move completes. The chat must be idle with an empty queue; files and server-local state remain on the original server.

### Project moves and session integration

Moving a chat to another project by drag-and-drop, the chat menu, or the native session menu really moves it: the plugin calls the server's session move endpoint with the target project's working directory, so later turns run in that project. Busy chats use queue delivery and move after the current turn finishes. If the server rejects the move, the chat stays in its source project. Moving to Unassigned only detaches the chat from the plugin project.

Creating a project opens a folder picker first: the system folder dialog on the local server, or a searchable folder browser on a remote server. Browse existing folders, create a named child folder or enter a path. The project takes the selected folder’s name; missing remote folders are created on the owning server before saving. The project is saved only after OpenCode resolves the accessible folder as a working location. Legacy projects with no known directory ask for one before creating or moving a chat. New chats use the project’s directory regardless of which server is active. The Working directory menu changes the target for future chats and moves; it does not relocate existing files or sessions.

Right-click a session in the native sidebar, tab strip, Home, or session header and choose Move to project or Remove from project. The project chip in the session header opens the same picker and shows Unassigned when the chat has no project. Assigned chats get their project name as a badge in native session lists. The plugin chat context menu includes Copy → Session ID, Project ID and Session title.

## Local setup

`plugin/local.js` is optional, ignored by Git, and exports `{ name, serverId, id }`. It binds one chat to a project on first launch.

## Testing

```
node --test test/sidebar.test.cjs
```

---

## Русский

Плагин боковой панели OpenCode Desktop. Чаты объединяются в проекты внутри серверов, поэтому путь к каждому чату: сервер → проект → чат. Перенос чата в другой проект меняет его рабочий каталог в OpenCode через API сервера; файлы на диске остаются на местах.

### Возможности

- **Иерархия проектов:** чаты распределены по серверам и проектам. Проекты можно создавать, переименовывать, удалять и сворачивать; серверы сворачиваются независимо. Отсутствующие привязки восстанавливаются по ID нативного проекта и рабочему каталогу. Существующие привязки и каталоги сохраняются; явный выбор «Без проекта» и удалённые проекты остаются без проекта до восстановления.
- **Умное сворачивание:** в свёрнутых проектах видны работающие чаты, запросы разрешения, вопросы, непрочитанные ответы, ошибки, закреплённые, выбранный и недавние чаты. Режим переключается кнопкой в заголовке панели; окно активности настраивается на 6, 12, 24, 48 или 72 часа глобально или отдельно для каждого проекта.
- **Закрепление чатов:** важные чаты остаются видимыми в начале списка даже в свёрнутом проекте.
- **Сортировка:** ручной режим и режим «Недавние» для серверов, проектов и чатов; отдельная настройка сортировки чатов каждого проекта. В режиме «Недавние» учитывается время последнего завершённого хода, а работающие чаты идут первыми.
- **Перетаскивание:** изменение порядка серверов, проектов и чатов в ручном режиме, перенос чатов между проектами одного сервера с ручной сортировкой.
- **Перенос между проектами:** через API OpenCode с рабочим каталогом каждого проекта. Следующие ходы и новые чаты выполняются в его каталоге.
- **Интеграция с сессиями:** перенос и открепление чатов из нативного меню сессии, бейджи проектов в списках сессий и выбор проекта в заголовке чата.
- **Статусы чатов:** работа отмечается анимированной сеткой точек; отдельно видны непрочитанные ответы, ошибки со сбросом после просмотра, запросы разрешения и вопросы. События завершения работы и просмотра обновляют статус на соответствующем сервере без ожидания остальных. Запущенные субагенты и фоновые задачи удерживают статус работы у корневого чата, даже когда основной ход уже завершён. Статусы имеют приоритет над временем последней активности; свёрнутые разделы показывают самый важный скрытый статус.
- **Чаты со статусом:** кнопка списка в заголовке «Проекты» раскрывает над серверами обновляемый список работающих чатов, непрочитанных ответов, ошибок, вопросов и запросов разрешения со всех серверов, включая свёрнутые проекты. Видимость списка запоминается между запусками приложения; пока опция включена, при отсутствии чатов со статусом список скрывается и не занимает место. В каждой строке показаны сервер, проект и время. Нажатие открывает чат, раскрывает его проект и прокручивает список до него.
- **Управление чатами:** открытие, переименование, закрепление, перенос, скрытие, удаление и экспорт в JSON. В раскрытом проекте показывается по шесть чатов с кнопкой «Загрузить ещё».
- **Нативный интерфейс:** иконки, вложенные меню, цвета темы и диалоги OpenCode на русском и английском. Привязка чатов к проектам, сортировка, закрепления и настройки сворачивания сохраняются после перезапуска.

### Установка

Скачайте ZIP из [GitHub Releases](https://github.com/ivglad/opencode-projects/releases/latest) и распакуйте папку `opencode-projects/` в каталог `plugins/` профиля Desktop. Для установки из исходников скопируйте `plugin/` в `plugins/opencode-projects/`. Требуется OpenCode Desktop 2.6.4 или новее (контракт плагина 1.22). Выдайте разрешения `server-write` для действий с чатами и `workspace-write` для экспорта через системный диалог.

### Использование

Клик по названию сервера или проекта сворачивает и раскрывает его; клик по «Проекты» сворачивает панель. Кнопка «плюс» в заголовке сервера создаёт проект в этом сервере, а «плюс» в общем заголовке использует активный сервер.

#### Умное сворачивание и закрепление

Умное сворачивание включено по умолчанию. Серверы раскрыты, проекты свёрнуты; в панели остаются чаты со статусами, выбранный, закреплённые и недавние обычные чаты. Период **«Активные чаты»** задаётся в настройках, по умолчанию 24 часа. В настройках каждого проекта можно выбрать собственный период или пункт «Общая настройка».

Закрепить или открепить чат можно кнопкой справа в строке (при наведении заменяет время), а также из контекстного меню. Закреплённые чаты отмечены стандартной иконкой OpenCode, остаются видимыми в свёрнутых проектах и идут первыми. Раскройте проект, чтобы увидеть всю историю по шесть чатов на странице; повторное сворачивание вернёт исходный умный вид. Серверы по-прежнему можно сворачивать вручную. Выключение умного сворачивания возвращает обычные настройки сворачивания, повторное включение сбрасывает ручные переопределения серверов и проектов.

#### Сортировка и перетаскивание

Нажмите кнопку с ползунками или правой кнопкой мыши на заголовок «Проекты». Наведите курсор на **«Сортировка»**, выберите «Серверы», «Проекты» или «Чаты», затем «Вручную» либо «Недавние». Кнопка с ползунками у проекта и его контекстное меню задают сортировку чатов этого проекта. В режиме «Недавние» ручки скрыты, порядок определяется временем последнего завершённого хода; работающие чаты идут первыми. Ручной режим сохраняет выбранный порядок.

Умное сворачивание переключается кнопкой рядом с настройками или пунктом меню с галочкой. Под пунктами «Умное сворачивание» и «Активные чаты» в настройках есть краткие пояснения.

В ручном режиме тяните иконку сервера, иконку папки или ручку чата, чтобы изменить порядок, в том числе у видимых чатов свёрнутого проекта. Для перетаскивания чатов оба проекта должны использовать ручную сортировку. Бросьте чат на заголовок проекта, чтобы поставить его первым. Для переноса между подключёнными серверами выберите **«Переместить в проект»** в меню чата или в его заголовке. Во время переноса показывается уведомление, завершённая история импортируется в каталог целевого проекта, а оригинал архивируется только после успешного импорта. По завершении целевой проект раскрывается, перенесённый чат открывается. Чат должен быть неактивным, а его очередь пустой; файлы и локальное состояние остаются на исходном сервере.

#### Перенос между проектами и интеграция с сессиями

Перенос чата в другой проект перетаскиванием, через меню чата или нативное меню сессии действительно перемещает его: плагин вызывает endpoint переноса сессии с рабочим каталогом целевого проекта, поэтому следующие ходы выполняются уже в нём. Работающие чаты переносятся с доставкой `queue`, после завершения текущего хода. Если сервер отклонил перенос, чат остаётся в исходном проекте. Перенос в «Без проекта» только открепляет чат от проекта плагина.

При создании проекта сразу открывается выбор папки: системный диалог на локальном сервере или окно просмотра папок с поиском на удалённом сервере. Можно выбрать существующую папку, создать именованную вложенную папку или ввести путь. Проект получает имя выбранной папки; отсутствующие папки на удалённом сервере создаются на сервере-владельце перед сохранением проекта. Проект сохраняется только после проверки доступности папки и получения рабочего расположения через OpenCode. Для старых проектов без известного каталога перед созданием или переносом чата его нужно указать. Новые чаты используют каталог проекта независимо от активного сервера. Пункт «Рабочий каталог» меняет цель для будущих чатов и переносов; существующие файлы и сессии при этом не перемещаются.

В нативной боковой панели, полосе вкладок, на Home или в заголовке сессии откройте контекстное меню чата и выберите «Переместить в проект» или «Убрать из проекта». Название проекта в заголовке сессии открывает тот же выбор; для чата без проекта показывается «Без проекта». У чатов из проектов в нативных списках сессий появляется бейдж с названием проекта. В контекстном меню чатов плагина есть «Копировать» → ID сессии, ID проекта и название сессии.

### Локальная настройка

`plugin/local.js` необязателен, исключён из Git и экспортирует `{ name, serverId, id }`. Он один раз привязывает чат к проекту при первом запуске.

### Проверка

```
node --test test/sidebar.test.cjs
```
