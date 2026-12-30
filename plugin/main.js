const desktop = require('@opencode/plugin');
const ui = require('@opencode/ui');
const { catalog, inbox, modeFor, recentHoursFor, address, host, normalize } = require('./catalog');
const { shortAge } = require('./format');
const radar = require('./radar');
const actions = require('./actions');

const rowHeight = 28;
const statusRowHeight = 44;
const pageSize = 6;
// Native Recent rows with time/project metadata render at 47pt; leave room
// for about three of them below this plugin instead of four or five.
const maxHeight = 620;
const gap = 1;
const serverGap = 10;
const sectionSpacing = 10;
const separation = 5;
const duration = 160;
const type = { size: 13, weight: 530, lineHeight: 16, tracking: 0, fadeOut: true, minW: 0, shrink: true, grow: 1 };
const meta = { size: 11, weight: 440, lineHeight: 16 };
const button = { h: rowHeight, direction: 'row', align: 'center', role: 'button',
    hoverGroup: true, hover: 'surface-hover', radius: 6, gap: 8, px: 8, w: 'full' };

function grip() {
    const dot = () => ui.box({ w: 2, h: 2, radius: 1, fill: 'icon-weak' });
    const pair = () => ui.row({ gap: 2 }, [dot(), dot()]);
    return ui.col({ gap: 2, revealOnHover: true }, [pair(), pair(), pair()]);
}

function groupKey(group) {
    return group.project.id === inbox ? 'inbox/' + group.serverKey : group.project.id;
}

