# OpenCode Projects

**English** | [Русский](#русский)

![OpenCode Projects preview](assets/preview.png)

Sidebar plugin for OpenCode Desktop. Chats are grouped into projects inside each server, giving a clear server → project → chat path. Moving a chat between projects leaves files on disk unchanged.

## Benefits

- All servers, projects, and chats in one sidebar.
- Projects per server: create from the server header, rename, delete, and reorder.
- Manual or Recent sorting for servers, projects, and chats, with per-project chat sorting.
- Smooth drag-and-drop at every level and a context menu for moving chats within a server.
- Move or detach chats from OpenCode's native session menu, with project badges on native session rows and a project picker in the session header.
- Clear statuses: permission requests and questions, errors that clear after viewing, unread replies, and working chats; collapsed sections show the top priority status.
- Six chats per page with "Load more", JSON export, and English/Russian UI.

## Installation

Copy `plugin/` into `plugins/opencode-projects/` in the Desktop profile directory. OpenCode Desktop 2.6.4 or newer is required (plugin contract 1.22). Grant `server-write` for chat actions and `workspace-write` for export through the system save dialog.

## Usage

Click a server or project name to collapse or expand it; click "Projects" to collapse the panel. The plus button in a server header creates a project in that server, and the plus in the Projects header uses the active server.

**Smart collapse** is enabled by default in Settings: servers stay open, projects start collapsed, and each collapsed project shows chats with a status (working, waiting for permission or an answer, error, unread) plus the currently selected chat. Idle chats stay hidden. A project can still be expanded manually; toggling Smart collapse off and on collapses all projects again, while turning it off restores the normal tree. Reopening a project resets its chat page to six.

Drag a server icon, folder icon, or chat handle to reorder items in Manual mode. Drop a chat on a project header to make it first. Cross-server moves are blocked; the chat context menu lists projects from the same server.

The sliders button or right-click on the Projects heading opens **Settings**. Its **Sorting** submenu contains Server sorting, Project sorting, and Chat sorting, each with Manual and Recent choices. A project's context menu sets Chat sorting for that project. Recent mode hides drag handles and sorts by activity, treating chats that are still working as the freshest even before their saved timestamp advances; Manual mode keeps the chosen order.

Right-click a session in the native sidebar, tab strip, Home, or session header and choose Move to project or Remove from project. The project chip in the session header opens the same picker and shows Unassigned when the chat has no project. Assigned chats get their project name as a badge in native session lists.

## Local setup

`plugin/local.js` is optional, ignored by Git, and exports `{ name, serverId, id }`. It binds one chat to a project on first launch.

## Testing

```
node --test test/sidebar.test.cjs
```

---

## Русский

Плагин боковой панели OpenCode Desktop. Чаты объединяются в проекты внутри серверов, поэтому путь к каждому чату: сервер → проект → чат. Перенос чата между проектами не меняет файлы на диске.

### Преимущества

- Все серверы, проекты и чаты в одной панели.
- Проекты внутри серверов: создание из заголовка сервера, переименование, удаление и изменение порядка.
- Ручная сортировка или по недавним для серверов, проектов и чатов; у каждого проекта свой режим сортировки чатов.
- Плавное перетаскивание на всех уровнях и контекстное меню для переноса чатов внутри сервера.
- Перенос и открепление чатов из нативного меню сессии OpenCode, бейджи проектов в нативных строках сессий и выбор проекта в заголовке сессии.
- Понятные статусы: запрос разрешения и вопрос, ошибка со сбросом после просмотра, непрочитанный ответ и работающий чат; свёрнутые разделы показывают самый важный статус.
- По шесть чатов на странице с кнопкой «Загрузить ещё», экспорт в JSON и интерфейс на английском и русском.

### Установка

Скопируйте `plugin/` в каталог `plugins/opencode-projects/` профиля Desktop. Требуется OpenCode Desktop 2.6.4 или новее (контракт плагина 1.22). Выдайте разрешения `server-write` для действий с чатами и `workspace-write` для экспорта через системный диалог.

### Использование

Клик по названию сервера или проекта сворачивает и раскрывает его; клик по «Проекты» сворачивает панель. Кнопка «плюс» в заголовке сервера создаёт проект в этом сервере, а «плюс» в общем заголовке использует активный сервер.

**Умное сворачивание** включено по умолчанию в «Настройках»: серверы остаются раскрытыми, проекты начинают свёрнутыми, а каждый свёрнутый проект показывает чаты со статусами (в работе, ожидает разрешения или ответа, ошибка, непрочитанный ответ) и выбранный сейчас чат. Обычные чаты скрыты. Проект можно раскрыть вручную; переключение «Умного сворачивания» выключить и включить снова сворачивает все проекты заново, а выключение возвращает обычное дерево. Повторное раскрытие проекта снова показывает первые шесть чатов.

В ручном режиме тяните иконку сервера, иконку папки или ручку чата, чтобы изменить порядок. Бросьте чат на заголовок проекта, чтобы поставить его первым. Перенос между серверами запрещён; контекстное меню чата показывает проекты его сервера.

Кнопка с ползунками или правый клик по заголовку «Проекты» открывает **Настройки**. В подменю **Сортировка** находятся сортировка серверов, проектов и чатов, у каждой есть режимы «Вручную» и «Недавние». Контекстное меню проекта задаёт сортировку его чатов. В режиме «Недавние» ручки скрыты, порядок идёт по активности: работающие чаты считаются самыми свежими, даже пока их сохранённая отметка времени не обновилась. В ручном режиме сохраняется выбранный порядок.

В нативной боковой панели, полосе вкладок, на Home или в заголовке сессии откройте контекстное меню чата и выберите «Переместить в проект» или «Убрать из проекта». Название проекта в заголовке сессии открывает тот же выбор; для чата без проекта показывается «Без проекта». У чатов из проектов в нативных списках сессий появляется бейдж с названием проекта.

### Локальная настройка

`plugin/local.js` необязателен, исключён из Git и экспортирует `{ name, serverId, id }`. Он один раз привязывает чат к проекту при первом запуске.

### Проверка

```
node --test test/sidebar.test.cjs
```
