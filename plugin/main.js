const desktop = require('@opencode/plugin');
const ui = require('@opencode/ui');
const { catalog, inbox, modeFor, address, host, normalize } = require('./catalog');
const { shortAge } = require('./format');
const radar = require('./radar');
const actions = require('./actions');

const rowHeight = 28;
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
    const spinSignal = ctx.CreateSignal();
    const timeSignal = ctx.CreateSignal();
    const clock = ctx.GetService('System');
    const app = ctx.GetService('App');
    const api = ctx.GetService('Server');
    const serversService = ctx.GetService('Servers');
    const popovers = ctx.GetService('Popover');
    const redraw = () => { signal.Fire(); syncOwners(); };
    const data = catalog(ctx.GetService('Store'), () => ctx.GetService('System').RandomId());
    const menu = actions(ctx, data, text);
    const owned = new Map();

    function syncOwners() {
        let chats;
        try {
            chats = sessions.List({ server: '*' }) || [];
            if (!chats.length) chats = sessions.List() || [];
        } catch (_) { return; }
        if (chats.length) data.learnDirectories(chats);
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
    const scroll = Object.create(null);
    const loaded = Object.create(null);
    let dragging = null;
    let target = null;
    let offsets = Object.create(null);
    let timer = null;
    let snapshot = null;
    let marks = Object.create(null);
    let activity = Object.create(null);
    let marksTimer = null;
    let marksGeneration = 0;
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
        const generation = ++marksGeneration;
        const answers = await Promise.all(keys.map(async key => {
            try {
                const answer = await api.RequestAsync('GET', '/api/session?archived=false&limit=1000',
                    undefined, { server: key, timeout: 30 });
                if (!answer || !answer.ok || !answer.json || !Array.isArray(answer.json.data)) {
                    return { key, sessions: null };
                }
                return { key, sessions: answer.json.data };
            } catch (_) {
                return { key, sessions: null };
            }
        }));
        if (generation !== marksGeneration) return;
        const next = Object.create(null);
        const nextActivity = Object.create(null);
        const fetched = Object.create(null);
        for (const answer of answers) {
            if (answer.sessions) fetched[normalize(answer.key)] = true;
        }
        for (const key of Object.keys(marks)) {
            const hostPart = key.slice(0, key.indexOf('\0'));
            if (!fetched[hostPart]) next[key] = marks[key];
        }
        for (const key of Object.keys(activity)) {
            const hostPart = key.slice(0, key.indexOf('\0'));
            if (!fetched[hostPart]) nextActivity[key] = activity[key];
        }
        for (const answer of answers) {
            if (!answer.sessions) continue;
            const hostPart = normalize(answer.key);
            for (const session of answer.sessions) {
                const time = session && session.time;
                if (!session || !session.id || !time) continue;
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
        }
        const signature = map => Object.keys(map).sort().map(key => key + '=' + map[key]).join('\n');
        const before = signature(marks) + '\n#' + signature(activity);
        const after = signature(next) + '\n#' + signature(nextActivity);
        marks = next;
        activity = nextActivity;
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
    syncOwners();
    sessions.Changed.Connect(session => {
        redraw();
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
        if (ended) scheduleMarks(180);
    });
    sessions.RoutedChanged.Connect(() => {
        redraw();
        scheduleMarks(280);
    });
    locale.Changed.Connect(redraw);
    if (serversService && serversService.Changed && typeof serversService.Changed.Connect === 'function') {
        serversService.Changed.Connect(() => {
            redraw();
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
            const chats = activeSessions.length ? activeSessions : sessions.List() || [];
            snapshot = {
                version,
                servers: data.read(chats, sessions.Routed(), text('inbox'), marks, serverList, activity),
                order: data.settings(),
            };
        }
        const { servers, order } = snapshot;
        const collapsedCache = new Map();

        let busyVisible = false;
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

        function settingsPosition(event) {
            if (event && event.x != null && event.y != null) return { x: event.x, y: event.y };
            return { anchorKey: 'sorting', triggerKey: 'sorting', side: 'right', align: 'start', gap: 4 };
        }
        function toggleSettings() {
            popovers.Toggle(Object.assign({ id: 'settings' }, settingsPosition()));
        }
        function openSettings(event) {
            popovers.Open(Object.assign({ id: 'settings' }, settingsPosition(event)));
        }

        function openProjectSettings(group) {
            const anchorKey = 'project-toggle/' + groupKey(group);
            popovers.Open({
                id: 'project-settings', anchorKey, triggerKey: anchorKey,
                side: 'right', align: 'start', gap: 4,
                data: { scope: group.scope, name: group.project.name },
            });
        }

        const heading = ui.row({ h: rowHeight, w: 'full', align: 'center', pr: 4 }, [
            ui.frame({ grow: 1, h: rowHeight, pl: 8, justify: 'center', role: 'button', label: title,
                onContextMenu: bind(event => openSettings(event)),
                onPress: bind(() => { minimized = !minimized; redraw(); }) }, [
                ui.text(title, { size: 13, weight: 530, lineHeight: 16, color: 'text-muted' }),
            ]),
            ui.iconButton({ key: 'sorting', icon: 'settings-gear', variant: 'ghost', size: 'small',
                label: text('settings'), help: text('settings'), onPress: bind(() => toggleSettings()) }),
            ui.iconButton({ key: 'new-project', icon: 'plus', variant: 'ghost', size: 'small', label: text('create'),
                onPress: bind(() => { minimized = false; redraw(); menu.create(activeServerKey()); }) }),
        ]);
        if (minimized) return ui.col({ w: 'full', mb: sectionSpacing }, [heading]);

        function shownCount(group) {
            if (!group.rows.length) return 0;
            return Math.min(group.rows.length, loaded[group.scope] || pageSize);
        }

        function collapsedRows(group) {
            if (!group.closed) return [];
            if (collapsedCache.has(group)) return collapsedCache.get(group);
            const cutoff = order.smartRecentHours * 60 * 60 * 1000;
            let rows;
            if (order.smartCollapse) {
                rows = group.fullClosed
                    ? group.rows.filter(row => row.pinned || row.active)
                    : group.rows.filter(row => {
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
            if (y < (scroll.tree || 0) || y >= (scroll.tree || 0) + maxHeight - rowHeight) return null;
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
            if (dragging.folder) return folderGap(y);
            if (y < (scroll.tree || 0) || y >= (scroll.tree || 0) + maxHeight - rowHeight) return null;
            const area = layout.find(entry => y >= entry.top && y < entry.top + entry.size + gap);
            if (!area) return null;
            if (area.serverKey !== dragging.serverKey) return null;
            const group = area.group;
            const id = group.project.id;
            const local = y - area.top;
            if (local < rowHeight || !group.rows.length || group.closed) {
                if (group.mode === 'manual' && !group.closed && group.rows.length) {
                    return { id, anchor: group.rows[0].key, placement: 'before', serverKey: area.serverKey };
                }
                return { id, placement: 'inside', serverKey: area.serverKey };
            }
            if (group.mode !== 'manual') return { id, placement: 'inside', serverKey: area.serverKey };
            const shown = shownCount(group);
            const pos = (local - rowHeight) / rowHeight;
            if (pos >= shown) {
                return {
                    id, anchor: group.rows[shown - 1].key, placement: 'after', serverKey: area.serverKey,
                };
            }
            const index = Math.min(Math.floor(pos), shown - 1);
            const anchor = group.rows[index].key;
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
            const anchorIndex = group.rows.findIndex(row => row.key === hit.anchor);
            if (anchorIndex < 0) return to;
            const shown = shownCount(group);
            const seam = anchorIndex + (hit.placement === 'after' ? 1 : 0);
            for (let i = 0; i < shown; i++) {
                const row = group.rows[i];
                if (row.key === sourceKey) continue;
                const above = i < seam;
                const distance = above ? seam - i - 1 : i - seam;
                if (distance > 1 || (above && i === 0)) continue;
                to['chat:' + row.key] = (above ? -1 : 1) * separation * (distance ? 0.4 : 1);
            }
            return to;
        }

        function handle(group, entry, name, content) {
            const folder = !entry;
            const source = folder ? 'folder:' + group.project.id : 'chat:' + entry.key;
            const key = JSON.stringify(source);
            const manual = folder
                ? order.projects === 'manual' && group.project.id !== inbox
                : modeFor(order, group.scope) === 'manual' && !group.closed;
            if (!manual) {
                return ui.frame({ w: 24, h: rowHeight, center: true }, folder ? [content] : []);
            }
            function move(event) {
                if (!dragging || dragging.source !== source) return;
                const dx = event.x - dragging.startX;
                const dy = event.y - dragging.start;
                if (!dragging.preview && dx * dx + dy * dy < 16) return;
                dragging.preview = { x: dx, y: dy };
                const next = locate(event);
                if (next === target || (next && target && next.id === target.id && next.anchor === target.anchor &&
                    next.placement === target.placement && next.serverKey === target.serverKey)) {
                    motion.Fire();
                    return;
                }
                target = next;
                animateOffsets(folder ? projectGapTargets(next) : chatGapTargets(next, entry.key));
            }
            const pointer = ui.surface({ key: 'pointer/' + key, label: name, w: 24, h: rowHeight,
                pin: { left: 0, top: 0 },
                onPointerDown: bind(event => {
                    if (event.button !== 'left') return;
                    const area = layout.find(entry => entry.serverKey === group.serverKey &&
                        entry.group.project.id === group.project.id);
                    if (!area) return;
                    const rowIndex = folder ? 0 : area.group.rows.indexOf(entry);
                    const relative = folder ? 0 : rowHeight + rowIndex * rowHeight;
                    dragging = {
                        source, folder, id: group.project.id, serverKey: group.serverKey,
                        top: area.top + relative - (scroll.tree || 0),
                        start: event.y, startX: event.x,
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
                        : folder ? target : locate(event);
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
                const dx = event.x - dragging.startX;
                const dy = event.y - dragging.start;
                if (!dragging.preview && dx * dx + dy * dy < 16) return;
                dragging.preview = { x: dx, y: dy };
                const next = locateServer(dragging.top + event.y + (scroll.tree || 0));
                if (next === target || (next && target &&
                    next.serverKey === target.serverKey && next.placement === target.placement)) {
                    motion.Fire();
                    return;
                }
                target = next;
                animateOffsets(serverGapTargets(next));
            }
            const pointer = ui.surface({ key: 'pointer/server/' + node.key, label: node.name,
                w: 24, h: rowHeight, pin: { left: 0, top: 0 },
                onPointerDown: bind(event => {
                    if (event.button !== 'left') return;
                    const entry = serverLayout.find(item => item.key === node.key);
                    if (!entry) return;
                    dragging = {
                        server: true, source, id: node.key, name: node.name,
                        top: entry.top - (scroll.tree || 0), start: event.y, startX: event.x,
                    };
                    target = null;
                }),
                onPointerMove: bind(move),
                onPointerUp: bind(event => {
                    if (!dragging || dragging.source !== source) return;
                    const sourceKey = dragging.id;
                    const hit = event.cancelled || !dragging.preview ? null
                        : locateServer(dragging.top + event.y + (scroll.tree || 0));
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
            const label = state === 'idle' ? name : name + ' · ' + text(state);
            const titleColor = active ? 'text-strong' : state === 'unread' ? 'text-muted' : 'text-faint';
            const parts = [ui.text(name, Object.assign({}, type, {
                key: 'title', help: label, color: titleColor,
            }))];
            if (entry.pinned) {
                parts.push(ui.frame({ key: 'pin/' + id, w: 16, h: 16, center: true, shrink: false,
                    help: text('pinned'), label: text('pinned'), role: 'status' }, [
                    ui.icon('pin', { key: 'pin-icon/' + id, size: 12,
                        color: active ? 'text-muted' : 'text-faint' }),
                ]));
            }
            if (state !== 'idle') {
                parts.push(ui.frame({ key: 'status/' + id, w: 16, h: 16, center: true, shrink: false }, [
                    indicator(state, text(state), 'chat/' + id),
                ]));
            } else {
                const age = shortAge(now, entry.activity || chat.updated || chat.created || 0);
                if (age) {
                    parts.push(ui.text(age, Object.assign({}, meta, {
                        key: 'time', color: active ? 'text-muted' : 'text-faint', tabular: true, shrink: false,
                    })));
                }
            }
            const line = ui.frame({
                direction: 'row', align: 'center', grow: 1, minW: 0, h: rowHeight,
                role: 'button', label, pr: 8, gap: 6, onPress: bind(() => menu.visit(chat)),
            }, parts);
            const source = dragging && dragging.source === 'chat:' + entry.key;
            return destination(group.project.id, entry, [ui.frame(Object.assign({}, button, {
                key: 'chat/' + id, role: 'group', label, px: 0, pl: 8, gap: 0, h: rowHeight, selected: active,
                opacity: source ? 0.18 : 1,
                onContextMenu: bind(event => menu.chatMenu(event, entry, group)),
            }), [handle(group, entry, name, grip()), line])]);
        }

        function section(group) {
            const { project, rows, closed } = group;
            const id = project.id;
            const visible = closed ? collapsedRows(group) : null;
            const folder = ui.icon('folder', { size: 16, color: 'icon-weak' });
            const header = [ui.text(project.name, Object.assign({}, type, {
                color: 'text-muted', help: project.directory ? project.name + ' · ' + project.directory : project.name,
            }))];
            let headerSignal = group.signal;
            if (closed && visible && visible.length &&
                ((order.smartCollapse && !group.fullClosed) || (!order.smartCollapse && group.signal === 'busy'))) {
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
                const sortLabel = text('sortChats') + ' · ' + project.name;
                const newLabel = text('newChat') + ' · ' + project.name;
                controls.push(ui.frame({ revealOnHover: true, pr: 4, shrink: false, gap: 2,
                    direction: 'row', align: 'center' }, [
                    ui.iconButton({ key: sortKey, icon: 'settings-gear', variant: 'ghost', size: 'small',
                        label: sortLabel, help: sortLabel, onPress: bind(() => openProjectSettings(group)) }),
                    ui.iconButton({ key: 'new-chat/' + groupKey(group), icon: 'plus', variant: 'ghost', size: 'small',
                        label: newLabel, help: newLabel, onPress: bind(() => menu.newChat(group)) }),
                ]));
            }
            const contents = [destination(id, null, [ui.frame(props, controls)])];
            if (closed) {
                for (const item of visible) contents.push(chatLine(item, group));
            } else {
                if (!rows.length) {
                    contents.push(ui.text(text('empty'), { key: 'empty/' + groupKey(group), pl: 32, size: 12,
                        color: 'text-muted', h: rowHeight, py: 4 }));
                }
                const shown = shownCount(group);
                for (let i = 0; i < shown; i++) contents.push(chatLine(rows[i], group));
                if (shown < rows.length) {
                    const label = text('loadMore');
                    contents.push(ui.frame(Object.assign({}, button, {
                        key: 'more/' + groupKey(group), role: 'button', label, px: 0, pl: 32, pr: 8, gap: 6,
                        onPress: bind(() => {
                            loaded[group.scope] = Math.min(rows.length, (loaded[group.scope] || pageSize) + pageSize);
                            redraw();
                        }),
                    }), [
                        ui.text(label, { key: 'more-label/' + groupKey(group), size: 12, weight: 440, lineHeight: 16, color: 'text-muted' }),
                    ]));
                }
            }
            return ui.col({ key: 'group/' + groupKey(group), w: 'full', offset: { x: 0, y: offsets[id] || 0 } }, contents);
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
        if (!servers.length) {
            children.push(ui.col({ key: 'tree', scrollY: true, gap: serverGap, maxH: maxHeight - rowHeight, minH: 0, w: 'full',
                onScroll: bind(event => { scroll.tree = event.y; }) }, [
                ui.text(text('empty'), { key: 'empty-projects', pl: 8, size: 12, color: 'text-muted', h: rowHeight }),
            ]));
        } else {
            const serverNodes = servers.map(node => {
                const serverChildren = [
                    serverHeader(node),
                    node.closed ? ui.frame({ key: 'server-closed/' + node.key, w: 'full', h: 0 }) :
                        ui.col({ key: 'server-projects/' + node.key, w: 'full', pl: 0, gap }, node.projects.map(section)),
                ];
                return ui.frame({
                    key: 'server/' + node.key, direction: 'col', w: 'full',
                    offset: { x: 0, y: offsets['server:' + node.key] || 0 },
                    opacity: dragging && dragging.server && dragging.id === node.key ? 0.18 : 1,
                }, serverChildren);
            });
            children.push(ui.col({ key: 'tree', scrollY: true, gap: serverGap, maxH: maxHeight - rowHeight, minH: 0, w: 'full',
                onScroll: bind(event => { scroll.tree = event.y; }) }, serverNodes));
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
                pin: { top: rowHeight + dragging.top, left: 0, right: 0 }, offset: dragging.preview,
                h: rowHeight, px: 8, gap: 8, cursor: 'grabbing',
            }, preview));
        }
        if (dragging && dragging.server && dragging.preview) {
            children.push(ui.frame({ key: 'moving-server', direction: 'row', align: 'center',
                pin: { top: rowHeight + dragging.top, left: 0, right: 0 }, offset: dragging.preview,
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
                pin: { top: rowHeight + dragging.top, left: 0, right: 0 }, offset: dragging.preview,
                h: rowHeight, pl: 32, pr: 8, gap: 6, cursor: 'grabbing',
            }, ghost));
        }
        return ui.col({ key: 'navigator', maxH: maxHeight, mb: sectionSpacing, w: 'full' }, children);
    }

    const popoverSurface = Object.freeze({ radius: 6, fill: 'surface-1', shadow: 'floating' });
    let sortingMenuOpen = false;
    let projectSortMenuOpen = false;

    async function openSortingMenu() {
        if (sortingMenuOpen) return;
        sortingMenuOpen = true;
        try {
            const order = data.settings();
            const items = ['servers', 'projects', 'chats'].map(kind => ({
                id: kind,
                title: text('sort.' + kind),
                detail: text('sort.' + order[kind]),
                children: ['manual', 'updated'].map(mode => ({
                    id: kind + '/' + mode,
                    title: text('sort.' + mode),
                    checked: order[kind] === mode,
                })),
            }));
            const picked = await ctx.GetService('Menu').OpenAsync({
                anchorKey: 'settings-sorting-row', label: text('sort'), items,
            });
            if (!picked) return;
            const [kind, mode] = picked.split('/');
            data.sort(kind, mode, snapshot ? snapshot.servers : []);
            if (typeof popovers.Close === 'function') popovers.Close();
        } finally {
            sortingMenuOpen = false;
        }
    }

    async function openProjectSortMenu(info) {
        if (projectSortMenuOpen) return;
        projectSortMenuOpen = true;
        try {
            const order = data.settings();
            const mode = modeFor(order, info.scope);
            const picked = await ctx.GetService('Menu').OpenAsync({
                anchorKey: 'project-sorting-row',
                label: text('sortChats') + ' · ' + info.name,
                items: [{
                    id: 'chats',
                    title: text('sort.chats'),
                    detail: text('sort.' + mode),
                    children: ['manual', 'updated'].map(choice => ({
                        id: 'chats/' + choice,
                        title: text('sort.' + choice),
                        checked: mode === choice,
                    })),
                }],
            });
            if (picked && picked.startsWith('chats/')) {
                data.sort('chats', picked.slice(6), snapshot ? snapshot.servers : [], info.scope);
                if (typeof popovers.Close === 'function') popovers.Close();
            }
        } finally {
            projectSortMenuOpen = false;
        }
    }

    function settingsLinkRow(key, label, bind, activate) {
        return ui.row({
            key, w: 'full', h: 28, pl: 12, pr: 6, gap: 8,
            align: 'center', radius: 4, hover: 'surface-hover', role: 'button',
            label, help: label,
            onHover: bind(event => event && event.entered ? activate() : undefined),
            onPress: bind(() => activate()),
        }, [
            ui.text(label, { key: key + '-label', size: 13, weight: 440, lineHeight: 16,
                color: 'text-base', grow: 1, minW: 0, noWrap: true, truncate: true }),
            ui.icon('chevron-right', { key: key + '-chevron', size: 16, color: 'icon-muted' }),
        ]);
    }

    function renderSettings(view) {
        const bind = fn => view.Handler(fn);
        signal.Version();
        const order = data.settings();
        const rows = [
            settingsLinkRow('settings-sorting-row', text('sort'), bind, openSortingMenu),
            ui.divider({ key: 'settings-divider' }),
            ui.row({
                key: 'smart-collapse-row', w: 'full', h: 32, px: 8, gap: 8, align: 'center',
                role: 'group', label: text('smartCollapse'), help: text('smartCollapseHelp'),
            }, [
                ui.frame({
                    key: 'smart-collapse-label-button', grow: 1, minW: 0, h: 32, justify: 'center',
                    role: 'button', label: text('smartCollapse'), help: text('smartCollapseHelp'),
                    onPress: bind(() => data.setSmartCollapse(!data.settings().smartCollapse)),
                }, [
                    ui.text(text('smartCollapse'), { key: 'smart-collapse-label', size: 13, color: 'text-base',
                        minW: 0, noWrap: true, truncate: true }),
                ]),
                ui.switch({
                    key: 'smart-collapse-switch', checked: !!order.smartCollapse,
                    label: text('smartCollapse'), help: text('smartCollapseHelp'),
                    onChange: bind(event => data.setSmartCollapse(!!event.checked)),
                }),
            ]),
        ];
        if (order.smartCollapse) {
            rows.push(ui.flyoutRow({
                key: 'active-chats-row', text: text('activeChats'),
                detail: text('hours' + order.smartRecentHours),
                help: text('activeChatsHelp'), popover: 'settings-hours', side: 'right',
            }));
        }
        return ui.col(Object.assign({ key: 'settings-panel', w: 248, pad: 4, gap: 2 }, popoverSurface), rows);
    }

    function renderActiveHours(view) {
        const bind = fn => view.Handler(fn);
        signal.Version();
        const order = data.settings();
        return ui.col(Object.assign({ key: 'settings-hours-panel', w: 150, pad: 4, gap: 2 }, popoverSurface),
            [6, 12, 24, 48, 72].map(hours => ui.radio({
                key: 'hours-' + hours,
                text: text('hours' + hours),
                checked: order.smartRecentHours === hours,
                onChange: bind(() => {
                    data.setRecentHours(hours);
                    if (typeof popovers.Close === 'function') popovers.Close();
                }),
            })));
    }

    function renderProjectSettings(view, props) {
        const bind = fn => view.Handler(fn);
        signal.Version();
        const info = props && props.data || {};
        return ui.col(Object.assign({ key: 'project-settings-panel', w: 200, pad: 4, gap: 2 }, popoverSurface), [
            settingsLinkRow('project-sorting-row', text('sort'), bind, () => openProjectSortMenu(info)),
        ]);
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

    ctx.AddPopover({ id: 'settings', title: text('settings'), render: renderSettings });
    ctx.AddPopover({ id: 'settings-hours', title: text('activeChats'), render: renderActiveHours });
    ctx.AddPopover({ id: 'project-settings', title: text('sortChats'), render: renderProjectSettings });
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