module.exports = desktop.defineWindow(ctx => {
    const sessions = ctx.GetService('Sessions');
    const locale = ctx.GetService('I18n');
    const text = id => locale.T('nav.' + id);
    const signal = ctx.CreateSignal();
    const motion = ctx.CreateSignal();
    const menuSignal = ctx.CreateSignal();
    const spinSignal = ctx.CreateSignal();
    const timeSignal = ctx.CreateSignal();
    const clock = ctx.GetService('System');
    const app = ctx.GetService('App');
    const api = ctx.GetService('Server');
    const serversService = ctx.GetService('Servers');
    const redraw = () => { signal.Fire(); syncOwners(); };
    const data = catalog(ctx.GetService('Store'), () => ctx.GetService('System').RandomId());
    const pendingImports = new Map();
    const archivedSources = new Set();
    const revealImports = new Set();
    const menu = actions(ctx, data, text, (source, destination, archived) => {
        pendingImports.set(address(destination), destination);
        revealImports.add(address(destination));
        if (archived) archivedSources.add(address(source));
        redraw();
    });
    const owned = new Map();

    let syncingOwners = false;
    function syncOwners(recover = false) {
        if (syncingOwners) return;
        syncingOwners = true;
        try {
            updateOwners(recover);
        } finally {
            syncingOwners = false;
        }
    }

    function updateOwners(recover) {
        let chats;
        try {
            chats = sessions.List({ server: '*' }) || [];
            if (!chats.length) chats = sessions.List() || [];
        } catch (_) { return; }
        if (recover && chats.length) data.reconcile(chats);
        if (typeof sessions.SetOwner !== 'function') return;
        const names = new Map((data.all() || []).map(project => [project.id, project.name]));
        const next = new Map();
        for (const chat of chats) {
            if (!chat || !chat.id || chat.parentId) continue;
            const projectId = data.assigned(address(chat));
            const name = projectId !== inbox ? names.get(projectId) : null;
            if (name) next.set(chat.id, name);
        }
        for (const id of [...owned.keys()]) {
            if (next.has(id)) continue;
            try { sessions.SetOwner(id, null); } catch (_) { return; }
            owned.delete(id);
        }
        for (const [id, name] of next) {
            if (owned.get(id) === name) continue;
            try { sessions.SetOwner(id, { badge: name }); } catch (_) { return; }
            owned.set(id, name);
        }
    }
    let minimized = false;
    let settingsMenuOpen = false;
    let projectSettingsAnchor = null;
    let hoveredProjectActions = null;
    let hoveredChat = null;
    const scroll = Object.create(null);
    let revealChat = null;
    let navigableTree = false;
    const loaded = Object.create(null);
    let dragging = null;
    let target = null;
    let offsets = Object.create(null);
    let timer = null;
    let snapshot = null;
    let marks = Object.create(null);
    let activity = Object.create(null);
    let runningRoots = Object.create(null);
    let marksTimer = null;
    const marksGeneration = new Map();
    const lastBusy = new Map();
    const spinStart = clock.Now();
    let spinTimer = null;
    let spinActive = false;
    let timeTimer = null;
    let paintPhase = 0;

    function indicator(state, hint, owner) {
        if (state === 'busy') {
            const prefix = owner || 'busy';
            const rows = [];
            for (let row = 0; row < 5; row++) {
                const dots = [];
                for (let col = 0; col < 5; col++) {
                    const index = row * 5 + col;
                    dots.push(ui.box({ key: 'dot/' + prefix + '/' + index, w: 2, h: 2, radius: 1, shrink: false,
                        fill: 'icon-weak', opacity: radar.opacity(index, paintPhase) }));
                }
                rows.push(ui.row({ key: 'scan/' + prefix + '/' + row, w: 14, h: 2, gap: 1, align: 'center' }, dots));
            }
            return ui.frame({ key: 'radar/' + prefix, w: 16, h: 16, center: true, shrink: false,
                role: 'status', label: hint, help: hint }, [
                ui.col({ key: 'radar-grid/' + prefix, w: 14, h: 14, gap: 1 }, rows),
            ]);
        }
        const color = state === 'error' ? 'status-danger' : state === 'unread' ? 'accent' : 'status-warning';
        return ui.box({ w: 7, h: 7, radius: 3.5, fill: color, help: hint, label: hint, shrink: false });
    }

    function armSpin() {
        if (spinTimer !== null || !spinActive) return;
        spinTimer = setTimeout(function tick() {
            spinTimer = null;
            if (!spinActive) return;
            spinSignal.Fire();
            armSpin();
        }, 125);
    }

    function ensureSpinner(active) {
        const next = !!active && !app.ReducedMotion();
        if (next === spinActive) {
            if (next) armSpin();
            return;
        }
        spinActive = next;
        if (spinActive) armSpin();
        else if (spinTimer !== null) {
            clearTimeout(spinTimer);
            spinTimer = null;
        }
    }

    function scheduleAge() {
        const wait = Math.max(1000, 60000 - (clock.Now() % 60000));
        timeTimer = setTimeout(() => {
            timeTimer = null;
            timeSignal.Fire();
            scheduleAge();
        }, wait);
    }

    // Plugin API 1.21 has SessionStatus without viewed/unread marks.
    // Read the same server timestamps native Recent uses: unread replies get
    // a blue dot, unseen failures red, and already-read failures clear.
    async function refreshMarks() {
        if (!serversService || typeof serversService.List !== 'function' || !api) return;
        let keys;
        try {
            keys = (serversService.List() || []).map(server => server && server.key).filter(Boolean);
            keys = keys.filter((key, index) => keys.indexOf(key) === index);
        } catch (_) {
            return;
        }
        if (!keys.length) return;
        await Promise.all(keys.map(refreshServerMarks));
    }

    async function refreshServerMarks(server) {
        const hostPart = normalize(server);
        const generation = (marksGeneration.get(hostPart) || 0) + 1;
        marksGeneration.set(hostPart, generation);
        const get = path => Promise.resolve()
            .then(() => api.RequestAsync('GET', path, undefined, { server, timeout: 30 }))
            .catch(() => null);
        const [answer, activeAnswer, jobAnswer] = await Promise.all([
            get('/api/session?archived=false&limit=1000'),
            get('/api/session/active'),
            get('/api/experimental/job?status=running'),
        ]);
        if (generation !== marksGeneration.get(hostPart) || !answer?.ok || !Array.isArray(answer.json?.data)) return;
        const next = Object.create(null);
        const nextActivity = Object.create(null);
        const nextRunning = Object.create(null);
        for (const key of Object.keys(marks)) {
            if (!key.startsWith(hostPart + '\0')) next[key] = marks[key];
        }
        for (const key of Object.keys(activity)) {
            if (!key.startsWith(hostPart + '\0')) nextActivity[key] = activity[key];
        }
        for (const key of Object.keys(runningRoots)) {
            if (!key.startsWith(hostPart + '\0')) nextRunning[key] = runningRoots[key];
        }
        const parents = Object.create(null);
        const directories = Object.create(null);
        for (const session of answer.json.data) {
            if (!session || !session.id) continue;
            const parent = session.parentID || session.parentId || session.parent;
            if (typeof parent === 'string' && parent) parents[session.id] = parent;
            const directory = session.location && session.location.directory;
            if (typeof directory === 'string' && directory) directories[session.id] = directory;
            const time = session.time;
            if (!time) continue;
            const key = hostPart + '\0' + session.id;
            const stamp = time.idle != null ? time.idle : time.updated != null ? time.updated : time.created;
            if (typeof stamp === 'number' && stamp > 0) nextActivity[key] = stamp;
            if (time.idle == null) continue;
            const unread = time.viewed == null || time.idle > time.viewed;
            const failed = session.outcome === 'failed';
            next[key] = failed
                ? unread ? 'error' : 'read'
                : unread ? 'unread' : 'read';
        }
        function rootOf(id) {
            let current = id;
            for (let depth = 0; depth < 64; depth++) {
                const parent = parents[current];
                if (!parent || parent === current) break;
                current = parent;
            }
            return current;
        }
        function markRunning(id) {
            if (typeof id !== 'string' || !id) return;
            nextRunning[hostPart + '\0' + rootOf(id)] = true;
        }
        const active = activeAnswer?.ok ? activeAnswer.json?.data : null;
        if (active && typeof active === 'object' && !Array.isArray(active)) {
            for (const id of Object.keys(active)) markRunning(id);
        }
        const jobs = jobAnswer?.ok && Array.isArray(jobAnswer.json?.data) ? jobAnswer.json.data : [];
        for (const job of jobs) {
            if (!job || job.status !== 'running') continue;
            const kind = job.kind || job.type;
            const sessionID = job.sessionID || job.sessionId;
            if (!sessionID) continue;
            // A child session's own active execution already marks its root above.
            // Held subagent jobs can stay in the job list after their child finished,
            // so they must not keep the root working forever.
            if (kind === 'codemode') {
                markRunning(sessionID);
                continue;
            }
            if (kind !== 'shell' || job.persistent === true) continue;
            const shellID = job.shellID || job.id;
            if (!shellID) continue;
            const directory = directories[sessionID];
            const reply = await Promise.resolve().then(() => api.RequestAsync('GET',
                '/api/shell/' + api.EncodeUri(shellID), undefined,
                directory ? { server, directory, timeout: 30 } : { server, timeout: 30 })).catch(() => null);
            if (generation !== marksGeneration.get(hostPart)) return;
            const shell = reply?.ok ? (reply.json?.data || reply.json) : null;
            if (shell?.status === 'running') markRunning(sessionID);
        }
        if (generation !== marksGeneration.get(hostPart)) return;
        const signature = map => Object.keys(map).sort().map(key => key + '=' + map[key]).join('\n');
        const before = signature(marks) + '\n#' + signature(activity) + '\n#' + signature(runningRoots);
        const after = signature(next) + '\n#' + signature(nextActivity) + '\n#' + signature(nextRunning);
        marks = next;
        activity = nextActivity;
        runningRoots = nextRunning;
        if (before !== after) redraw();
    }

    function scheduleMarks(delay) {
        if (!serversService || typeof serversService.List !== 'function' || !api) return;
        if (marksTimer !== null) clearTimeout(marksTimer);
        marksTimer = setTimeout(() => {
            marksTimer = null;
            refreshMarks().catch(() => {});
        }, delay);
    }

    function seedBusy() {
        try {
            const all = sessions.List({ server: '*' }) || [];
            const chats = all.length ? all : sessions.List() || [];
            for (const chat of chats) {
                if (chat && chat.id) lastBusy.set(address(chat), !!chat.busy);
            }
        } catch (_) { /* Optional warm-up; live transitions still update the map. */ }
    }

    function detectBusyEnd() {
        let ended = false;
        try {
            const all = sessions.List({ server: '*' }) || [];
            const chats = all.length ? all : sessions.List() || [];
            for (const chat of chats) {
                if (!chat || !chat.id) continue;
                const key = address(chat);
                const busy = !!chat.busy;
                if (lastBusy.get(key) && !busy) ended = true;
                lastBusy.set(key, busy);
            }
        } catch (_) { /* A transient list failure will be caught by the next change. */ }
        return ended;
    }

    // Interpolate visual translations only. The pointer's own row and all
    // layout boxes stay fixed, including during rapid changes of direction.
    function animateOffsets(nextTo) {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        const from = offsets;
        const to = nextTo || Object.create(null);
        const keys = Object.keys(from).concat(Object.keys(to));
        if (!keys.length) {
            offsets = Object.create(null);
            return;
        }
        const start = clock.Now();
        const reduced = app.ReducedMotion();
        function tick() {
            const t = reduced ? 1 : Math.min(1, Math.max(0, clock.Now() - start) / duration);
            const ease = 1 - (1 - t) ** 3;
            const next = Object.create(null);
            const seen = Object.create(null);
            for (const key of keys) {
                if (seen[key]) continue;
                seen[key] = true;
                const a = from[key] || 0;
                const b = to[key] || 0;
                if (a || b) next[key] = a + (b - a) * ease;
            }
            offsets = next;
            timer = t < 1 ? setTimeout(tick, 16) : null;
            motion.Fire();
        }
        tick();
    }

    let seed;
    try { seed = require('./local'); } catch (_) { /* Optional, machine-local project binding. */ }
    let defaultServer = 'local';
    try {
        const current = serversService && typeof serversService.Current === 'function'
            ? serversService.Current() : null;
        if (current) defaultServer = normalize(current);
    } catch (_) { /* Fall back to local. */ }
    data.migrate(defaultServer);
    data.initialize(seed);
    data.watch(redraw);
    syncOwners(true);
    sessions.Changed.Connect(session => {
        syncOwners(true);
        signal.Fire();
        let ended = false;
        if (session && session.id) {
            const key = address(session);
            const busy = !!session.busy;
            const wasBusy = lastBusy.get(key);
            lastBusy.set(key, busy);
            ended = wasBusy && !busy;
        } else {
            ended = detectBusyEnd();
        }
        if (ended) {
            if (session?.id) refreshServerMarks(host(session)).catch(() => {});
            else scheduleMarks(0);
        }
    });
    if (typeof api.OnEvent === 'function') {
        const events = ['session.idle', 'session.viewed', 'session.execution.started', 'session.execution.succeeded',
            'session.execution.failed', 'session.execution.interrupted', 'session.status', 'experimental.job.updated'];
        for (const type of events) {
            api.OnEvent(type, { server: '*' }).Connect(event => {
                if (!event || event.type !== type) return;
                if (type === 'session.status' && event.data?.status?.type !== 'idle') return;
                refreshServerMarks(event.serverId || event.server).catch(() => {});
            });
        }
    }
    sessions.RoutedChanged.Connect(() => {
        redraw();
        scheduleMarks(280);
    });
    locale.Changed.Connect(redraw);
    if (serversService && serversService.Changed && typeof serversService.Changed.Connect === 'function') {
        serversService.Changed.Connect(() => {
            syncOwners(true);
            signal.Fire();
            scheduleMarks(120);
        });
    }
    seedBusy();
    scheduleMarks(0);
    scheduleAge();

    function render(view) {
        const bind = fn => view.Handler(fn);
        const version = signal.Version();
        motion.Version();
        menuSignal.Version();
        spinSignal.Version();
        timeSignal.Version();
        const now = clock.Now();
        const reduced = app.ReducedMotion();
        paintPhase = reduced ? 0.62 : (((now - spinStart) / 1000) / radar.loopSeconds) % 1;
        const title = text('projects');
        // Animation-only frames keep the cached session snapshot; state changes
        // increment the main redraw signal and rebuild it.
        if (!snapshot || snapshot.version !== version) {
            const serverList = serversService && typeof serversService.List === 'function'
                ? (serversService.List() || []).map(server => ({
                    key: normalize(server.key), name: server.name || server.label || server.key,
                })) : [];
            const activeSessions = sessions.List({ server: '*' }) || [];
            const known = activeSessions.length ? activeSessions : sessions.List() || [];
            const keys = new Set(known.map(address));
            for (const key of pendingImports.keys()) if (keys.has(key)) pendingImports.delete(key);
            for (const key of archivedSources) if (!keys.has(key)) archivedSources.delete(key);
            const chats = known.filter(chat => !archivedSources.has(address(chat))).concat([...pendingImports.values()]);
            const treeServers = data.read(chats, sessions.Routed(), text('inbox'), marks, serverList, activity, runningRoots);
            snapshot = {
                version,
                servers: treeServers,
                statusRows: treeServers.flatMap(server => server.projects.flatMap(group =>
                    group.rows.filter(row => row.signal !== 'idle').map(row => ({ row, group, server })))),
                order: data.settings(),
            };
        }
        const { servers, order } = snapshot;
        const { statusListOpen } = order;
        const collapsedCache = new Map();
        const statusRows = statusListOpen ? snapshot.statusRows : [];
        const statusListHeight = statusRows.length ? Math.min(pageSize, statusRows.length) * statusRowHeight : 0;
        const treeMaxHeight = maxHeight - rowHeight - statusListHeight;

        let busyVisible = statusRows.some(({ row }) => row.signal === 'busy');
        for (const node of servers) {
            if (node.closed) {
                if (node.signal === 'busy') busyVisible = true;
                continue;
            }
            for (const group of node.projects) {
                if (groupHasVisibleBusy(group)) busyVisible = true;
            }
        }
        ensureSpinner(busyVisible && !minimized);

        function activeServerKey() {
            try {
                const current = serversService && typeof serversService.Current === 'function'
                    ? serversService.Current() : null;
                if (current) return normalize(current);
            } catch (_) { /* Ignore optional service failure. */ }
            const routed = sessions.Routed();
            if (routed && routed.id) return host(routed);
            return servers[0] ? servers[0].key : 'local';
        }

        const heading = ui.row({ h: rowHeight, w: 'full', align: 'center', pr: 4 }, [
            ui.frame({ grow: 1, h: rowHeight, pl: 8, justify: 'center', role: 'button', label: title,
                onContextMenu: bind(event => openSettings(event)),
                onPress: bind(() => { minimized = !minimized; redraw(); }) }, [
                ui.text(title, { size: 13, weight: 530, lineHeight: 16, color: 'text-muted' }),
            ]),
            ui.iconButton({ key: 'sorting', icon: 'sliders', variant: 'ghost-muted', size: 'small', radius: 4,
                menuTrigger: true, pressed: settingsMenuOpen, label: text('settings'), help: text('settings'),
                onPress: bind(() => openSettings()) }),
            ui.iconButton({ key: 'status-chats', icon: 'bullet-list', variant: 'ghost-muted', size: 'small', radius: 4,
                pressed: statusListOpen && !minimized, expanded: statusListOpen && !minimized,
                label: text('statusChats'), help: text('statusChats'),
                onPress: bind(() => {
                    data.setStatusListOpen(minimized || !statusListOpen);
                    minimized = false;
                    menuSignal.Fire();
                }) }),
            ui.iconButton({ key: 'smart-collapse', icon: 'collapse', variant: 'ghost-muted', size: 'small', radius: 4,
                pressed: !!order.smartCollapse, label: text('smartCollapse'), help: text('smartCollapseHelp'),
                onPress: bind(() => data.setSmartCollapse(!data.settings().smartCollapse)) }),
            ui.iconButton({ key: 'new-project', icon: 'plus', variant: 'ghost', size: 'small', label: text('create'),
                onPress: bind(() => { minimized = false; redraw(); return menu.create(activeServerKey()); }) }),

        ]);
        if (minimized) return ui.col({ w: 'full', mb: sectionSpacing }, [heading]);

        function shownCount(group) {
            if (!group.rows.length) return 0;
            if (revealImports.size) {
                for (const [index, row] of group.rows.entries()) {
                    if (!revealImports.delete(row.key)) continue;
                    loaded[group.scope] = Math.max(loaded[group.scope] || pageSize, index + 1);
                }
            }
            return Math.min(group.rows.length, loaded[group.scope] || pageSize);
        }

        function collapsedRows(group) {
            if (!group.closed) return [];
            if (collapsedCache.has(group)) return collapsedCache.get(group);
            const cutoff = recentHoursFor(order, group.scope) * 60 * 60 * 1000;
            let rows;
            if (order.smartCollapse) {
                rows = group.rows.filter(row => {
                    if (row.pinned || row.signal !== 'idle' || row.active) return true;
                    const stamp = row.activity || row.chat.updated || row.chat.created || 0;
                    const age = now - stamp;
                    return stamp > 0 && age >= 0 && age <= cutoff;
                });
            } else {
                rows = group.rows.filter(row => row.pinned || row.active || row.signal === 'busy');
            }
            collapsedCache.set(group, rows);
            return rows;
        }

        function groupBodyHeight(group) {
            if (group.closed) return collapsedRows(group).length * rowHeight;
            if (!group.rows.length) return rowHeight;
            const shown = shownCount(group);
            return (shown + (shown < group.rows.length ? 1 : 0)) * rowHeight;
        }

        function groupHasVisibleBusy(group) {
            if (group.closed) return collapsedRows(group).some(row => row.signal === 'busy');
            const shown = shownCount(group);
            for (let i = 0; i < shown; i++) {
                if (group.rows[i].signal === 'busy') return true;
            }
            return false;
        }

        // Geometry of the visible tree: server header, then each open
        // server's projects. Used only for pointer drag hit testing.
        const layout = [];
        const serverLayout = [];
        let height = 0;
        servers.forEach((node, serverIndex) => {
            const top = height;
            height += rowHeight;
            if (!node.closed) {
                node.projects.forEach((group, projectIndex) => {
                    const size = rowHeight + groupBodyHeight(group);
                    layout.push({ group, serverKey: node.key, top: height, size });
                    height += size;
                    if (projectIndex < node.projects.length - 1) height += gap;
                });
            }
            serverLayout.push({ key: node.key, top, size: height - top });
            if (serverIndex < servers.length - 1) height += serverGap;
        });

        function locateServer(y) {
            if (!dragging || !dragging.server || !servers.length) return null;
            if (y < (scroll.tree || 0) || y >= (scroll.tree || 0) + treeMaxHeight) return null;
            const origin = servers.findIndex(node => node.key === dragging.id);
            if (origin < 0) return null;
            const len = serverLayout.length;
            let at = serverLayout.findIndex(entry => y < entry.top + entry.size / 2);
            if (at < 0) {
                if (origin === len - 1) return null;
                return { server: true, serverKey: serverLayout[len - 1].key, placement: 'after' };
            }
            const adjusted = at > origin ? at - 1 : at;
            if (adjusted === origin) return null;
            return { server: true, serverKey: serverLayout[at].key, placement: 'before' };
        }

        // A seam belongs to the project below it. Both halves adjoining the
        // seam resolve to the same key, independent of visual offsets.
        function folderGap(y) {
            if (!dragging) return null;
            const entries = layout.filter(entry => entry.serverKey === dragging.serverKey);
            if (!entries.length) return null;
            const origin = entries.findIndex(entry => 'folder:' + entry.group.project.id === dragging.source);
            if (origin < 0) return null;
            const top = entries[0].top - rowHeight;
            const last = entries[entries.length - 1];
            const bottom = last.top + last.size;
            if (y < top || y > bottom) return null;
            const at = entries.findIndex(entry => entry.group.project.id === inbox || y < entry.top + rowHeight / 2);
            if (at < 0) {
                if (origin === entries.length - 1) return null;
                return { id: last.group.project.id, serverKey: dragging.serverKey, folder: true, placement: 'after' };
            }
            if (at === origin || at === origin + 1) return null;
            return { id: entries[at].group.project.id, serverKey: dragging.serverKey, folder: true, placement: 'before' };
        }

        function locate(event) {
            if (!dragging) return null;
            const y = dragging.top + event.y + (scroll.tree || 0);
            if (event.x < -8) return null;
            if (y < (scroll.tree || 0) || y >= (scroll.tree || 0) + treeMaxHeight) return null;
            if (dragging.folder) return folderGap(y);
            const area = layout.find(entry => y >= entry.top && y < entry.top + entry.size + gap);
            if (!area) return null;
            if (area.serverKey !== dragging.serverKey) return null;
            const group = area.group;
            if (group.mode !== 'manual') return null;
            const id = group.project.id;
            const local = y - area.top;
            const rows = group.closed ? collapsedRows(group) : group.rows.slice(0, shownCount(group));
            if (local < rowHeight || !rows.length) {
                if (rows.length) {
                    return { id, anchor: rows[0].key, placement: 'before', serverKey: area.serverKey };
                }
                return { id, placement: 'inside', serverKey: area.serverKey };
            }
            const shown = rows.length;
            const pos = (local - rowHeight) / rowHeight;
            if (pos >= shown) {
                return {
                    id, anchor: rows[shown - 1].key, placement: 'after', serverKey: area.serverKey,
                };
            }
            const index = Math.min(Math.floor(pos), shown - 1);
            const anchor = rows[index].key;
            if (dragging.source === 'chat:' + anchor) return null;
            return {
                id, anchor, placement: pos - index < 0.5 ? 'before' : 'after', serverKey: area.serverKey,
            };
        }

        function projectGapTargets(hit) {
            const to = Object.create(null);
            if (!hit || !dragging) return to;
            const server = servers.find(node => node.key === dragging.serverKey);
            const items = server ? server.projects : [];
            const seam = items.findIndex(group => group.project.id === hit.id);
            if (seam < 0) return to;
            for (let i = 0; i < items.length; i++) {
                const id = items[i].project.id;
                if (dragging.source === 'folder:' + id) continue;
                const above = i < seam;
                const distance = above ? seam - i - 1 : i - seam;
                if (distance > 1 || (above && i === 0) || (!above && id === inbox)) continue;
                to[id] = (above ? -1 : 1) * separation * (distance ? 0.4 : 1);
            }
            return to;
        }

        function serverGapTargets(hit) {
            const to = Object.create(null);
            if (!hit || !hit.server || !dragging) return to;
            const targetIndex = servers.findIndex(node => node.key === hit.serverKey);
            if (targetIndex < 0) return to;
            const seam = targetIndex + (hit.placement === 'after' ? 1 : 0);
            for (let i = 0; i < servers.length; i++) {
                const node = servers[i];
                if (node.key === dragging.id) continue;
                const above = i < seam;
                const distance = above ? seam - i - 1 : i - seam;
                if (distance > 1 || (above && i === 0)) continue;
                to['server:' + node.key] = (above ? -1 : 1) * separation * (distance ? 0.4 : 1);
            }
            return to;
        }

        function chatGapTargets(hit, sourceKey) {
            const to = Object.create(null);
            if (!hit || !hit.anchor || !hit.serverKey || !dragging) return to;
            const server = servers.find(node => node.key === hit.serverKey);
            if (!server) return to;
            const group = server.projects.find(item => item.project.id === hit.id);
            if (!group) return to;
            const rows = group.closed ? collapsedRows(group) : group.rows.slice(0, shownCount(group));
            const anchorIndex = rows.findIndex(row => row.key === hit.anchor);
            if (anchorIndex < 0) return to;
            const shown = rows.length;
            const seam = anchorIndex + (hit.placement === 'after' ? 1 : 0);
            for (let i = 0; i < shown; i++) {
                const row = rows[i];
                if (row.key === sourceKey) continue;
                const above = i < seam;
                const distance = above ? seam - i - 1 : i - seam;
                if (distance > 1 || (above && i === 0)) continue;
                to['chat:' + row.key] = (above ? -1 : 1) * separation * (distance ? 0.4 : 1);
            }
            return to;
        }

        function dragPoint(event) {
            // Surface pointer coordinates are local to the moving source row.
            // Convert them to the viewport coordinates captured on press.
            return { x: event.x, y: event.y - ((scroll.tree || 0) - dragging.startScroll) };
        }

        function updateDragTarget(point) {
            const next = dragging.server ? locateServer(dragging.top + point.y + (scroll.tree || 0)) : locate(point);
            if (next === target || (next && target && next.id === target.id && next.anchor === target.anchor &&
                next.placement === target.placement && next.serverKey === target.serverKey)) {
                motion.Fire();
                return;
            }
            target = next;
            animateOffsets(dragging.server ? serverGapTargets(next) : dragging.folder
                ? projectGapTargets(next) : chatGapTargets(next, dragging.source.slice(5)));
        }

        function scrollTree(event) {
            scroll.tree = event.y;
            if (dragging && dragging.preview) updateDragTarget(dragging.point);
        }

        function dragHandle(props) {
            if (!navigableTree) return ui.surface(props);
            // Virtual rows run outside the plugin render context required by
            // ui.surface. A frame supports native drag gestures in that context.
            const { onPointerDown, onPointerMove, onPointerUp, ...layoutProps } = props;
            return ui.frame(Object.assign(layoutProps, {
                onDrag: bind(event => {
                    const point = { x: 12 + (event.dx || 0), y: rowHeight / 2 + (event.dy || 0),
                        button: 'left', cancelled: event.cancelled };
                    if (event.phase === 'down') onPointerDown(point);
                    else if (event.phase === 'move') onPointerMove(point);
                    else if (event.phase === 'up') onPointerUp(point);
                }),
            }));
        }

        function handle(group, entry, name, content) {
            const folder = !entry;
            const source = folder ? 'folder:' + group.project.id : 'chat:' + entry.key;
            const key = JSON.stringify(source);
            const manual = folder
                ? order.projects === 'manual' && group.project.id !== inbox
                : modeFor(order, group.scope) === 'manual';
            if (!manual) {
                return ui.frame({ w: 24, h: rowHeight, center: true }, folder ? [content] : []);
            }
            function move(event) {
                if (!dragging || dragging.source !== source) return;
                const point = dragPoint(event);
                const dx = point.x - dragging.startX;
                const dy = point.y - dragging.start;
                if (!dragging.preview && dx * dx + dy * dy < 16) return;
                dragging.preview = { x: dx, y: dy };
                dragging.point = point;
                updateDragTarget(point);
            }
            const pointer = dragHandle({ key: 'pointer/' + key, label: name, w: 24, h: rowHeight,
                pin: { left: 0, top: 0 },
                onPointerDown: bind(event => {
                    if (event.button !== 'left') return;
                    const area = layout.find(entry => entry.serverKey === group.serverKey &&
                        entry.group.project.id === group.project.id);
                    if (!area) return;
                    const rowIndex = folder ? 0 : (group.closed ? collapsedRows(group) : group.rows).indexOf(entry);
                    if (rowIndex < 0) return;
                    const relative = folder ? 0 : rowHeight + rowIndex * rowHeight;
                    dragging = {
                        source, folder, id: group.project.id, serverKey: group.serverKey,
                        top: area.top + relative - (scroll.tree || 0),
                        start: event.y, startX: event.x, startScroll: scroll.tree || 0,
                    };
                    if (!folder) {
                        dragging.title = name;
                        dragging.signal = entry.signal;
                    }
                    target = null;
                }),
                onPointerMove: bind(move),
                onPointerUp: bind(event => {
                    if (!dragging || dragging.source !== source) return;
                    // Commit the visible seam, not a second hit test mid-animation.
                    const hit = event.cancelled || !dragging.preview ? null
                        : folder ? target : locate(dragPoint(event));
                    dragging = null;
                    target = null;
                    animateOffsets(null);
                    redraw();
                    if (hit) menu.drop(servers, source, hit.id, hit.anchor, hit.placement, hit.serverKey);
                }),
            });
            return ui.frame({ key, w: 24, h: rowHeight, center: true, cursor: 'grab', help: text('drag') }, [content, pointer]);
        }

        function serverHandle(node, content) {
            if (order.servers !== 'manual') {
                return ui.frame({ w: 24, h: rowHeight, center: true }, [content]);
            }
            const source = 'server:' + node.key;
            function move(event) {
                if (!dragging || dragging.source !== source) return;
                const point = dragPoint(event);
                const dx = point.x - dragging.startX;
                const dy = point.y - dragging.start;
                if (!dragging.preview && dx * dx + dy * dy < 16) return;
                dragging.preview = { x: dx, y: dy };
                dragging.point = point;
                updateDragTarget(point);
            }
            const pointer = dragHandle({ key: 'pointer/server/' + node.key, label: node.name,
                w: 24, h: rowHeight, pin: { left: 0, top: 0 },
                onPointerDown: bind(event => {
                    if (event.button !== 'left') return;
                    const entry = serverLayout.find(item => item.key === node.key);
                    if (!entry) return;
                    dragging = {
                        server: true, source, id: node.key, name: node.name,
                        top: entry.top - (scroll.tree || 0), start: event.y, startX: event.x, startScroll: scroll.tree || 0,
                    };
                    target = null;
                }),
                onPointerMove: bind(move),
                onPointerUp: bind(event => {
                    if (!dragging || dragging.source !== source) return;
                    const sourceKey = dragging.id;
                    const hit = event.cancelled || !dragging.preview ? null
                        : locateServer(dragging.top + dragPoint(event).y + (scroll.tree || 0));
                    dragging = null;
                    target = null;
                    animateOffsets(null);
                    redraw();
                    if (hit) data.moveServer(servers.map(item => item.key), sourceKey, hit.serverKey, hit.placement);
                }),
            });
            return ui.frame({ key: 'server-handle/' + node.key, w: 24, h: rowHeight, center: true,
                cursor: 'grab', help: text('drag') }, [content, pointer]);
        }

        function destination(id, entry, children) {
            const key = entry ? 'row/' + JSON.stringify(entry.key) : 'header/' + id;
            return ui.frame({
                key, w: 'full', h: rowHeight,
                offset: { x: 0, y: entry ? offsets['chat:' + entry.key] || 0 : 0 },
            }, children);
        }

        function chatLine(entry, group) {
            const { chat, signal: state, active } = entry;
            const name = chat.title || text('untitled');
            const id = JSON.stringify(entry.key);
            const hovered = hoveredChat === id;
            const label = [name, state !== 'idle' && text(state)].filter(Boolean).join(' · ');
            const titleColor = active ? 'text-strong' : state === 'unread' ? 'text-muted' : 'text-faint';
            const parts = [ui.text(name, Object.assign({}, type, {
                key: 'title', help: label, color: titleColor,
            }))];
            if (entry.pinned) {
                parts.push(ui.icon('opencode-projects:pin', { key: 'pinned/' + id, size: 12, color: 'text-faint',
                    opacity: hovered ? 0 : 1, help: text('pinned') }));
            }
            const trailing = [];
            if (state !== 'idle') {
                trailing.push(ui.frame({ key: 'status/' + id, w: 16, h: 16, center: true, shrink: false }, [
                    indicator(state, text(state), 'chat/' + id),
                ]));
            } else if (!hovered) {
                const age = shortAge(now, entry.activity || chat.updated || chat.created || 0);
                if (age) {
                    trailing.push(ui.text(age, Object.assign({}, meta, {
                        key: 'time', color: active ? 'text-muted' : 'text-faint', tabular: true, shrink: false,
                    })));
                }
            }
            const line = ui.frame({
                direction: 'row', align: 'center', grow: 1, minW: 0, h: rowHeight,
                role: 'button', label, gap: 6, onPress: bind(() => menu.visit(chat)),
            }, parts);
            const source = dragging && dragging.source === 'chat:' + entry.key;
            const pinLabel = text(entry.pinned ? 'unpin' : 'pin');
            if (hovered) {
                trailing.unshift(ui.iconButton({ key: 'pin-button/' + id, icon: 'opencode-projects:pin', variant: 'ghost-muted', size: 'small',
                    radius: 4, pressed: !!entry.pinned, label: pinLabel, help: pinLabel,
                    onPress: bind(() => data.togglePin(entry.key)) }));
            }
            const tail = ui.frame({ key: 'chat-tail/' + id, direction: 'row', align: 'center', justify: 'end',
                w: state === 'idle' ? 36 : 52, h: rowHeight, shrink: false, pr: 8, gap: 2 }, trailing);
            const body = ui.frame(Object.assign({}, button, {
                key: 'chat/' + id, role: 'group', label, px: 0, pl: 8, gap: 0, h: rowHeight, selected: active,
                opacity: source ? 0.18 : 1,
                onHover: bind(event => {
                    if (!event.entered && hoveredChat !== id) return;
                    const next = event.entered ? id : null;
                    if (next === hoveredChat) return;
                    hoveredChat = next;
                    menuSignal.Fire();
                }),
                onContextMenu: bind(event => menu.chatMenu(event, entry, group)),
            }), [handle(group, entry, name, grip()), line, tail]);
            return destination(group.project.id, entry, [body]);
        }

        function statusLine({ row, group, server }) {
            const chat = row.chat;
            const id = 'summary/' + JSON.stringify(row.key);
            const name = chat.title || text('untitled');
            const location = server.name + ' / ' + group.project.name;
            const age = shortAge(now, row.activity || chat.updated || chat.created || 0);
            const label = [name, location, text(row.signal), age].filter(Boolean).join(' · ');
            return ui.frame(Object.assign({}, button, {
                key: 'chat/' + id, direction: 'col', align: 'stretch', h: statusRowHeight,
                gap: 0, py: 4, role: 'button', label, selected: row.active,
                onPress: bind(() => {
                    const index = group.rows.findIndex(item => item.key === row.key);
                    loaded[group.scope] = Math.max(loaded[group.scope] || pageSize, index + 1);
                    data.openServer(server.key);
                    if (group.closed) data.toggle(group);
                    revealChat = row.key;
                    navigableTree = true;
                    menu.visit(chat);
                    redraw();
                }),
                onContextMenu: bind(event => menu.chatMenu(event, row, group)),
            }), [
                ui.row({ align: 'center', h: 18, gap: 6 }, [
                    ui.text(name, Object.assign({}, type, { color: row.active ? 'text-strong' : 'text-muted', help: name })),
                    ui.frame({ w: 16, h: 16, center: true, shrink: false }, [indicator(row.signal, text(row.signal), 'chat/' + id)]),
                ]),
                ui.row({ align: 'center', h: 16, gap: 6 }, [
                    ui.text(location, Object.assign({}, meta, { color: 'text-faint', grow: 1, minW: 0, fadeOut: true, help: location })),
                    ui.text(age, Object.assign({}, meta, { color: 'text-faint', tabular: true, shrink: false })),
                ]),
            ]);
        }

        function projectHeader(group) {
            const { project, rows, closed } = group;
            const id = project.id;
            const visible = closed ? collapsedRows(group) : null;
            const folder = ui.icon('folder', { size: 16, color: 'icon-weak' });
            const header = [ui.text(project.name, Object.assign({}, type, {
                color: 'text-muted', help: project.directory ? project.name + ' · ' + project.directory : project.name,
            }))];
            let headerSignal = group.signal;
            if (closed && visible && visible.length &&
                (order.smartCollapse || group.signal === 'busy')) {
                headerSignal = 'idle';
            }
            if (closed && headerSignal !== 'idle') {
                header.push(indicator(headerSignal, text(headerSignal), 'group/' + groupKey(group)));
            }
            const source = dragging && dragging.folder && dragging.id === id;
            const props = Object.assign({}, button, {
                key: 'project/' + groupKey(group), role: 'group', px: 0, pl: 4, gap: 4,
                opacity: source ? 0.18 : 1,
            });
            if (source) delete props.hover;
            if (target && !target.folder && target.id === id && target.serverKey === group.serverKey &&
                target.placement === 'inside') {
                props.fill = 'surface-hover';
            }
            props.onContextMenu = bind(event => menu.projectMenu(event, group, servers));
            const toggle = ui.frame({ key: 'project-toggle/' + groupKey(group),
                direction: 'row', align: 'center', grow: 1, minW: 0, h: rowHeight, pr: 8,
                role: 'button', label: project.name + ' · ' + text(closed ? 'expand' : 'collapse'),
                onPress: bind(() => { loaded[group.scope] = pageSize; data.toggle(group); }),
            }, header);
            const icon = handle(group, null, project.name, folder);
            const controls = [icon, toggle];
            if (id !== inbox) {
                const sortKey = 'project-sort/' + groupKey(group);
                const sortLabel = text('settings') + ' · ' + project.name;
                const newLabel = text('newChat') + ' · ' + project.name;
                props.onHover = bind(event => {
                    if (!event.entered && hoveredProjectActions !== sortKey) return;
                    const next = event.entered ? sortKey : null;
                    if (next === hoveredProjectActions) return;
                    hoveredProjectActions = next;
                    menuSignal.Fire();
                });
                controls.push(ui.frame({ key: 'project-actions/' + groupKey(group),
                    opacity: hoveredProjectActions === sortKey || projectSettingsAnchor === sortKey ? 1 : 0,
                    pr: 4, shrink: false, gap: 2,
                    direction: 'row', align: 'center' }, [
                    ui.iconButton({ key: sortKey, icon: 'sliders', variant: 'ghost-muted', size: 'small', radius: 4,
                        menuTrigger: true, pressed: projectSettingsAnchor === sortKey, label: sortLabel, help: sortLabel,
                        onPress: bind(() => openProjectSettings(group, sortKey)) }),
                    ui.iconButton({ key: 'new-chat/' + groupKey(group), icon: 'plus', variant: 'ghost', size: 'small',
                        label: newLabel, help: newLabel, onPress: bind(() => menu.newChat(group)) }),
                ]));
            }
            return destination(id, null, [ui.frame(props, controls)]);
        }

        function section(group, appendRow) {
            const { project, rows, closed } = group;
            const contents = [];
            const add = (key, build) => contents.push({ key, build });
            add('header/' + groupKey(group), () => projectHeader(group));
            const visible = closed ? collapsedRows(group) : rows.slice(0, shownCount(group));
            if (!closed && !rows.length) {
                add('empty/' + groupKey(group), () => ui.text(text('empty'), {
                    key: 'empty/' + groupKey(group), pl: 32, size: 12, color: 'text-muted', h: rowHeight, py: 4,
                }));
            }
            for (const item of visible) add('row/' + JSON.stringify(item.key), () => chatLine(item, group));
            if (!closed && visible.length < rows.length) {
                add('more/' + groupKey(group), () => {
                    const label = text('loadMore');
                    return ui.frame(Object.assign({}, button, {
                        key: 'more/' + groupKey(group), role: 'button', label, px: 0, pl: 32, pr: 8, gap: 6,
                        onPress: bind(() => {
                            loaded[group.scope] = Math.min(rows.length, (loaded[group.scope] || pageSize) + pageSize);
                            redraw();
                        }),
                    }), [ui.text(label, { key: 'more-label/' + groupKey(group), size: 12, weight: 440, lineHeight: 16, color: 'text-muted' })]);
                });
            }
            if (appendRow) {
                contents.forEach(({ key, build }, i) => appendRow(build, key, i === contents.length - 1));
                return;
            }
            return ui.col({ key: 'group/' + groupKey(group), w: 'full', offset: { x: 0, y: offsets[project.id] || 0 } },
                contents.map(item => item.build()));
        }

        function serverHeader(node) {
            const label = node.name + ' · ' + text(node.closed ? 'expand' : 'collapse');
            const icon = serverHandle(node, ui.icon('server', {
                key: 'server-icon/' + node.key, size: 16, color: 'text-faint', hoverGroupColor: 'text-strong',
            }));
            const header = [];
            header.push(ui.text(node.name, Object.assign({}, type, {
                key: 'server-name/' + node.key, weight: 440, color: 'text-faint',
                hoverGroupColor: 'text-strong', help: node.name,
            })));
            if (node.closed && node.signal !== 'idle') {
                header.push(indicator(node.signal, text(node.signal), 'server/' + node.key));
            }
            const toggle = ui.frame({ direction: 'row', align: 'center', grow: 1, minW: 0, h: rowHeight,
                gap: 8, pr: 8, role: 'button', label, onPress: bind(() => data.toggleServer(node)),
            }, header);
            const labelText = text('newProject') + ' · ' + node.name;
            const controls = [icon, toggle, ui.frame({ revealOnHover: true, pr: 4, shrink: false }, [
                ui.iconButton({ key: 'new-project/' + node.key, icon: 'plus', variant: 'ghost', size: 'small',
                    label: labelText, help: labelText, onPress: bind(() => menu.create(node.key)) }),
            ])];
            return ui.frame(Object.assign({}, button, {
                key: 'server-row/' + node.key, role: 'group', px: 0, pl: 4, gap: 4,
            }), controls);
        }

        const children = [heading];
        if (statusRows.length) {
            children.push(ui.col({ key: 'status-chat-list', w: 'full', h: statusListHeight, maxH: statusListHeight,
                scrollY: true, shrink: false }, statusRows.map(statusLine)));
        }
        if (!servers.length) {
            children.push(ui.col({ key: 'tree', scrollY: true, gap: serverGap, maxH: treeMaxHeight, minH: 0, w: 'full',
                onScroll: bind(scrollTree) }, [
                ui.text(text('empty'), { key: 'empty-projects', pl: 8, size: 12, color: 'text-muted', h: rowHeight }),
            ]));
        } else {
            if (navigableTree) {
                // The native virtual list exposes scrollToIndex. Preserve the
                // visible row heights and spacing used for drag hit testing.
                const flat = [];
                function append(build, key, offset, opacity, spacing = 0) {
                    flat.push({ key, build: () => ui.frame({ key: 'virtual/' + key, w: 'full', h: rowHeight + spacing,
                        offset: { x: 0, y: offset }, opacity }, [build()]) });
                }
                servers.forEach((server, serverIndex) => {
                    const serverOffset = offsets['server:' + server.key] || 0;
                    const opacity = dragging?.server && dragging.id === server.key ? 0.18 : 1;
                    const groups = server.closed ? [] : server.projects;
                    const trailing = serverIndex < servers.length - 1 ? serverGap : 0;
                    append(() => serverHeader(server), 'server-row/' + server.key, serverOffset, opacity, groups.length ? 0 : trailing);
                    groups.forEach((group, groupIndex) => {
                        section(group, (row, key, last) => {
                            const spacing = last ? (groupIndex < groups.length - 1 ? gap : trailing) : 0;
                            append(row, key, serverOffset + (offsets[group.project.id] || 0), opacity, spacing);
                        });
                    });
                });
                const index = revealChat == null ? -1 : flat.findIndex(row => row.key === 'row/' + JSON.stringify(revealChat));
                children.push(ui.virtualList({ key: 'tree', w: 'full', h: Math.min(height, treeMaxHeight), maxH: treeMaxHeight,
                    count: flat.length, estimatedRowHeight: rowHeight,
                    version: [version, motion.Version(), menuSignal.Version(), spinSignal.Version(), timeSignal.Version()].join('/'),
                    rowKey: i => flat[i].key, renderRow: i => flat[i].build(), scrollToIndex: index < 0 ? undefined : index,
                    onScroll: bind(scrollTree), onVisibleRows: bind(event => {
                        if (revealChat != null && index >= event.first && index <= event.last) {
                            revealChat = null;
                            menuSignal.Fire();
                        }
                    }) }));
            } else {
                const serverNodes = servers.map(node => ui.frame({
                    key: 'server/' + node.key, direction: 'col', w: 'full',
                    offset: { x: 0, y: offsets['server:' + node.key] || 0 },
                    opacity: dragging && dragging.server && dragging.id === node.key ? 0.18 : 1,
                }, [serverHeader(node), node.closed
                    ? ui.frame({ key: 'server-closed/' + node.key, w: 'full', h: 0 })
                    : ui.col({ key: 'server-projects/' + node.key, w: 'full', pl: 0, gap }, node.projects.map(group => section(group)))]));
                children.push(ui.col({ key: 'tree', scrollY: true, gap: serverGap, maxH: treeMaxHeight, minH: 0, w: 'full',
                    onScroll: bind(scrollTree) }, serverNodes));
            }
        }

        const lifted = dragging && dragging.folder && dragging.preview
            ? data.all().find(project => project.id === dragging.id) : null;
        if (lifted) {
            let liftedSignal = 'idle';
            for (const node of servers) {
                for (const group of node.projects) {
                    if (group.project.id === lifted.id) liftedSignal = group.signal;
                }
            }
            const preview = [ui.icon('folder', { size: 16, color: 'icon-weak' }),
                ui.text(lifted.name, Object.assign({}, type, { color: 'text-muted' }))];
            if (liftedSignal !== 'idle') {
                preview.push(indicator(liftedSignal, text(liftedSignal), 'lifted/' + lifted.id));
            }
            children.push(ui.frame({ key: 'moving-project', direction: 'row', align: 'center',
                pin: { top: rowHeight + statusListHeight + dragging.top, left: 0, right: 0 }, offset: dragging.preview,
                h: rowHeight, px: 8, gap: 8, cursor: 'grabbing',
            }, preview));
        }
        if (dragging && dragging.server && dragging.preview) {
            children.push(ui.frame({ key: 'moving-server', direction: 'row', align: 'center',
                pin: { top: rowHeight + statusListHeight + dragging.top, left: 0, right: 0 }, offset: dragging.preview,
                h: rowHeight, px: 8, gap: 8, cursor: 'grabbing',
            }, [
                ui.icon('server', { size: 16, color: 'icon-weak' }),
                ui.text(dragging.name, Object.assign({}, type, { color: 'text-muted' })),
            ]));
        }
        if (dragging && !dragging.folder && !dragging.server && dragging.preview) {
            const ghost = [ui.text(dragging.title, Object.assign({}, type, { color: 'text-strong' }))];
            if (dragging.signal && dragging.signal !== 'idle') {
                ghost.push(indicator(dragging.signal, text(dragging.signal), 'moving/chat'));
            }
            children.push(ui.frame({ key: 'moving-chat', direction: 'row', align: 'center',
                pin: { top: rowHeight + statusListHeight + dragging.top, left: 0, right: 0 }, offset: dragging.preview,
                h: rowHeight, pl: 32, pr: 8, gap: 6, cursor: 'grabbing',
            }, ghost));
        }
        return ui.col({ key: 'navigator', maxH: maxHeight, mb: sectionSpacing, w: 'full' }, children);
    }

    function sortEntry(kind, mode) {
        return {
            id: kind,
            title: text('sort.' + kind),
            detail: text('sort.' + mode),
            children: ['manual', 'updated'].map(choice => ({
                id: kind + '/' + choice,
                title: text('sort.' + choice),
                checked: mode === choice,
            })),
        };
    }

    async function openSettings(event) {
        const order = data.settings();
        const position = event && event.x != null && event.y != null
            ? { x: event.x, y: event.y } : { anchorKey: 'sorting', align: 'end' };
        const items = [
            { id: 'sorting', title: text('sort'), children: ['servers', 'projects', 'chats'].map(kind => sortEntry(kind, order[kind])) },
            { id: 'smart-collapse', title: text('smartCollapse'), checked: !!order.smartCollapse },
            { kind: 'group', title: text('smartCollapseHelp') },
        ];
        if (order.smartCollapse) {
            items.push({ id: 'active-chats', title: text('activeChats'), children: [6, 12, 24, 48, 72].map(hours => ({
                id: 'hours/' + hours, title: text('hours' + hours), checked: order.smartRecentHours === hours,
            })) }, { kind: 'group', title: text('activeChatsHelp') });
        }
        settingsMenuOpen = true;
        menuSignal.Fire();
        let picked;
        try {
            picked = await ctx.GetService('Menu').OpenAsync({ ...position, label: text('settings'), minWidth: 220, items });
        } finally {
            settingsMenuOpen = false;
            menuSignal.Fire();
        }
        if (picked === 'smart-collapse') {
            data.setSmartCollapse(!data.settings().smartCollapse);
        } else if (picked && picked.startsWith('hours/')) {
            data.setRecentHours(Number(picked.slice(6)));
        } else if (picked) {
            const [kind, mode] = picked.split('/');
            data.sort(kind, mode, snapshot ? snapshot.servers : []);
        }
    }

    async function openProjectSettings(group, anchorKey) {
        projectSettingsAnchor = anchorKey;
        menuSignal.Fire();
        try {
            const order = data.settings();
            const mode = modeFor(order, group.scope);
            const items = [{ id: 'sorting', title: text('sort'), children: [sortEntry('chats', mode)] }];
            if (order.smartCollapse) {
                const override = order.projectRecentHours[group.scope];
                items.push({ id: 'active-chats', title: text('activeChats'), children: [
                    { id: 'hours/default', title: text('hoursDefault'), checked: override == null },
                    ...[6, 12, 24, 48, 72].map(hours => ({
                        id: 'hours/' + hours, title: text('hours' + hours), checked: override === hours,
                    })),
                ] }, { kind: 'group', title: text('activeChatsHelp') });
            }
            const picked = await ctx.GetService('Menu').OpenAsync({
                anchorKey, align: 'end', minWidth: 220,
                label: text('settings') + ' · ' + group.project.name,
                items,
            });
            if (picked && picked.startsWith('chats/')) {
                data.sort('chats', picked.slice(6), snapshot ? snapshot.servers : [], group.scope);
            } else if (picked && picked.startsWith('hours/')) {
                data.setRecentHours(picked === 'hours/default' ? null : Number(picked.slice(6)), group.scope);
            }
        } finally {
            if (projectSettingsAnchor === anchorKey) {
                projectSettingsAnchor = null;
                menuSignal.Fire();
            }
        }
    }

    function renderHeader(view, props) {
        const bind = fn => view.Handler(fn);
        signal.Version();
        const sessionId = props && props.sessionId;
        if (!sessionId) return ui.frame({ key: 'project-picker/empty', w: 0, h: 0 });
        const info = menu.sessionProject(sessionId);
        if (!info) return ui.frame({ key: 'project-picker/missing/' + sessionId, w: 0, h: 0 });
        const name = info.project ? info.project.name : text('inbox');
        const label = text('move') + ' · ' + name;
        const compact = !!(props && props.compact);
        const children = [ui.icon('folder', {
            key: 'project-icon/' + sessionId, size: 14, color: 'icon-weak',
        })];
        if (!compact) {
            children.push(ui.text(name, {
                key: 'project-name/' + sessionId, size: 12, weight: 440, lineHeight: 16, color: 'text-muted',
            }));
        }
        return ui.frame({
            key: 'project-picker/' + sessionId, direction: 'row', align: 'center', h: 24, px: 6, gap: 4,
            radius: 6, hoverGroup: true, hover: 'surface-hover', role: 'button', label, help: label,
            shrink: false, onPress: bind(() => menu.moveChat(sessionId)),
        }, children);
    }

    ctx.AddSlot({ id: 'navigator', at: 'sidebar.section', order: 20, render });
    ctx.AddSlot({ id: 'project-picker', at: 'session.header', order: 50, render: renderHeader });
    ctx.AddMenuItem({
        id: 'move-to-project', menu: 'session.row', title: text('move'), icon: 'folder', order: 10,
        when: sessionId => menu.canMoveChat(sessionId),
        run: sessionId => menu.moveChat(sessionId),
    });
    ctx.AddMenuItem({
        id: 'remove-from-project', menu: 'session.row', title: text('detach'), order: 20,
        when: sessionId => menu.canDetachChat(sessionId),
        run: sessionId => menu.detachChat(sessionId),
    });
    ctx.AddCommand({ id: 'create', title: text('create'), group: text('projects'), run: () => menu.create() });
});
