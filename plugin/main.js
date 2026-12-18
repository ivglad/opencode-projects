const desktop = require('@opencode/plugin');
const ui = require('@opencode/ui');
const { catalog, inbox, modeFor, address, host } = require('./catalog');
const { shortAge } = require('./format');
const radar = require('./radar');
const actions = require('./actions');

const rowHeight = 28;
const chatHeight = 47;
const limit = 10;
// Two-line native rows need room for five visible Recent chats.
const maxHeight = 520;
const gap = 1;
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
    const redraw = () => signal.Fire();
    const data = catalog(ctx.GetService('Store'), () => ctx.GetService('System').RandomId());
    const menu = actions(ctx, data, text);
    let minimized = false;
    const scroll = Object.create(null);
    let dragging = null;
    let target = null;
    let offsets = Object.create(null);
    let timer = null;
    let snapshot = null;
    let marks = Object.create(null);
    let marksTimer = null;
    let marksGeneration = 0;
    const lastBusy = new Map();
    const spinStart = clock.Now();
    let spinTimer = null;
    let spinActive = false;
    let timeTimer = null;
    let paintPhase = 0;

    function indicator(state, hint) {
        if (state === 'busy') {
            const rows = [];
            for (let row = 0; row < 5; row++) {
                const dots = [];
                for (let col = 0; col < 5; col++) {
                    const index = row * 5 + col;
                    dots.push(ui.box({ key: 'dot' + index, w: 2, h: 2, radius: 1, shrink: false,
                        fill: 'icon-weak', opacity: radar.opacity(index, paintPhase) }));
                }
                rows.push(ui.row({ key: 'scan' + row, w: 14, h: 2, gap: 1, align: 'center' }, dots));
            }
            return ui.frame({ key: 'radar', w: 16, h: 16, center: true, shrink: false,
                role: 'status', label: hint, help: hint }, [
                ui.col({ key: 'radar-grid', w: 14, h: 14, gap: 1 }, rows),
            ]);
        }
        const color = state === 'error' ? 'status-danger' : state === 'unread' ? 'accent' : 'status-warning';
        return ui.box({ w: 7, h: 7, radius: 3.5, fill: color, help: hint, label: hint, shrink: false });
    }

    function spinTick() {
        spinTimer = null;
        if (!spinActive) return;
        spinSignal.Fire();
        if (spinActive && spinTimer === null) spinTimer = setTimeout(spinTick, 125);
    }

    function ensureSpinner(active) {
        spinActive = active && !app.ReducedMotion();
        if (spinActive && spinTimer === null) spinTimer = setTimeout(spinTick, 125);
        else if (!spinActive && spinTimer !== null) {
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

    function serverKey(key) {
        return !key || key === 'sidecar' ? 'local' : key;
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
        const fetched = Object.create(null);
        for (const answer of answers) {
            if (answer.sessions) fetched[serverKey(answer.key)] = true;
        }
        for (const key of Object.keys(marks)) {
            const hostPart = key.slice(0, key.indexOf('\0'));
            if (!fetched[hostPart]) next[key] = marks[key];
        }
        for (const answer of answers) {
            if (!answer.sessions) continue;
            const hostPart = serverKey(answer.key);
            for (const session of answer.sessions) {
                const time = session && session.time;
                if (!session || !session.id || !time || time.idle == null) continue;
                const unread = time.viewed == null || time.idle > time.viewed;
                const failed = session.outcome === 'failed';
                next[hostPart + '\0' + session.id] = failed
                    ? unread ? 'error' : 'read'
                    : unread ? 'unread' : 'read';
            }
        }
        const signature = map => Object.keys(map).sort().map(key => key + '=' + map[key]).join('\n');
        const before = signature(marks);
        const after = signature(next);
        marks = next;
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
    function animateGap(groups, hit) {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        const from = offsets;
        const to = Object.create(null);
        const seam = hit ? groups.findIndex(g => g.project.id === hit.id) : -1;
        if (seam >= 0) {
            for (let i = 0; i < groups.length; i++) {
                const id = groups[i].project.id;
                if (dragging.source === 'folder:' + id) continue;
                const above = i < seam;
                const distance = above ? seam - i - 1 : i - seam;
                if (distance > 1 || (above && i === 0) || (!above && id === inbox)) continue;
                to[id] = (above ? -1 : 1) * separation * (distance ? 0.4 : 1);
            }
        }
        const start = clock.Now();
        const reduced = app.ReducedMotion();
        function tick() {
            const t = reduced ? 1 : Math.min(1, Math.max(0, clock.Now() - start) / duration);
            const ease = 1 - (1 - t) ** 3;
            offsets = Object.create(null);
            for (const { project } of groups) {
                const id = project.id;
                const a = from[id] || 0;
                const b = to[id] || 0;
                if (a || b) offsets[id] = a + (b - a) * ease;
            }
            timer = t < 1 ? setTimeout(tick, 16) : null;
            motion.Fire();
        }
        tick();
    }
    let seed;
    try { seed = require('./local'); } catch (_) { /* Optional, machine-local project binding. */ }
    data.initialize(seed);
    data.watch(redraw);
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
            const servers = sessions.List({ server: '*' }) || [];
            const chats = servers.length ? servers : sessions.List() || [];
            const serverNames = Object.create(null);
            const listed = serversService && typeof serversService.List === 'function'
                ? serversService.List() || [] : [];
            for (const server of listed) {
                if (!server || !server.key) continue;
                serverNames[serverKey(server.key)] = server.name || server.label || server.key;
            }
            snapshot = {
                version,
                groups: data.read(chats, sessions.Routed(), text('inbox'), marks),
                order: data.settings(),
                servers: serverNames,
            };
        }
        const { groups, order, servers: serverNames } = snapshot;
        let busyVisible = false;
        for (const group of groups) {
            if (group.closed) {
                if (group.signal === 'busy') busyVisible = true;
            } else if (group.rows.some(row => row.signal === 'busy')) {
                busyVisible = true;
            }
        }
        ensureSpinner(busyVisible && !minimized);
        async function sorting(event) {
            const choices = kind => ['manual', 'updated'].map(mode => ({
                id: kind + '/' + mode, title: text(kind + '.' + mode), checked: order[kind] === mode,
            }));
            const position = event && event.x != null ? { x: event.x, y: event.y } : { anchorKey: 'sorting' };
            const picked = await ctx.GetService('Menu').OpenAsync(Object.assign(position, {
                label: text('sort'), items: choices('projects').concat([{ kind: 'separator' }], choices('chats')),
            }));
            if (picked) {
                const parts = picked.split('/');
                data.sort(parts[0], parts[1], groups);
            }
        }
        const heading = ui.row({ h: rowHeight, w: 'full', align: 'center', pr: 4 }, [
            ui.frame({ grow: 1, h: rowHeight, pl: 8, justify: 'center', role: 'button', label: title,
                onContextMenu: bind(sorting), onPress: bind(() => { minimized = !minimized; redraw(); }) }, [
                ui.text(title, { size: 13, weight: 530, lineHeight: 16, color: 'text-muted' }),
            ]),
            ui.iconButton({ key: 'sorting', icon: 'select-chevron', variant: 'ghost', size: 'small',
                label: text('sort'), help: text('sort'), onPress: bind(() => sorting()) }),
            ui.iconButton({ icon: 'plus', variant: 'ghost', size: 'small', label: text('create'),
                onPress: bind(() => { minimized = false; redraw(); menu.create(); }) }),
        ]);
        if (minimized) return ui.col({ w: 'full', mb: sectionSpacing }, [heading]);

        // A captured pointer keeps reporting coordinates relative to the handle,
        // even after it leaves the source row. Hover events are not needed.
        const layout = [];
        let height = 0;
        for (const group of groups) {
            const count = group.closed ? 0 : Math.min(limit, group.rows.length);
            const body = group.closed ? 0 : group.rows.length ? count * chatHeight : rowHeight;
            const size = rowHeight + body;
            layout.push({ group, top: height, size });
            height += size + gap;
        }
        function offset(group) {
            if (group.rows.length <= limit) return 0;
            return Math.min(scroll[group.project.id] || 0, (group.rows.length - limit) * chatHeight);
        }
        // A seam belongs to the folder below it. Both halves adjoining the
        // seam resolve to the same key, independent of visual offsets.
        function folderGap(y) {
            const origin = layout.findIndex(a => 'folder:' + a.group.project.id === dragging.source);
            if (origin < 0) return null;
            if (y < 0 || y >= height) return null;
            const at = layout.findIndex(a => a.group.project.id === inbox || y < a.top + rowHeight / 2);
            if (at < 0) {
                const last = layout.length - 1;
                if (last < 0 || last === origin) return null;
                return { id: layout[last].group.project.id, folder: true, placement: 'after' };
            }
            if (at === origin || at === origin + 1) return null;
            return { id: layout[at].group.project.id, folder: true, placement: 'before' };
        }
        function locate(event) {
            const y = dragging.top + event.y + (scroll.tree || 0);
            if (event.x < -8) return null;
            if (dragging.folder) return folderGap(y);
            if (y < (scroll.tree || 0) || y >= (scroll.tree || 0) + maxHeight - rowHeight) return null;
            const area = layout.find(a => y >= a.top && y < a.top + a.size + gap);
            if (!area) return null;
            const { group, top } = area;
            const id = group.project.id;
            const local = y - top;
            if (local < rowHeight || !group.rows.length || group.closed) {
                if (group.mode === 'manual' && !group.closed && group.rows.length) {
                    return { id, anchor: group.rows[0].key, placement: 'before' };
                }
                return { id, placement: 'inside' };
            }
            if (group.mode !== 'manual') return { id, placement: 'inside' };
            const pos = (local - rowHeight + offset(group)) / chatHeight;
            const index = Math.min(Math.floor(pos), group.rows.length - 1);
            const anchor = group.rows[index].key;
            if (dragging.source === 'chat:' + anchor) return null;
            return { id, anchor, placement: pos - index < 0.5 ? 'before' : 'after' };
        }
        function handle(id, entry, name, content) {
            const folder = !entry;
            const height = folder ? rowHeight : chatHeight;
            const source = folder ? 'folder:' + id : 'chat:' + entry.key;
            const key = JSON.stringify(source);
            const manual = folder ? order.projects === 'manual' && id !== inbox : modeFor(order, id) === 'manual';
            if (!manual) {
                return ui.frame({ w: 24, h: height, center: true }, folder ? [content] : []);
            }
            function move(event) {
                if (!dragging || dragging.source !== source) return;
                if (folder) {
                    const x = event.x - dragging.startX;
                    const y = event.y - dragging.start;
                    if (!dragging.preview && x * x + y * y < 16) return;
                    dragging.preview = { x, y };
                }
                const next = locate(event);
                if (next === target || (next && target && next.id === target.id && next.anchor === target.anchor && next.placement === target.placement)) {
                    if (folder) motion.Fire();
                    return;
                }
                target = next;
                if (folder) animateGap(groups, next);
                else redraw();
            }
            const pointer = ui.surface({ key: 'pointer/' + key, label: name, w: 24, h: height, pin: { left: 0, top: 0 },
                onPointerDown: bind(event => {
                    if (event.button !== 'left') return;
                    const area = layout.find(a => a.group.project.id === id);
                    const rowIndex = folder ? 0 : area.group.rows.indexOf(entry);
                    const relative = folder ? 0 : rowHeight + rowIndex * chatHeight - offset(area.group);
                    dragging = { source, folder, id, top: area.top + relative - (scroll.tree || 0), start: event.y, startX: event.x };
                    target = null;
                }),
                onPointerMove: bind(move),
                onPointerUp: bind(event => {
                    if (!dragging || dragging.source !== source) return;
                    // Commit the visible seam, not a second hit test mid-animation.
                    const hit = folder ? (event.cancelled ? null : target)
                        : event.cancelled || Math.abs(event.y - dragging.start) < 4 ? null : locate(event);
                    dragging = null;
                    target = null;
                    if (folder) animateGap(groups, null);
                    redraw();
                    if (hit) data.drop(groups, source, hit.id, hit.anchor, hit.placement);
                }),
            });
            return ui.frame({ key, w: 24, h: height, center: true, cursor: 'grab', help: text('drag') }, [content, pointer]);
        }

        function marker(children) {
            const pin = { left: 30, right: 6 };
            if (target.placement === 'before') pin.top = 0;
            else pin.bottom = 0;
            children.push(ui.box({ key: 'insert', pin, h: 2, radius: 1, fill: 'text-base' }));
        }
        function destination(id, entry, children) {
            const key = entry ? 'row/' + JSON.stringify(entry.key) : 'header/' + id;
            if (target && !target.folder && target.placement !== 'inside' && target.anchor != null &&
                target.id === id && target.anchor === (entry && entry.key)) {
                marker(children);
            }
            return ui.frame({ key, w: 'full', h: entry ? chatHeight : rowHeight }, children);
        }

        function chatLine(entry, parent) {
            const { chat, signal: state, active } = entry;
            const name = chat.title || text('untitled');
            const id = JSON.stringify(entry.key);
            const label = state === 'idle' ? name : name + ' · ' + text(state);
            const when = chat.updated || chat.created || 0;
            const age = shortAge(now, when);
            const hostKey = host(chat);
            const serverText = serverNames[hostKey] || hostKey;
            const metaColor = active ? 'text-muted' : 'text-faint';
            const titleColor = active ? 'text-strong' : state === 'unread' ? 'text-muted' : 'text-faint';
            const line1Parts = [ui.text(name, Object.assign({}, type, {
                help: label, color: titleColor,
            }))];
            if (state !== 'idle') {
                line1Parts.push(ui.frame({ key: 'status/' + id, w: 16, h: 16, center: true, shrink: false }, [
                    indicator(state, text(state)),
                ]));
            }
            const line2Parts = [];
            if (serverText) {
                line2Parts.push(ui.text(serverText, Object.assign({}, meta, {
                    key: 'server', color: metaColor, grow: 1, shrink: true, minW: 0, fadeOut: true, help: serverText,
                })));
            }
            if (age) {
                line2Parts.push(ui.text(age, Object.assign({}, meta, {
                    key: 'time', color: metaColor, tabular: true, shrink: false,
                })));
            }
            const lines = ui.frame({
                key: 'chat-main/' + id, direction: 'col', grow: 1, shrink: true, minW: 0, h: chatHeight,
                pt: 6, pb: 6, gap: 3, pr: 8, role: 'button', label,
                onPress: bind(() => menu.visit(chat)),
            }, [
                ui.row({ key: 'line1', w: 'full', h: 16, gap: 6, align: 'center' }, line1Parts),
                ui.row({ key: 'line2', w: 'full', h: 16, gap: 8, align: 'center' }, line2Parts),
            ]);
            return destination(parent, entry, [ui.frame(Object.assign({}, button, {
                key: 'chat/' + id, role: 'group', label, px: 0, pl: 8, gap: 0, h: chatHeight, selected: active,
                onContextMenu: bind(event => menu.chatMenu(event, entry, parent)),
            }), [handle(parent, entry, name, grip()), lines])]);
        }

        const lifted = dragging && dragging.preview && groups.find(g => g.project.id === dragging.id);
        function section(group) {
            const { project, rows, closed } = group;
            const id = project.id;
            const folder = ui.icon('folder', { size: 16, color: 'icon-weak' });
            const header = [ui.text(project.name, Object.assign({}, type, { color: 'text-muted', help: project.name }))];
            if (closed && group.signal !== 'idle') header.push(indicator(group.signal, text(group.signal)));
            const props = Object.assign({}, button, {
                key: 'project/' + id, role: 'group', px: 0, pl: 4, gap: 4,
                opacity: lifted === group ? 0.18 : 1,
            });
            if (lifted) delete props.hover;
            if (target && !target.folder && target.id === id && target.placement === 'inside') {
                props.fill = 'surface-hover';
            }
            props.onContextMenu = bind(event => menu.projectMenu(event, group, groups));
            const toggle = ui.frame({ direction: 'row', align: 'center', grow: 1, minW: 0, h: rowHeight, pr: 8,
                role: 'button', label: project.name + ' · ' + text(closed ? 'expand' : 'collapse'),
                onPress: bind(() => data.toggle(group)),
            }, header);
            const icon = handle(id, null, project.name, folder);
            const controls = [icon, toggle];
            if (id !== inbox && !lifted) {
                const label = text('newChat') + ' · ' + project.name;
                controls.push(ui.frame({ revealOnHover: true, pr: 4, shrink: false }, [
                    ui.iconButton({ key: 'new-chat/' + id, icon: 'plus', variant: 'ghost', size: 'small',
                        label, help: label, onPress: bind(() => menu.newChat(group)) }),
                ]));
            }
            const contents = [destination(id, null, [ui.frame(props, controls)])];
            if (!closed) {
                if (!rows.length) {
                    contents.push(ui.text(text('empty'), { key: 'empty/' + id, pl: 32, size: 12, color: 'text-muted', h: rowHeight, py: 4 }));
                }
                if (rows.length <= limit) {
                    for (const item of rows) contents.push(chatLine(item, id));
                } else {
                    const selected = rows.findIndex(item => item.active);
                    contents.push(ui.virtualList({
                        key: 'stream/' + id, w: 'full', h: limit * chatHeight, shrink: false,
                        estimatedRowHeight: chatHeight, count: rows.length, version,
                        onScroll: bind(event => { scroll[id] = event.y; }),
                        rowKey: i => JSON.stringify(rows[i].key), renderRow: i => chatLine(rows[i], id),
                        scrollToIndex: selected < 0 ? undefined : selected,
                    }));
                }
            }
            return ui.col({ key: 'group/' + id, w: 'full', offset: { x: 0, y: offsets[id] || 0 } }, contents);
        }
        const treeItems = groups.length ? groups.map(section) : [
            ui.text(text('empty'), { key: 'empty-projects', pl: 8, size: 12, color: 'text-muted', h: rowHeight }),
        ];
        const children = [heading,
            ui.col({ key: 'tree', scrollY: true, gap, maxH: maxHeight - rowHeight, minH: 0, w: 'full',
                onScroll: bind(event => { scroll.tree = event.y; }) }, treeItems),
        ];
        // Keep the captured surface stationary. Only the floating heading follows the pointer.
        if (lifted) {
            const preview = [ui.icon('folder', { size: 16, color: 'icon-weak' }),
                ui.text(lifted.project.name, Object.assign({}, type, { color: 'text-muted' }))];
            if (lifted.signal !== 'idle') preview.push(indicator(lifted.signal, text(lifted.signal)));
            children.push(ui.frame({ key: 'moving-project', direction: 'row', align: 'center',
                pin: { top: rowHeight + dragging.top, left: 0, right: 0 }, offset: dragging.preview,
                h: rowHeight, px: 8, gap: 8, cursor: 'grabbing',
            }, preview));
        }
        return ui.col({ key: 'navigator', maxH: maxHeight, mb: sectionSpacing, w: 'full' }, children);
    }

    ctx.AddSlot({ id: 'navigator', at: 'sidebar.section', order: 20, render });
    ctx.AddCommand({ id: 'create', title: text('create'), group: text('projects'), run: menu.create });
});
