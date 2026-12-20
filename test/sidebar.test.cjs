const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { catalog, address, inbox, modeFor, normalize } = require('../plugin/catalog');
const { shortAge } = require('../plugin/format');
const radar = require('../plugin/radar');
const strings = require('../plugin/locales/en.json');

test('English is primary and Russian covers the same keys', () => {
    const en = require('../plugin/locales/en.json');
    const ru = require('../plugin/locales/ru.json');
    assert.deepEqual(Object.keys(ru), Object.keys(en));
    for (const value of [...Object.values(en), ...Object.values(ru)])
        assert.ok(typeof value === 'string' && value.length > 0);
});

test('short ages match native compact labels', () => {
    const now = 1_000_000_000_000;
    assert.equal(shortAge(now, now - 10_000), 'now');
    assert.equal(shortAge(now, now - 3 * 60_000), '3m');
    assert.equal(shortAge(now, now - 2 * 3600_000), '2h');
    assert.equal(shortAge(now, now - 3 * 86400_000), '3d');
    assert.equal(shortAge(now, now - 14 * 86400_000), '2w');
    assert.equal(shortAge(now, now - 120 * 86400_000), '4mo');
    assert.equal(shortAge(now, now - 800 * 86400_000), '2y');
    assert.equal(shortAge(now, 0), '');
});

test('Soft Radar exposes 25 animated dots inside the valid opacity range', () => {
    assert.equal(radar.dots.length, 25);
    assert.ok(radar.loopSeconds > 0);
    const first = radar.dots.map((_, index) => radar.opacity(index, 0));
    const second = radar.dots.map((_, index) => radar.opacity(index, 0.2));
    assert.ok(first.every(value => value >= 0.2 && value <= 1));
    assert.ok(second.every(value => value >= 0.2 && value <= 1));
    assert.ok(first.some((value, index) => value !== second[index]));
});

function signal() {
    let version = 0;
    const listeners = [];
    return {
        Connect: fn => listeners.push(fn),
        Version: () => version,
        Fire: (...args) => { version++; listeners.forEach(fn => fn(...args)); },
    };
}

function memory(values) {
    return {
        Value(key, fallback) {
            const Changed = signal();
            return { Changed, Get: () => values[key] ?? fallback, Set(v) { values[key] = v; Changed.Fire(); } };
        },
    };
}

function createUi(opts = {}) {
    const values = opts.values || {};
    const chats = opts.chats || [];
    const requests = [];
    const errors = [];
    const opened = [];
    const menus = [];
    const owners = [];
    const selects = [];
    const menuItems = [];
    const popovers = {};
    const popoverCalls = [];
    const slots = {};
    let now = opts.now || 0;
    let routed = opts.routed ?? null;
    let promptAnswer = opts.promptAnswer ?? '';
    let confirmAnswer = opts.confirmAnswer ?? false;
    let menuAnswer = opts.menuAnswer ?? null;
    let selectAnswer = opts.selectAnswer ?? null;
    const timers = new Map();
    let nextTimer = 1;
    function setTimeoutStub(fn, ms = 0) {
        const id = nextTimer++;
        timers.set(id, { at: now + ms, fn });
        return id;
    }
    function clearTimeoutStub(id) { timers.delete(id); }
    function advance(ms) {
        now += ms;
        let guard = 0;
        for (;;) {
            let next = null;
            for (const [id, entry] of timers) {
                if (entry.at <= now && (!next || entry.at < next.at)) next = { id, ...entry };
            }
            if (!next || guard++ > 5000) break;
            timers.delete(next.id);
            next.fn();
        }
    }
    async function settle() {
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
    }
    const sessionsChanged = signal();
    const routedChanged = signal();
    const serversChanged = signal();
    const localeChanged = signal();
    const services = {
        Store: memory(values),
        I18n: {
            T: key => { assert.ok(Object.prototype.hasOwnProperty.call(strings, key), key); return strings[key]; },
            Changed: localeChanged,
        },
        System: { Now: () => now, RandomId: () => 'test-id' },
        App: { ReducedMotion: () => !!opts.reduced },
        Sessions: {
            List: () => chats, Routed: () => routed, Changed: sessionsChanged, RoutedChanged: routedChanged,
            SetOwner: (id, spec) => owners.push([id, spec]),
        },
        Tabs: { List: () => opts.tabs || [], Open: spec => opened.push(spec) },
        Dialog: {
            PromptAsync: async spec => typeof promptAnswer === 'function' ? promptAnswer(spec) : promptAnswer,
            ConfirmAsync: async () => confirmAnswer,
            SelectAsync: async spec => {
                selects.push(spec);
                return typeof selectAnswer === 'function' ? selectAnswer(spec) : selectAnswer;
            },
        },
        Menu: {
            OpenAsync: async spec => {
                menus.push(spec);
                return typeof menuAnswer === 'function' ? menuAnswer(spec) : menuAnswer;
            },
        },
        Popover: {
            Open: spec => popoverCalls.push({ kind: 'open', spec }),
            Toggle: spec => popoverCalls.push({ kind: 'toggle', spec }),
            Close: () => popoverCalls.push({ kind: 'close' }),
            IsOpen: () => false,
        },
        Toast: { Error: (...args) => errors.push(args) },
        Server: {
            EncodeUri: encodeURIComponent,
            RequestAsync: async (...args) => {
                requests.push(args);
                return opts.serverRequest ? opts.serverRequest(...args) : { ok: true };
            },
        },
        Workspace: { SaveFileAsAsync: async () => true },
    };
    if (opts.servers) {
        services.Servers = {
            List: () => opts.servers,
            Current: () => opts.currentServer || (opts.servers[0] && opts.servers[0].key) || 'local',
            Changed: serversChanged,
        };
    }
    Object.assign(services, opts.services || {});
    const ctx = {
        GetService: name => services[name],
        CreateSignal: signal,
        AddSlot: value => { slots[value.id] = value; },
        AddCommand() {},
        AddMenuItem: value => { menuItems.push(value); },
        AddPopover: value => { popovers[value.id] = value; },
    };
    const ui = new Proxy({}, {
        get: (_, kind) => (a, b) => ['text', 'icon'].includes(kind)
            ? { kind, value: a, ...b }
            : { kind, ...a, nodes: Array.isArray(b) ? b : b ? [b] : [] },
    });
    const load = new Function('module', 'require', 'setTimeout', 'clearTimeout',
        fs.readFileSync(__dirname + '/../plugin/main.js', 'utf8'));
    load({}, k => k === '@opencode/plugin' ? { defineWindow: fn => fn(ctx) }
        : k === '@opencode/ui' ? ui : k === './local' ? null : require('../plugin/' + k),
        setTimeoutStub, clearTimeoutStub);
    return {
        values, chats, services, requests, errors, opened, menus, timers, owners, selects, menuItems, slots,
        popovers, popoverCalls,
        render: () => slots.navigator.render({ Handler: fn => fn }),
        renderHeader: props => slots['project-picker'].render({ Handler: fn => fn }, props),
        advance, settle,
        setPrompt: value => { promptAnswer = value; },
        setConfirm: value => { confirmAnswer = value; },
        setMenu: value => { menuAnswer = value; },
        setSelect: value => { selectAnswer = value; },
        setRouted: value => { routed = value; },
        get now() { return now; },
        set now(value) { now = value; },
        fireSessions: session => sessionsChanged.Fire(session),
        fireRouted: session => routedChanged.Fire(session),
        fireServers: () => serversChanged.Fire(),
    };
}

function boxes(node, fill) {
    const found = [];
    (function walk(current) {
        if (!current) return;
        if (current.kind === 'box' && (!fill || current.fill === fill)) found.push(current);
        for (const child of current.nodes || []) walk(child);
    })(node);
    return found;
}

function popoverView(ui, id, props = {}) {
    const spec = ui.popovers[id];
    assert.ok(spec, 'missing popover ' + id);
    return spec.render({ Handler: fn => fn }, props);
}

function findUi(node, predicate) {
    if (!node) return null;
    if (predicate(node)) return node;
    for (const child of node.nodes || []) {
        const found = findUi(child, predicate);
        if (found) return found;
    }
    return null;
}

function projectsOf(ui, serverKey) {
    const tree = ui.render().nodes[1];
    const server = tree.nodes.find(node => node.key === 'server/' + serverKey);
    return server.nodes[1].nodes;
}

function serverNode(ui, serverKey) {
    return ui.render().nodes[1].nodes.find(node => node.key === 'server/' + serverKey);
}

test('one-time binding preserves other servers and their server ownership', () => {
    const values = {
        folders: [{ id: 'one', name: 'One', serverId: 'local' }],
        assignments: { 'local\0xyz': 'one', 'wsl\0xyz': 'one' },
    };
    const db = catalog(memory(values), () => 'two');
    const seed = { id: 'xyz', serverId: 'wsl', name: 'Two' };
    db.initialize(seed);
    assert.equal(values.assignments['local\0xyz'], 'one');
    assert.equal(values.folders.find(folder => folder.name === 'Two').serverId, 'wsl');
    const two = values.folders.find(folder => folder.name === 'Two').id;
    assert.equal(values.assignments['wsl\0xyz'], two);
    db.place(address(seed), inbox);
    db.initialize(seed);
    assert.equal(values.assignments['local\0xyz'], 'one');
    assert.equal(values.assignments['wsl\0xyz'], undefined);
    assert.equal(values.folders.length, 2);
});

test('legacy mixed folders migrate into per-server projects without losing chats', () => {
    const values = {
        folders: [{ id: 'old', name: 'Mixed' }],
        assignments: { 'local\0l': 'old', 'wsl\0w': 'old' },
    };
    const db = catalog(memory(values), () => 'copy');
    db.migrate('local');
    const local = values.folders.find(folder => folder.id === 'old');
    const wsl = values.folders.find(folder => folder.serverId === 'wsl');
    assert.equal(local.serverId, 'local');
    assert.equal(wsl.id, 'copy');
    assert.equal(values.assignments['local\0l'], 'old');
    assert.equal(values.assignments['wsl\0w'], 'copy');
});

test('folders bind to real directories when chats agree or via explicit setting', () => {
    const chats = [
        { id: '1', serverId: 'wsl', directory: '/work/a' },
        { id: '2', serverId: 'wsl', directory: '/work/a' },
        { id: '3', serverId: 'wsl', directory: '/work/b1' },
        { id: '4', serverId: 'wsl', directory: '/work/b2' },
        { id: '5', serverId: 'wsl', directory: '/work/project-v' },
        { id: '6', serverId: 'wsl', directory: '/work/project-v' },
        { id: '7', serverId: 'wsl', directory: '/work/project-v-route-main' },
        { id: '8', serverId: 'wsl', directory: '/work/vibe' },
        { id: '9', serverId: 'wsl', directory: '/work/legacy' },
    ];
    const values = {
        folders: [
            { id: 'a', name: 'A', serverId: 'wsl' },
            { id: 'b', name: 'B', serverId: 'wsl' },
            { id: 'c', name: 'C', serverId: 'local' },
            { id: 'd', name: 'project-v', serverId: 'wsl' },
            { id: 'e', name: 'vibe', serverId: 'wsl' },
        ],
        assignments: {
            [address(chats[0])]: 'a', [address(chats[1])]: 'a',
            [address(chats[2])]: 'b', [address(chats[3])]: 'b',
            [address(chats[4])]: 'd', [address(chats[5])]: 'd', [address(chats[6])]: 'd',
            [address(chats[7])]: 'e', [address(chats[8])]: 'e',
        },
    };
    const db = catalog(memory(values), () => 'new');
    db.learnDirectories(chats);
    assert.equal(values.folders.find(folder => folder.id === 'a').directory, '/work/a');
    assert.equal(values.folders.find(folder => folder.id === 'b').directory, undefined,
        'mixed directories need an explicit choice');
    assert.equal(values.folders.find(folder => folder.id === 'c').directory, undefined);
    assert.equal(values.folders.find(folder => folder.id === 'd').directory, '/work/project-v',
        'a clear majority binds the folder despite an outlier chat');
    assert.equal(values.folders.find(folder => folder.id === 'e').directory, '/work/vibe',
        'a tied folder picks its unique directory matching the project name');
    db.setDirectory('b', '/work/b');
    assert.equal(values.folders.find(folder => folder.id === 'b').directory, '/work/b');
    db.learnDirectories(chats);
    assert.equal(values.folders.find(folder => folder.id === 'b').directory, '/work/b',
        'explicit directories are never overwritten');
    db.setDirectory('b', '');
    assert.equal(values.folders.find(folder => folder.id === 'b').directory, undefined);
});

test('per-folder sorting, project drag rules, server scoping and hidden empty inbox', () => {
    const values = {
        folders: [
            { id: 'a', name: 'A', serverId: 'wsl' },
            { id: 'b', name: 'B', serverId: 'wsl' },
            { id: 'l', name: 'Local project', serverId: 'local' },
        ],
        ordering: { smartCollapse: false },
    };
    let id = 0;
    const db = catalog(memory(values), () => 'new' + (++id));
    const chats = [
        { id: 'x', serverId: 'wsl', updated: 1 },
        { id: 'y', serverId: 'wsl', updated: 2 },
        { id: 'z', serverId: 'wsl', updated: 3 },
        { id: 'w', serverId: 'wsl', updated: 4 },
    ];
    const [x, y, z, w] = chats.map(address);
    db.place(x, 'a'); db.place(y, 'a'); db.place(z, 'b'); db.place(w, 'b');
    const tree = () => db.read(chats, null, 'Other', {}, [
        { key: 'local', name: 'This PC' }, { key: 'wsl', name: 'Ubuntu-24.04' },
    ]);
    const groups = () => tree().flatMap(server => server.projects);
    const ids = () => groups().filter(group => !group.inbox).map(group => group.project.id);
    const rows = project => groups().find(group => group.project.id === project).rows.map(row => row.key);
    assert.deepEqual(tree().map(server => server.key), ['local', 'wsl']);
    assert.equal(tree().find(server => server.key === 'local').name, 'This PC');
    assert.deepEqual(ids(), ['l', 'a', 'b']);
    assert.deepEqual(rows('a'), [y, x]);
    assert.deepEqual(rows('b'), [w, z]);

    db.sort('projects', 'updated', tree());
    assert.deepEqual(rows('a'), [y, x]);
    // Projects sort independently inside each server; empty projects go last.
    assert.deepEqual(tree().find(server => server.key === 'local').projects.map(group => group.project.id), ['l']);
    assert.deepEqual(tree().find(server => server.key === 'wsl').projects.map(group => group.project.id), ['b', 'a']);
    db.sort('projects', 'manual', tree());

    db.drop(tree(), 'folder:b', 'a', null, 'before', 'wsl');
    assert.deepEqual(tree().find(server => server.key === 'wsl').projects.map(group => group.project.id), ['b', 'a']);
    db.drop(tree(), 'folder:a', 'b', null, 'before', 'wsl');
    assert.deepEqual(tree().find(server => server.key === 'wsl').projects.map(group => group.project.id), ['a', 'b']);

    assert.equal(modeFor(db.settings(), 'a'), 'updated');
    assert.equal(modeFor(db.settings(), 'b'), 'updated');
    db.sort('chats', 'manual', tree(), 'a');
    assert.equal(modeFor(db.settings(), 'a'), 'manual');
    assert.equal(modeFor(db.settings(), 'b'), 'updated');
    assert.deepEqual(rows('a'), [y, x]);
    chats.find(chat => chat.id === 'x').updated = 5;
    assert.deepEqual(rows('a'), [y, x]);
    chats.find(chat => chat.id === 'w').updated = 0;
    assert.deepEqual(rows('b'), [z, w]);
    db.drop(tree(), 'chat:' + x, 'a', y, 'before', 'wsl');
    assert.deepEqual(rows('a'), [x, y]);
    // Cross-server drops are rejected; chats only enter projects of their own server.
    db.place(y, 'l');
    assert.equal(values.assignments[y], 'a');
    db.drop(tree(), 'chat:' + y, 'b', null, 'after', 'wsl');
    assert.deepEqual(rows('a'), [x]);
    assert.deepEqual(rows('b'), [z, y, w]);

    db.sort('chats', 'manual', tree(), 'b');
    db.drop(tree(), 'chat:' + w, 'b', z, 'before', 'wsl');
    assert.deepEqual(rows('b'), [w, z, y]);

    // Unassigned is hidden while empty, appears per server, and disappears again.
    db.place(x, inbox);
    let wsl = tree().find(server => server.key === 'wsl');
    assert.deepEqual(wsl.projects.map(group => group.project.id), ['a', 'b', inbox]);
    assert.deepEqual(wsl.projects.at(-1).rows.map(row => row.key), [x]);
    db.place(x, 'a');
    wsl = tree().find(server => server.key === 'wsl');
    assert.equal(wsl.projects.some(group => group.project.id === inbox), false);

    // Server collapse is separate from project collapse.
    wsl.closed = false;
    db.toggleServer(wsl);
    assert.equal(values.collapsed['server:wsl'], true);

    const again = catalog(memory(values), () => 'unused');
    const reloaded = again.read(chats, null, 'Other', {}, []);
    const reloadedRows = id => reloaded
        .flatMap(server => server.projects)
        .find(group => group.project.id === id).rows.map(row => row.key);
    assert.deepEqual(reloadedRows('a'), [x]);
    assert.deepEqual(reloadedRows('b'), [w, z, y]);
    assert.equal(modeFor(again.settings(), 'a'), 'manual');
    assert.equal(modeFor(again.settings(), 'b'), 'manual');
    assert.equal(reloaded.find(server => server.key === 'wsl').closed, true);

    // Servers sort by recent activity or persist a manual drag order.
    db.sort('servers', 'updated', tree());
    assert.equal(db.settings().servers, 'updated');
    assert.deepEqual(tree().map(server => server.key), ['wsl', 'local']);
    db.sort('servers', 'manual', tree());
    assert.deepEqual(db.settings().serverOrder, ['wsl', 'local']);
    db.moveServer(['wsl', 'local'], 'local', 'wsl', 'before');
    assert.deepEqual(db.settings().serverOrder, ['local', 'wsl']);
    assert.deepEqual(tree().map(server => server.key), ['local', 'wsl']);
});

test('unread chats use accent status and viewed failures clear', () => {
    const values = {
        folders: [{ id: 'a', name: 'A', serverId: 'wsl' }],
        assignments: {},
    };
    const db = catalog(memory(values), () => 'new');
    const chats = [
        { id: 'unread', serverId: 'wsl', updated: 2, status: 'idle' },
        { id: 'active', serverId: 'wsl', updated: 1, status: 'idle' },
        { id: 'busy', serverId: 'wsl', updated: 3, status: 'busy', busy: true },
        { id: 'failed', serverId: 'wsl', updated: 4, status: 'error' },
    ];
    values.assignments = Object.fromEntries(chats.map(chat => [address(chat), 'a']));
    const marks = {
        [address(chats[0])]: 'unread',
        [address(chats[1])]: 'unread',
        [address(chats[2])]: 'unread',
        [address(chats[3])]: 'read',
    };
    const group = db.read(chats, chats[1], 'Other', marks, [])[0].projects[0];
    const byId = Object.fromEntries(group.rows.map(row => [row.chat.id, row]));
    assert.equal(byId.unread.signal, 'unread');
    assert.equal(byId.unread.unread, true);
    assert.equal(byId.active.signal, 'idle');
    assert.equal(byId.active.unread, false);
    assert.equal(byId.active.active, true);
    assert.equal(byId.busy.signal, 'busy');
    assert.equal(byId.failed.signal, 'idle');
    assert.equal(group.signal, 'unread');
    marks[address(chats[3])] = 'error';
    const failedUnread = db.read(chats, chats[1], 'Other', marks, [])[0].projects[0];
    assert.equal(failedUnread.rows.find(row => row.chat.id === 'failed').signal, 'error');
    assert.equal(failedUnread.signal, 'error');
});

test('recent chats treat working chats as freshest across rows, projects and servers', () => {
    const chats = [
        { id: 'finish-new', serverId: 'wsl', updated: 800, status: 'idle' },
        { id: 'active-old', serverId: 'wsl', updated: 100, status: 'busy', busy: true },
        { id: 'waiting', serverId: 'wsl', updated: 50, status: 'waiting-permission', busy: true },
        { id: 'active-mid', serverId: 'wsl', updated: 150, status: 'busy', busy: true },
        { id: 'finish-old', serverId: 'wsl', updated: 300, status: 'idle' },
        { id: 'beta-new', serverId: 'wsl', updated: 900, status: 'idle' },
        { id: 'local-newest', serverId: 'local', updated: 1000, status: 'idle' },
    ];
    const values = {
        folders: [
            { id: 'b', name: 'Beta', serverId: 'wsl' },
            { id: 'a', name: 'Alpha', serverId: 'wsl' },
            { id: 'c', name: 'Local', serverId: 'local' },
        ],
        assignments: Object.fromEntries(chats.map(chat => [
            address(chat), chat.id === 'local-newest' ? 'c' : chat.id === 'beta-new' ? 'b' : 'a',
        ])),
        collapsed: {},
        ordering: { servers: 'updated', projects: 'updated', chats: 'updated', smartCollapse: false },
    };
    const db = catalog(memory(values), () => 'new');
    const tree = db.read(chats, null, 'Other', {}, []);
    assert.deepEqual(tree.map(server => server.key), ['wsl', 'local'],
        'server with a working chat stays above a newer idle server');
    assert.deepEqual(tree[0].projects.map(group => group.project.id), ['a', 'b'],
        'project with a working chat stays above a newer idle project');
    const group = tree[0].projects[0];
    assert.deepEqual(group.rows.map(row => row.chat.id), [
        'active-mid', 'active-old', 'waiting', 'finish-new', 'finish-old',
    ], 'working chats sort first by their last known timestamp, then finished chats');
});

test('sidebar hierarchy, styles, single-line statuses, drag and server actions', async () => {
    const chats = Array.from({ length: 13 }, (_, i) => ({
        id: 'c' + i, title: 'Topic ' + i, directory: '/test', serverId: 'wsl',
        updated: 100 - i, status: 'idle',
    }));
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: Object.fromEntries(chats.map(chat => [address(chat), 'a'])),
        collapsed: {},
        ordering: { smartCollapse: false },
    };
    const ui = createUi({ values, chats, routed: chats[0] });
    const root = () => ui.render();
    const tree = () => root().nodes[1];
    const srv = () => tree().nodes.find(node => node.key === 'server/wsl');
    const serverRow = () => srv().nodes[0];
    const groups = () => srv().nodes[1].nodes;
    const group = () => groups()[0];
    const rowWrappers = () => group().nodes.filter(node => node.key && node.key.startsWith('row/'));
    const rowWrapper = i => rowWrappers()[i];
    const row = i => rowWrapper(i).nodes[0];
    const moreNode = () => group().nodes.find(node => node.key && node.key.startsWith('more/'));
    const title = i => row(i).nodes[1].nodes[0];
    const tail = i => row(i).nodes[1].nodes[1];
    const header = () => group().nodes[0].nodes[0].nodes[1];
    const statusWrap = i => row(i).nodes[1].nodes.find(node => node.key && node.key.startsWith('status/'));

    assert.equal(rowWrappers().length, 6);
    assert.equal(moreNode().nodes[0].value, strings['nav.loadMore']);
    assert.equal(root().maxH, 620);
    assert.equal(tree().maxH, 592);
    assert.equal(serverRow().nodes[0].nodes[0].value, 'server');
    assert.equal(serverRow().nodes[0].nodes[0].color, 'text-faint');
    assert.equal(serverRow().nodes[1].nodes[0].value, 'wsl');
    assert.equal(serverRow().nodes[1].nodes[0].color, 'text-faint');
    assert.equal(serverRow().nodes[1].nodes[0].weight, 440);
    assert.equal(serverRow().nodes[1].nodes[0].tracking, 0);
    assert.equal(serverRow().nodes[1].gap, 8);
    assert.equal(srv().nodes[1].pl, 0, 'projects align with server separators');
    assert.equal(root().nodes[0].nodes[1].icon, 'settings-gear');
    assert.equal(root().nodes[0].nodes[1].label, strings['nav.settings']);
    assert.equal(tree().gap, 10, 'servers use the native section spacing');

    // Settings popover renders its own solid native surface; Sorting opens the native nested menu.
    await root().nodes[0].nodes[1].onPress();
    assert.deepEqual(ui.popoverCalls.at(-1), {
        kind: 'toggle',
        spec: { id: 'settings', anchorKey: 'sorting', triggerKey: 'sorting', side: 'right', align: 'start', gap: 4 },
    });
    assert.equal(ui.popovers.settings.title, strings['nav.settings']);
    const settingsView = popoverView(ui, 'settings');
    assert.deepEqual([settingsView.w, settingsView.radius, settingsView.fill, settingsView.shadow],
        [248, 6, 'surface-1', 'floating'], 'settings popover must own a solid native surface');
    const sortingRow = findUi(settingsView, node => node.key === 'settings-sorting-row');
    assert.deepEqual([sortingRow.kind, sortingRow.role, sortingRow.label, sortingRow.help],
        ['row', 'button', strings['nav.sort'], strings['nav.sort']]);
    assert.equal(findUi(sortingRow, node => node.kind === 'icon' && node.value === 'chevron-right') !== null, true);
    const smartRow = findUi(settingsView, node => node.key === 'smart-collapse-row');
    assert.deepEqual([smartRow.kind, smartRow.help], ['row', strings['nav.smartCollapseHelp']]);
    const smartLabel = findUi(settingsView, node => node.key === 'smart-collapse-label-button');
    assert.equal(smartLabel.kind, 'frame', 'the Smart collapse label itself is a toggle target');
    smartLabel.onPress();
    assert.equal(values.ordering.smartCollapse, true);
    smartLabel.onPress();
    assert.equal(values.ordering.smartCollapse, false);
    const smartSwitch = findUi(settingsView, node => node.key === 'smart-collapse-switch');
    assert.deepEqual([smartSwitch.kind, smartSwitch.checked, smartSwitch.label, smartSwitch.help],
        ['switch', false, strings['nav.smartCollapse'], strings['nav.smartCollapseHelp']]);
    assert.equal(findUi(settingsView, node => node.key === 'active-chats-row'), null,
        'Active chats submenu is hidden while Smart collapse is off');
    assert.equal(sortingRow.onHover instanceof Function, true, 'hovering Sorting opens the nested menu');
    ui.setMenu(null);
    await sortingRow.onHover({ entered: true });
    const sortingMenu = ui.menus.at(-1);
    assert.equal(sortingMenu.anchorKey, 'settings-sorting-row');
    assert.equal(sortingMenu.label, strings['nav.sort']);
    assert.deepEqual(sortingMenu.items.map(item => [item.id, item.title, item.detail]), [
        ['servers', strings['nav.sort.servers'], strings['nav.sort.manual']],
        ['projects', strings['nav.sort.projects'], strings['nav.sort.manual']],
        ['chats', strings['nav.sort.chats'], strings['nav.sort.updated']],
    ]);
    assert.deepEqual(sortingMenu.items[0].children.map(item => [item.title, item.checked]), [
        [strings['nav.sort.manual'], true], [strings['nav.sort.updated'], false],
    ]);
    const sort = async id => { ui.setMenu(id); await sortingRow.onHover({ entered: true }); };
    await sort('servers/updated');
    assert.equal(values.ordering.servers, 'updated');
    await sort('servers/manual');
    assert.equal(values.ordering.servers, 'manual');
    const canDrag = node => !!(node.kind === 'dragItem' || node.cursor === 'grab' || node.onDrag || node.onPointerDown || node.nodes?.some(canDrag));
    assert.equal(canDrag(row(0)), false, 'updated chats must have no drag handle');
    await sort('projects/updated');
    assert.equal(canDrag(group().nodes[0]), false, 'updated projects must have no drag handle');
    await sort('chats/manual');
    assert.equal(canDrag(row(0)), true);
    assert.equal(canDrag(group().nodes[0]), false);

    assert.equal(header().nodes[0].value, 'Alpha');
    assert.equal(header().nodes[0].color, 'text-muted');
    assert.equal(header().nodes[0].tracking, 0);
    assert.equal(title(0).color, 'text-strong');
    assert.equal(title(0).tracking, 0);
    assert.equal(title(1).color, 'text-faint');
    assert.equal(tail(0).value, 'now');
    assert.equal(tail(0).color, 'text-muted');
    assert.equal(tail(1).color, 'text-faint');
    assert.equal(tail(0).tabular, true);

    chats[1].busy = true;
    for (const [status, marker] of [['busy', 'radar'], ['waiting-question', 'status-warning'], ['waiting-permission', 'status-warning'], ['error', 'status-danger']]) {
        chats[1].status = status;
        ui.fireSessions();
        const wrap = statusWrap(1);
        const mark = wrap.nodes[0];
        if (status === 'busy') {
            assert.match(mark.key, /^radar\/chat\//);
            const dots = boxes(mark, 'icon-weak');
            assert.equal(dots.length, 25);
            assert.ok(dots.every(dot => dot.opacity >= 0.2 && dot.opacity <= 1));
        } else {
            assert.equal(mark.fill, marker);
        }
        assert.equal(mark.help, strings['nav.' + status]);
        // Time is hidden whenever a chat has a status or loader.
        assert.equal(tail(1).key, wrap.key);
        assert.equal(tail(1).value, undefined);
    }
    header().onPress();
    assert.equal(group().nodes.length, 2);
    assert.equal(rowWrappers().length, 1, 'selected chat remains visible when the project is collapsed');
    assert.equal(header().nodes.at(-1).fill, 'status-danger');
    header().onPress();
    // Reopening resets the page to six chats; Load more adds six at a time.
    assert.equal(rowWrappers().length, 6);
    assert.ok(moreNode());
    moreNode().onPress();
    assert.equal(rowWrappers().length, 12);
    assert.ok(moreNode());
    moreNode().onPress();
    assert.equal(rowWrappers().length, 13);
    assert.equal(moreNode(), undefined);

    function drag(from, to, edge, cancel = false) {
        const source = row(from).nodes[0].nodes.find(node => node.onPointerDown);
        const point = { x: 12, y: (to - from) * 28 + (edge === 'before' ? 6 : 22) };
        source.onPointerDown({ button: 'left', x: 12, y: 14 });
        source.onPointerMove(point);
        ui.advance(20);
        const ghost = root().nodes.find(node => node.key === 'moving-chat');
        assert.equal(ghost.nodes[0].value, title(from).value);
        assert.equal(row(from).opacity, 0.18);
        assert.notEqual(rowWrapper(to).offset.y, 0, 'rows part around the drop seam');
        assert.ok(edge === 'before' ? rowWrapper(to).offset.y > 0 : rowWrapper(to).offset.y < 0);
        source.onPointerUp(cancel ? { x: 12, y: -800, cancelled: true } : point);
        ui.advance(200);
        assert.equal(root().nodes.find(node => node.key === 'moving-chat'), undefined);
        assert.equal(rowWrapper(to).offset.y, 0);
    }
    drag(2, 0, 'before', true);
    assert.equal(title(0).value, 'Topic 0');
    drag(2, 0, 'before');
    assert.equal(title(0).value, 'Topic 2');
    drag(0, 2, 'after');
    drag(3, 1, 'before');
    assert.equal(title(1).value, 'Topic 3');
    drag(1, 3, 'after');
    await sort('projects/manual');
    ui.setRouted(null);
    ui.fireRouted(null);
    values.folders.push({ id: 'b', name: 'Beta', serverId: 'wsl' }, { id: 'c', name: 'Gamma', serverId: 'wsl' });
    values.collapsed = { a: true, b: true, c: true };
    const folders = () => groups();
    const projectMeta = () => folders().find(node => node.key === 'group/a');
    const folderHandle = index => folders()[index].nodes[0].nodes[0].nodes[0].nodes.find(node => node.onPointerDown);
    const start = index => {
        const handle = folderHandle(index);
        handle.onPointerDown({ button: 'left', x: 10, y: 12 });
        return handle;
    };
    const first = start(0);
    const preview = () => root().nodes.find(node => node.key === 'moving-project');
    first.onPointerMove({ x: 11, y: 13 });
    assert.equal(preview(), undefined);
    const shifts = () => folders().map(node => node.offset?.y || 0);
    const dimensions = () => folders().map(({ mt, mb, pt, pb, h, gap }) => [mt, mb, pt, pb, h, gap]);
    const initial = dimensions();
    let previous = 0;
    for (const y of [52, 57, 58, 60, 57]) {
        first.onPointerMove({ x: 10, y });
        ui.advance(20);
        assert.equal(preview().nodes[1].value, 'Alpha');
        assert.equal(preview().pin.top + preview().offset.y, 56 + y - 12);
        assert.deepEqual(dimensions(), initial, 'opening a gap must not resize the list');
        const [sourceShift, upper, lower] = shifts();
        assert.equal(sourceShift, 0);
        assert.ok(upper < 0 && lower > 0 && lower - upper > previous);
        previous = lower - upper;
    }
    first.onPointerUp({ x: 10, y: 57, cancelled: true });
    assert.equal(preview(), undefined);
    ui.advance(40);
    assert.ok(shifts()[2] > 0 && shifts()[2] - shifts()[1] < previous);
    ui.advance(200);
    assert.deepEqual(shifts(), [0, 0, 0]);
    assert.deepEqual(values.folders.map(project => project.id), ['a', 'b', 'c']);
    const last = start(2);
    last.onPointerMove({ x: 22, y: -30 });
    assert.deepEqual(preview().offset, { x: 12, y: -42 });
    ui.advance(200);
    assert.ok(shifts()[1] > 0);
    assert.equal(shifts()[2], 0);
    last.onPointerUp({ x: 10, y: -30 });
    assert.equal(preview(), undefined);
    const order = () => values.folders.filter(project => project.serverId === 'wsl').map(project => project.id);
    assert.deepEqual(order(), ['a', 'c', 'b']);
    ui.advance(200);
    assert.deepEqual(shifts(), [0, 0, 0]);
    values.collapsed = {};

    const cFolder = groups().find(node => node.key === 'group/c');
    assert.equal(cFolder.nodes[0].nodes[0].nodes[1].nodes[0].value, 'Gamma');
    ui.setMenu('order/updated');
    await cFolder.nodes[0].nodes[0].onContextMenu({ x: 5, y: 5 });
    const sortSubmenu = ui.menus.at(-1).items.find(item => item.id === 'sort');
    assert.equal(sortSubmenu.title, strings['nav.sortChats']);
    assert.deepEqual(sortSubmenu.children.map(item => [item.title, item.checked]), [
        [strings['nav.sort.manual'], true], [strings['nav.sort.updated'], false],
    ]);
    assert.equal(modeFor(values.ordering, 'c'), 'updated');
    assert.equal(modeFor(values.ordering, 'a'), 'manual');
    assert.equal(modeFor(values.ordering, 'b'), 'manual');

    ui.setMenu('erase'); await row(1).onContextMenu({}); assert.equal(ui.requests.length, 0);
    ui.setMenu('archive'); await row(1).onContextMenu({});
    assert.deepEqual(ui.requests[0], ['PATCH', '/api/session/c1', { archived: true }, { directory: '/test', server: 'wsl' }]);
    assert.equal(values.assignments[address(chats[1])], 'a');
    ui.setMenu('erase'); ui.setConfirm(true); await row(1).onContextMenu({});
    assert.equal(ui.requests[1][0], 'DELETE');
    assert.equal(Object.keys(values.assignments).length, 12);

    ui.services.Server.RequestAsync = async (...args) => {
        ui.requests.push(args);
        return { ok: true, json: { data: { id: 'fresh' } } };
    };
    header().onPress();
    const projectActions = group().nodes[0].nodes[0].nodes[2];
    assert.equal(projectActions.revealOnHover, true);
    assert.equal(projectActions.direction, 'row', 'sort and plus buttons stay in one row');
    const sortButton = projectActions.nodes.find(node => node.key === 'project-sort/a');
    assert.deepEqual([sortButton.icon, sortButton.label, sortButton.help],
        ['settings-gear', strings['nav.sortChats'] + ' · Alpha', strings['nav.sortChats'] + ' · Alpha']);
    await sortButton.onPress();
    assert.deepEqual(ui.popoverCalls.at(-1), {
        kind: 'open',
        spec: {
            id: 'project-settings', anchorKey: 'project-toggle/a', triggerKey: 'project-toggle/a',
            side: 'right', align: 'start', gap: 4, data: { scope: 'a', name: 'Alpha' },
        },
    });
    const projectSettings = popoverView(ui, 'project-settings', { data: { scope: 'a', name: 'Alpha' } });
    assert.deepEqual([projectSettings.w, projectSettings.fill, projectSettings.shadow], [200, 'surface-1', 'floating']);
    const projectSortingRow = findUi(projectSettings, node => node.key === 'project-sorting-row');
    assert.deepEqual([projectSortingRow.kind, projectSortingRow.label], ['row', strings['nav.sort']]);
    ui.setMenu(null);
    await projectSortingRow.onHover({ entered: true });
    const projectSortMenu = ui.menus.at(-1);
    assert.equal(projectSortMenu.label, strings['nav.sortChats'] + ' · Alpha');
    assert.equal(projectSortMenu.anchorKey, 'project-sorting-row');
    assert.deepEqual(projectSortMenu.items.map(item => [item.id, item.title, item.detail]), [
        ['chats', strings['nav.sort.chats'], strings['nav.sort.manual']],
    ]);
    assert.deepEqual(projectSortMenu.items[0].children.map(item => [item.title, item.checked]), [
        [strings['nav.sort.manual'], true], [strings['nav.sort.updated'], false],
    ]);
    ui.setMenu('chats/updated');
    await projectSortingRow.onHover({ entered: true });
    assert.equal(modeFor(values.ordering, 'a'), 'updated');
    ui.setMenu('chats/manual');
    await projectSortingRow.onPress();
    assert.equal(modeFor(values.ordering, 'a'), 'manual');
    const plus = projectActions.nodes.find(node => node.key === 'new-chat/a');
    assert.equal(plus.icon, 'plus');
    await Promise.all([plus.onPress(), plus.onPress()]);
    assert.deepEqual(ui.requests.slice(2), [
        ['POST', '/api/session', { location: { directory: '/test' } }, { server: 'wsl', directory: '/test' }],
    ]);
    assert.equal(values.assignments['wsl\0fresh'], 'a');
    assert.equal(values.ordering.lists.a[0], 'wsl\0fresh');
    assert.equal(ui.opened[0].sessionId, 'fresh');
    assert.equal(root().mb, 10);

    // The first project's own plus button creates a project directly in its server.
    ui.setPrompt('Created');
    const serverPlus = serverRow().nodes[2].nodes[0];
    await serverPlus.onPress();
    assert.deepEqual(values.folders.at(-1), { id: 'test-id', name: 'Created', serverId: 'wsl' });
    // Server header folds its projects without collapsing the whole panel.
    serverRow().nodes[1].onPress();
    assert.equal(srv().nodes[1].key, 'server-closed/wsl');
    serverNode(ui, 'wsl').nodes[0].nodes[1].onPress();
    assert.ok(projectsOf(ui, 'wsl').length >= 1);

    root().nodes[0].nodes[0].onPress();
    assert.equal(root().mb, 10);
});

test('rows show servers at the top, age on idle chats, and hide time during status', async () => {
    const now = 1_000_000_000_000;
    const chats = [
        { id: 'w', title: 'Remote task', serverId: 'wsl', directory: '/remote', updated: now - 3 * 60000, status: 'idle' },
        { id: 'l', title: 'Local task', serverId: 'local', directory: '/local', updated: now - 2 * 3600000, status: 'idle' },
        { id: 'f', title: 'Failure', serverId: 'local', directory: '/local', updated: now - 60000, status: 'error' },
        { id: 'b', title: 'Busy', serverId: 'local', directory: '/local', updated: now - 10000, status: 'busy', busy: true },
    ];
    const values = {
        folders: [
            { id: 'remote', name: 'Remote', serverId: 'wsl' },
            { id: 'local', name: 'Local', serverId: 'local' },
        ],
        assignments: Object.fromEntries(chats.map((chat, index) => [address(chat), index === 0 ? 'remote' : 'local'])),
        collapsed: {},
        ordering: { smartCollapse: false },
    };
    const ui = createUi({
        values, chats, now, routed: null,
        servers: [{ key: 'wsl', name: 'Ubuntu-24.04' }, { key: 'local', name: 'This PC' }],
        serverRequest: async () => ({ ok: true, json: { data: [] } }),
    });
    const rendered = ui.render();
    const servers = rendered.nodes[1].nodes;
    assert.deepEqual(servers.map(node => node.key), ['server/wsl', 'server/local']);
    assert.equal(servers[0].nodes[0].nodes[1].nodes[0].value, 'Ubuntu-24.04');
    assert.equal(servers[1].nodes[0].nodes[1].nodes[0].value, 'This PC');
    assert.equal(rendered.nodes[1].gap, 10);
    const localRows = servers[1].nodes[1].nodes[0].nodes.slice(1).map(wrapper => wrapper.nodes[0]);
    const rows = Object.fromEntries(localRows.map(outer => [
        outer.nodes[1].nodes[0].value, outer,
    ]));
    assert.equal(rows['Local task'].nodes[1].nodes[1].value, '2h');
    assert.equal(rows['Failure'].nodes[1].nodes[1].nodes[0].fill, 'status-danger');
    assert.equal(rows['Failure'].nodes[1].nodes[1].value, undefined);
    assert.match(rows['Busy'].nodes[1].nodes[1].nodes[0].key, /^radar\/chat\//);
    assert.equal(rows['Busy'].nodes[1].nodes[1].value, undefined);
    for (const outer of localRows) {
        assert.equal(outer.nodes[1].nodes.some(node => node.value === 'This PC'), false,
            'server name must not repeat on chat rows');
    }
    const wslRow = servers[0].nodes[1].nodes[0].nodes[1].nodes[0];
    assert.equal(wslRow.nodes[1].nodes[1].value, '3m');

    // Moving chats offers only projects belonging to the chat's own server.
    await wslRow.onContextMenu({ x: 5, y: 5 });
    let move = ui.menus.at(-1).items.find(item => item.id === 'move');
    assert.deepEqual(move.children.filter(item => item.id && item.id.startsWith('to/')).map(item => item.id), ['to/remote']);
    await rows['Local task'].onContextMenu({ x: 5, y: 5 });
    move = ui.menus.at(-1).items.find(item => item.id === 'move');
    assert.deepEqual(move.children.filter(item => item.id && item.id.startsWith('to/')).map(item => item.id), ['to/local']);

    // Drag the local server icon above the WSL server.
    const localHandle = serverNode(ui, 'local').nodes[0].nodes[0].nodes.find(node => node.onPointerDown);
    assert.ok(localHandle);
    localHandle.onPointerDown({ button: 'left', x: 12, y: 14 });
    localHandle.onPointerMove({ x: 12, y: -70 });
    ui.advance(20);
    const ghost = ui.render().nodes.find(node => node.key === 'moving-server');
    assert.equal(ghost.nodes[1].value, 'This PC');
    assert.ok(serverNode(ui, 'wsl').offset.y > 0, 'neighbor server parts with animation');
    assert.equal(serverNode(ui, 'local').opacity, 0.18);
    localHandle.onPointerUp({ x: 12, y: -70 });
    ui.advance(200);
    assert.equal(ui.render().nodes.find(node => node.key === 'moving-server'), undefined);
    assert.deepEqual(values.ordering.serverOrder, ['local', 'wsl']);
    assert.deepEqual(ui.render().nodes[1].nodes.map(node => node.key), ['server/local', 'server/wsl']);
    assert.equal(ui.render().nodes[1].nodes.every(node => node.offset.y === 0), true);
});

test('collapsed projects keep running chats visible and hide idle chats', () => {
    const chats = [
        { id: 'running', title: 'Running task', serverId: 'wsl', directory: '/test', updated: 3, status: 'busy', busy: true },
        { id: 'idle', title: 'Idle task', serverId: 'wsl', directory: '/test', updated: 2, status: 'idle' },
        { id: 'running2', title: 'Second running task', serverId: 'wsl', directory: '/test', updated: 1, status: 'busy', busy: true },
    ];
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: Object.fromEntries(chats.map(chat => [address(chat), 'a'])),
        collapsed: {},
        ordering: { smartCollapse: false },
    };
    const ui = createUi({ values, chats });
    const group = () => ui.render().nodes[1].nodes[0].nodes[1].nodes[0];
    const header = () => group().nodes[0].nodes[0].nodes[1];
    const rows = () => group().nodes.filter(node => node.key && node.key.startsWith('row/'));
    const rowTitle = wrapper => wrapper.nodes[0].nodes[1].nodes[0].value;
    const rowTail = wrapper => wrapper.nodes[0].nodes[1].nodes[1];

    assert.equal(rows().length, 3);
    header().onPress(); // collapse the project
    assert.equal(group().nodes[0].key, 'header/a');
    assert.equal(group().nodes.length, 3, 'header plus two running chats');
    assert.deepEqual(rows().map(rowTitle).sort(), ['Running task', 'Second running task']);
    assert.ok(rows().every(wrapper => rowTail(wrapper).nodes[0].key.startsWith('radar/chat/')));
    assert.equal(header().nodes.length, 1, 'busy row carries the loader instead of a duplicate header mark');

    chats[0].busy = false;
    chats[0].status = 'idle';
    chats[2].busy = false;
    chats[2].status = 'idle';
    ui.fireSessions();
    assert.equal(group().nodes.length, 1, 'idle chats stay hidden while the project is collapsed');
    assert.equal(header().nodes.length, 1);

    chats[0].busy = true;
    chats[0].status = 'busy';
    ui.fireSessions();
    assert.equal(group().nodes.length, 2);
    assert.equal(rowTitle(rows()[0]), 'Running task');
    assert.ok(rowTail(rows()[0]).nodes[0].key.startsWith('radar/chat/'));
});

test('smart collapse opens servers once and keeps status or selected chats', async () => {
    const idles = Array.from({ length: 6 }, (_, index) => ({
        id: 'idle' + index, title: 'Idle ' + index, serverId: 'wsl', directory: '/test',
        updated: 100 - index, status: 'idle',
    }));
    const chats = [
        ...idles,
        { id: 'busy', title: 'Busy task', serverId: 'wsl', directory: '/test', updated: 2, status: 'busy', busy: true },
        { id: 'waiting', title: 'Waiting task', serverId: 'wsl', directory: '/test', updated: 3, status: 'waiting-question', busy: true },
        { id: 'error', title: 'Error task', serverId: 'wsl', directory: '/test', updated: 4, status: 'error' },
        { id: 'unread', title: 'Unread task', serverId: 'wsl', directory: '/test', updated: 5, status: 'idle' },
        { id: 'selected', title: 'Selected idle', serverId: 'wsl', directory: '/test', updated: 6, status: 'idle' },
    ];
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: Object.fromEntries(chats.map(chat => [address(chat), 'a'])),
        collapsed: { 'server:wsl': true, a: true },
    };
    const ui = createUi({
        values, chats, routed: chats.find(chat => chat.id === 'selected'),
        servers: [{ key: 'wsl', name: 'Ubuntu-24.04' }],
        serverRequest: async () => ({
            ok: true,
            json: { data: [{ id: 'unread', outcome: 'succeeded', time: { idle: 5, viewed: 1 } }] },
        }),
    });
    const root = () => ui.render();
    const srv = () => root().nodes[1].nodes[0];
    const serverToggle = () => srv().nodes[0].nodes[1];
    const group = () => srv().nodes[1].nodes[0];
    const header = () => group().nodes[0].nodes[0].nodes[1];
    const rows = () => group().nodes.filter(node => node.key && node.key.startsWith('row/'));
    const rowTitle = wrapper => wrapper.nodes[0].nodes[1].nodes[0].value;
    const connect = async () => { await ui.advance(0); await ui.settle(); };

    assert.equal(catalog(memory({}), () => 'id').settings().smartCollapse, true,
        'smart collapse is enabled by default');
    root();
    await connect();
    assert.equal(srv().nodes[1].key, 'server-projects/wsl', 'smart collapse opens a stored closed server');
    assert.equal(serverToggle().onPress instanceof Function, true, 'servers can be collapsed manually');
    assert.ok(serverToggle().label.endsWith(strings['nav.collapse']));
    serverToggle().onPress();
    assert.equal(values.ordering.smartCollapsedServers.wsl, true);
    assert.equal(srv().nodes[1].key, 'server-closed/wsl');
    assert.ok(serverToggle().label.endsWith(strings['nav.expand']));
    serverToggle().onPress();
    assert.equal(values.ordering.smartCollapsedServers.wsl, undefined);
    assert.equal(srv().nodes[1].key, 'server-projects/wsl');
    assert.ok(header().label.endsWith(strings['nav.expand']), 'projects start collapsed');
    assert.equal(header().nodes.length, 1, 'visible status rows replace the duplicate project badge');
    assert.deepEqual(rows().map(rowTitle), [
        'Waiting task', 'Busy task', 'Selected idle', 'Unread task', 'Error task',
    ], 'collapsed project shows all statuses and the selected chat across every page');
    assert.equal(rows().some(wrapper => rowTitle(wrapper).startsWith('Idle ')), false);

    // Manual expansion still works and persists while smart collapse stays enabled.
    header().onPress();
    assert.equal(values.ordering.smartCollapse, true);
    assert.equal(values.ordering.smartExpanded.a, true);
    assert.ok(header().label.endsWith(strings['nav.collapse']));
    assert.equal(rows().length, 6, 'expanded project keeps the six-chat page');
    assert.ok(group().nodes.some(node => node.key && node.key.startsWith('more/a')));
    assert.ok(rows().some(wrapper => rowTitle(wrapper) === 'Idle 0'));
    assert.equal(values.collapsed['server:wsl'], true, 'normal stored collapse flags stay untouched');
    const reopened = createUi({ values, chats, routed: chats.find(chat => chat.id === 'selected'),
        serverRequest: async () => ({ ok: true, json: { data: [] } }) });
    const reopenedTree = reopened.render().nodes[1];
    const reopenedGroup = reopenedTree.nodes[0].nodes[1].nodes[0];
    assert.ok(reopenedGroup.nodes[0].nodes[0].nodes[1].label.endsWith(strings['nav.collapse']),
        'manual expansion persists under smart collapse');

    header().onPress();
    assert.equal(values.ordering.smartExpanded.a, undefined);
    assert.equal(values.ordering.smartClosed.a, true, 'manual collapse is remembered');
    assert.ok(header().label.endsWith(strings['nav.expand']));
    assert.deepEqual(rows().map(rowTitle), ['Selected idle'],
        'manual collapse keeps the selected chat but hides all other chats');
    assert.equal(header().nodes.length, 2, 'fully collapsed project keeps its status badge');
    assert.equal(header().nodes.at(-1).fill, 'status-warning');

    // Toggling the Smart collapse switch resets manual expansion and collapse states.
    const smartSwitch = findUi(popoverView(ui, 'settings'), node => node.key === 'smart-collapse-switch');
    smartSwitch.onChange({ checked: false });
    assert.equal(values.ordering.smartCollapse, false);
    assert.equal(srv().nodes[1].key, 'server-closed/wsl', 'disabling restores stored server collapse');
    assert.equal(serverToggle().onPress instanceof Function, true);
    assert.equal(findUi(popoverView(ui, 'settings'), node => node.key === 'active-chats-row'), null,
        'Active chats submenu is unavailable while Smart collapse is off');
    smartSwitch.onChange({ checked: true });
    assert.equal(values.ordering.smartCollapse, true);
    assert.deepEqual(values.ordering.smartExpanded, {}, 're-enabling collapses every project again');
    assert.deepEqual(values.ordering.smartClosed, {}, 're-enabling resets manual project collapse');
    assert.deepEqual(values.ordering.smartCollapsedServers, {}, 're-enabling opens every server again');
    assert.equal(srv().nodes[1].key, 'server-projects/wsl');
    assert.ok(header().label.endsWith(strings['nav.expand']));
    assert.deepEqual(rows().map(rowTitle), [
        'Waiting task', 'Busy task', 'Selected idle', 'Unread task', 'Error task',
    ]);

    // Selecting another idle chat replaces the previous selected row in smart view.
    const idleNew = chats.find(chat => chat.id === 'idle0');
    ui.setRouted(idleNew);
    ui.fireRouted(idleNew);
    assert.deepEqual(rows().map(rowTitle), [
        'Waiting task', 'Busy task', 'Idle 0', 'Unread task', 'Error task',
    ]);
    header().onPress();
    assert.equal(values.ordering.smartExpanded.a, true);
    header().onPress();
    assert.equal(values.ordering.smartClosed.a, true);
    assert.deepEqual(rows().map(rowTitle), ['Idle 0'], 'manual collapse keeps only the selected chat');
    assert.equal(serverToggle().onPress instanceof Function, true);
});

test('smart collapse shows recently changed idle chats within configured hours', async () => {
    const now = 1_000_000_000_000;
    const hour = 3_600_000;
    const chats = [
        { id: 'busy', title: 'Busy old', serverId: 'wsl', directory: '/test', updated: now - 50 * hour, status: 'busy', busy: true },
        { id: 'selected', title: 'Selected old', serverId: 'wsl', directory: '/test', updated: now - 60 * hour, status: 'idle' },
        { id: 'r5', title: 'Recent 5', serverId: 'wsl', directory: '/test', updated: now - 5 * hour, status: 'idle' },
        { id: 'r8', title: 'Recent 8', serverId: 'wsl', directory: '/test', updated: now - 8 * hour, status: 'idle' },
        { id: 'r20', title: 'Recent 20', serverId: 'wsl', directory: '/test', updated: now - 20 * hour, status: 'idle' },
        { id: 'r40', title: 'Recent 40', serverId: 'wsl', directory: '/test', updated: now - 40 * hour, status: 'idle' },
        { id: 'r60', title: 'Recent 60', serverId: 'wsl', directory: '/test', updated: now - 60 * hour, status: 'idle' },
    ];
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: Object.fromEntries(chats.map(chat => [address(chat), 'a'])),
        collapsed: {},
    };
    const ui = createUi({ values, chats, now, routed: chats.find(chat => chat.id === 'selected') });
    const root = () => ui.render();
    const group = () => root().nodes[1].nodes[0].nodes[1].nodes[0];
    const titles = () => group().nodes
        .filter(node => node.key && node.key.startsWith('row/'))
        .map(wrapper => wrapper.nodes[0].nodes[1].nodes[0].value)
        .sort();
    assert.equal(catalog(memory({}), () => 'id').settings().smartRecentHours, 24);
    assert.deepEqual(titles(), ['Busy old', 'Recent 20', 'Recent 5', 'Recent 8', 'Selected old']);

    const settingsView = popoverView(ui, 'settings');
    const smartSwitch = findUi(settingsView, node => node.key === 'smart-collapse-switch');
    assert.equal(smartSwitch.checked, true);
    const activeRow = findUi(settingsView, node => node.key === 'active-chats-row');
    assert.deepEqual([activeRow.kind, activeRow.text, activeRow.detail, activeRow.popover, activeRow.help], [
        'flyoutRow', strings['nav.activeChats'], strings['nav.hours24'], 'settings-hours',
        strings['nav.activeChatsHelp'],
    ]);
    const hoursView = popoverView(ui, 'settings-hours');
    assert.deepEqual([hoursView.w, hoursView.fill, hoursView.shadow], [150, 'surface-1', 'floating']);
    assert.deepEqual(hoursView.nodes.map(item => [item.kind, item.text, item.checked]), [
        ['radio', strings['nav.hours6'], false], ['radio', strings['nav.hours12'], false],
        ['radio', strings['nav.hours24'], true], ['radio', strings['nav.hours48'], false],
        ['radio', strings['nav.hours72'], false],
    ]);
    const expected = {
        6: ['Busy old', 'Recent 5', 'Selected old'],
        12: ['Busy old', 'Recent 5', 'Recent 8', 'Selected old'],
        24: ['Busy old', 'Recent 20', 'Recent 5', 'Recent 8', 'Selected old'],
        48: ['Busy old', 'Recent 20', 'Recent 40', 'Recent 5', 'Recent 8', 'Selected old'],
        72: ['Busy old', 'Recent 20', 'Recent 40', 'Recent 5', 'Recent 60', 'Recent 8', 'Selected old'],
    };
    for (const hours of [6, 12, 24, 48, 72]) {
        hoursView.nodes.find(item => item.key === 'hours-' + hours).onChange();
        assert.equal(values.ordering.smartRecentHours, hours);
        assert.deepEqual(titles(), expected[hours].sort());
    }
    assert.equal(catalog(memory(values), () => 'id').settings().smartRecentHours, 72);

    // Switching Smart collapse off hides the Active chats submenu.
    smartSwitch.onChange({ checked: false });
    const switchedOff = popoverView(ui, 'settings');
    assert.equal(findUi(switchedOff, node => node.key === 'smart-collapse-switch').checked, false);
    assert.equal(findUi(switchedOff, node => node.key === 'active-chats-row'), null);
});

test('pinned chats use the standard pin action and never collapse', async () => {
    const now = 1_000_000_000_000;
    const hour = 3_600_000;
    const chats = [
        { id: 'busy', title: 'Busy', serverId: 'wsl', directory: '/test', updated: now - 50 * hour, status: 'busy', busy: true },
        { id: 'normal', title: 'Recent normal', serverId: 'wsl', directory: '/test', updated: now - hour, status: 'idle' },
        { id: 'pinned', title: 'Pinned old', serverId: 'wsl', directory: '/test', updated: now - 240 * hour, status: 'idle' },
    ];
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: Object.fromEntries(chats.map(chat => [address(chat), 'a'])),
        collapsed: {},
    };
    const ui = createUi({ values, chats, now });
    const root = () => ui.render();
    const group = () => root().nodes[1].nodes[0].nodes[1].nodes[0];
    const header = () => group().nodes[0].nodes[0].nodes[1];
    const wrappers = () => group().nodes.filter(node => node.key && node.key.startsWith('row/'));
    const titles = () => wrappers().map(wrapper => wrapper.nodes[0].nodes[1].nodes[0].value);
    assert.deepEqual(titles(), ['Busy', 'Recent normal'], 'old idle chat is hidden before pinning');

    header().onPress();
    let wrapper = wrappers().find(node => node.nodes[0].nodes[1].nodes[0].value === 'Pinned old');
    assert.ok(wrapper);
    assert.equal(findUi(wrapper, node => node.kind === 'icon' && node.value === 'pin'), null);
    ui.setMenu(null);
    await wrapper.nodes[0].onContextMenu({});
    let pinItem = ui.menus.at(-1).items.find(item => item.id === 'pin');
    assert.deepEqual([pinItem.title, pinItem.icon, pinItem.checked], [strings['nav.pin'], 'pin', false]);
    ui.setMenu('pin');
    await wrapper.nodes[0].onContextMenu({});
    assert.equal(values.pinned[address(chats[2])], true);

    header().onPress();
    assert.equal(values.ordering.smartClosed.a, true);
    assert.deepEqual(titles(), ['Pinned old'],
        'manual collapse hides every chat except pinned ones');
    wrapper = wrappers()[0];
    const pinIcon = findUi(wrapper, node => node.kind === 'icon' && node.value === 'pin');
    assert.ok(pinIcon, 'pinned row uses the standard pin icon');
    assert.equal(pinIcon.size, 12);
    ui.setMenu(null);
    await wrapper.nodes[0].onContextMenu({});
    pinItem = ui.menus.at(-1).items.find(item => item.id === 'pin');
    assert.deepEqual([pinItem.title, pinItem.icon, pinItem.checked], [strings['nav.unpin'], 'pin', true]);
    ui.setMenu('pin');
    await wrapper.nodes[0].onContextMenu({});
    assert.equal(values.pinned[address(chats[2])], undefined);
    assert.deepEqual(titles(), [], 'unpinned chat disappears from manually collapsed project');

    const pinSwitch = findUi(popoverView(ui, 'settings'), node => node.key === 'smart-collapse-switch');
    pinSwitch.onChange({ checked: false });
    pinSwitch.onChange({ checked: true });
    assert.deepEqual(values.ordering.smartClosed, {}, 'toggling resets manual collapse');
    assert.deepEqual(titles(), ['Busy', 'Recent normal'], 'smart view returns after reset');
});

test('recent sorting uses last idle completion instead of a moved updated time', async () => {
    const now = 1_000_000_000_000;
    const hour = 3_600_000;
    const chats = [
        { id: 'moved', title: 'Moved later', serverId: 'wsl', directory: '/test', updated: now - 10 * 60000, status: 'idle' },
        { id: 'finished', title: 'Finished later', serverId: 'wsl', directory: '/test', updated: now - hour, status: 'idle' },
    ];
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: Object.fromEntries(chats.map(chat => [address(chat), 'a'])),
        collapsed: {},
        ordering: { smartCollapse: false },
    };
    const ui = createUi({
        values, chats, now,
        servers: [{ key: 'wsl', name: 'Ubuntu-24.04' }],
        serverRequest: async () => ({
            ok: true,
            json: { data: [
                { id: 'moved', outcome: 'succeeded', time: { idle: now - 6 * hour, viewed: now - 6 * hour } },
                { id: 'finished', outcome: 'succeeded', time: { idle: now - hour, viewed: now - hour } },
            ] },
        }),
    });
    const root = () => ui.render();
    const group = () => root().nodes[1].nodes[0].nodes[1].nodes[0];
    const lines = () => group().nodes
        .filter(node => node.key && node.key.startsWith('row/'))
        .map(wrapper => wrapper.nodes[0].nodes[1]);
    assert.deepEqual(lines().map(line => line.nodes[0].value), ['Moved later', 'Finished later']);
    await ui.advance(0);
    await ui.settle();
    assert.deepEqual(lines().map(line => line.nodes[0].value), ['Finished later', 'Moved later'],
        'completion time from time.idle wins over a later move timestamp');
    assert.deepEqual(lines().map(line => line.nodes[1].value), ['1h', '6h'],
        'displayed ages use the same completion timestamp');
});

test('marks refresh paints unread, clears viewed errors, and clears routed chats', async () => {
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: {},
        collapsed: {},
        ordering: { smartCollapse: false },
    };
    const chats = [
        { id: 'u', title: 'Completed', serverId: 'wsl', directory: '/test', updated: 4, status: 'idle' },
        { id: 'v', title: 'Viewed', serverId: 'wsl', directory: '/test', updated: 3, status: 'idle' },
        { id: 'e', title: 'Viewed failure', serverId: 'wsl', directory: '/test', updated: 2, status: 'error' },
        { id: 'f', title: 'Unread failure', serverId: 'wsl', directory: '/test', updated: 1, status: 'error' },
    ];
    values.assignments = Object.fromEntries(chats.map(chat => [address(chat), 'a']));
    let apiCalls = 0;
    const ui = createUi({
        values, chats, routed: chats[1],
        servers: [{ key: 'wsl', name: 'Ubuntu-24.04' }],
        serverRequest: async () => {
            apiCalls++;
            return { ok: true, json: { data: [
                { id: 'u', outcome: 'succeeded', time: { idle: 100, viewed: 50 } },
                { id: 'v', outcome: 'succeeded', time: { idle: 50, viewed: 50 } },
                { id: 'e', outcome: 'failed', time: { idle: 100, viewed: 100 } },
                { id: 'f', outcome: 'failed', time: { idle: 200, viewed: 100 } },
            ] } };
        },
    });
    const find = fill => boxes(ui.render(), fill);
    await ui.advance(0);
    await ui.settle();
    assert.ok(apiCalls >= 1);
    const get = ui.requests.find(request => request[0] === 'GET');
    assert.match(get[1], /\/api\/session\?archived=false&limit=1000$/);
    assert.equal(get[3].server, 'wsl');
    assert.equal(find('accent').length, 1);
    assert.equal(find('accent')[0].help, strings['nav.unread']);
    assert.equal(find('status-danger').length, 1, 'only unseen failure stays red');

    ui.setRouted(chats[0]);
    ui.fireRouted(chats[0]);
    await ui.advance(300);
    await ui.settle();
    assert.equal(find('accent').length, 0);
    assert.equal(find('status-danger').length, 1);

    ui.setRouted(chats[3]);
    ui.fireRouted(chats[3]);
    await ui.advance(300);
    await ui.settle();
    assert.equal(find('status-danger').length, 0);
    assert.equal(find('accent').length, 1);

    const before = apiCalls;
    chats[1].busy = true;
    ui.fireSessions(chats[1]);
    chats[1].busy = false;
    ui.fireSessions(chats[1]);
    await ui.advance(200);
    await ui.settle();
    assert.ok(apiCalls > before);
});

test('plugin manifest targets contract 1.22', () => {
    const manifest = fs.readFileSync(__dirname + '/../plugin/plugin.toml', 'utf8');
    assert.match(manifest, /^contract = "1\.22"$/m);
});

test('native session menu, header picker and project badges stay in sync', async () => {
    const chats = [
        { id: 'one', title: 'One', serverId: 'wsl', directory: '/test', updated: 2, status: 'idle' },
        { id: 'two', title: 'Two', serverId: 'wsl', directory: '/test', updated: 1, status: 'idle' },
    ];
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: { [address(chats[0])]: 'a' },
        collapsed: {},
    };
    const ui = createUi({ values, chats });
    ui.render();
    assert.deepEqual(ui.owners, [['one', { badge: 'Alpha' }]]);

    const move = ui.menuItems.find(item => item.id === 'move-to-project');
    const detach = ui.menuItems.find(item => item.id === 'remove-from-project');
    assert.equal(move.menu, 'session.row');
    assert.equal(move.title, strings['nav.move']);
    assert.equal(move.icon, 'folder');
    assert.equal(move.when('one'), true);
    assert.equal(move.when('missing'), false);
    assert.equal(detach.menu, 'session.row');
    assert.equal(detach.title, strings['nav.detach']);
    assert.equal(detach.when('one'), true);
    assert.equal(detach.when('two'), false);

    const header = ui.renderHeader({ sessionId: 'one' });
    assert.equal(header.key, 'project-picker/one');
    assert.equal(header.nodes.find(node => node.kind === 'text').value, 'Alpha');
    const compact = ui.renderHeader({ sessionId: 'one', compact: true });
    assert.equal(compact.nodes.some(node => node.kind === 'text'), false);
    assert.equal(ui.renderHeader({}).w, 0);

    ui.setSelect('0');
    await move.run('two');
    assert.equal(values.assignments[address(chats[1])], 'a');
    assert.deepEqual(ui.owners.at(-1), ['two', { badge: 'Alpha' }]);

    await detach.run('one');
    assert.equal(values.assignments[address(chats[0])], undefined);
    assert.deepEqual(ui.owners.at(-1), ['one', null]);
    assert.equal(ui.renderHeader({ sessionId: 'one' }).nodes.find(node => node.kind === 'text').value,
        strings['nav.inbox']);

    ui.setSelect('2');
    ui.setPrompt(spec => spec.title === strings['nav.create'] ? 'Beta' : '/projects/beta');
    await ui.renderHeader({ sessionId: 'two' }).onPress();
    assert.equal(ui.selects.at(-1).title, strings['nav.move'] + ' · Two');
    assert.deepEqual(values.folders.at(-1), {
        id: 'test-id', name: 'Beta', serverId: 'wsl', directory: '/projects/beta',
    });
    assert.equal(values.assignments[address(chats[1])], 'test-id');
    assert.deepEqual(ui.owners.at(-1), ['two', { badge: 'Beta' }]);
    const moveCall = ui.requests.filter(request => request[1] === '/api/session/two/move').at(-1);
    assert.deepEqual(moveCall, [
        'POST', '/api/session/two/move', { directory: '/projects/beta', delivery: 'queue' },
        { server: 'wsl', directory: '/test', timeout: 30 },
    ]);
});

test('real moves call session.move with queue and keep assignments on failure', async () => {
    const chats = [
        { id: 'idle', title: 'Idle', serverId: 'wsl', directory: '/work/alpha', updated: 2, status: 'idle' },
        { id: 'busy', title: 'Busy', serverId: 'wsl', directory: '/work/alpha', updated: 1, status: 'busy', busy: true },
    ];
    const values = {
        folders: [
            { id: 'a', name: 'Alpha', serverId: 'wsl', directory: '/work/alpha' },
            { id: 'b', name: 'Beta', serverId: 'wsl', directory: '/work/beta' },
            { id: 'c', name: 'Gamma', serverId: 'wsl' },
        ],
        assignments: { [address(chats[0])]: 'a', [address(chats[1])]: 'a' },
        collapsed: {},
        ordering: { smartCollapse: false },
    };
    let failing = true;
    const ui = createUi({
        values, chats,
        servers: [{ key: 'wsl', name: 'Ubuntu-24.04' }],
        serverRequest: async (...args) => {
            if (args[0] === 'POST' && args[1] === '/api/session') {
                return { ok: true, json: { data: { id: 'fresh' } } };
            }
            if (args[0] === 'POST' && args[1].endsWith('/move')) {
                if (failing) return { ok: false, status: 400, error: 'Destination not found' };
                return { ok: true };
            }
            return { ok: true, json: { data: [] } };
        },
    });
    const root = () => ui.render();
    const groups = () => root().nodes[1].nodes[0].nodes[1].nodes;
    const move = ui.menuItems.find(item => item.id === 'move-to-project');
    const moves = () => ui.requests.filter(request => request[1].endsWith('/move'));

    // A rejected server move must not change the virtual assignment.
    ui.setSelect('1');
    await move.run('idle');
    assert.equal(values.assignments[address(chats[0])], 'a');
    assert.equal(ui.errors.length, 1);
    assert.equal(ui.errors[0][0], strings['nav.failure']);
    assert.deepEqual(moves().at(-1), [
        'POST', '/api/session/idle/move', { directory: '/work/beta', delivery: 'queue' },
        { server: 'wsl', directory: '/work/alpha', timeout: 30 },
    ]);

    failing = false;
    ui.setSelect('1');
    await move.run('busy');
    assert.equal(values.assignments[address(chats[1])], 'b');
    assert.deepEqual(moves().at(-1), [
        'POST', '/api/session/busy/move', { directory: '/work/beta', delivery: 'queue' },
        { server: 'wsl', directory: '/work/alpha', timeout: 30 },
    ]);

    // A folder without a directory asks for one once and remembers it.
    ui.setSelect('2');
    ui.setPrompt('/work/gamma');
    await move.run('idle');
    assert.equal(values.folders.find(folder => folder.id === 'c').directory, '/work/gamma');
    assert.equal(values.assignments[address(chats[0])], 'c');
    assert.deepEqual(moves().at(-1)[2], { directory: '/work/gamma', delivery: 'queue' });

    // The project menu edits the directory explicitly.
    ui.setMenu('directory');
    ui.setPrompt('/work/gamma2');
    const groupC = groups().find(node => node.key === 'group/c');
    await groupC.nodes[0].nodes[0].onContextMenu({ x: 5, y: 5 });
    assert.equal(values.folders.find(folder => folder.id === 'c').directory, '/work/gamma2');

    // New chats use the project's bound directory instead of another chat's directory.
    const plus = groups().find(node => node.key === 'group/c')
        .nodes[0].nodes[0].nodes[2].nodes.find(node => node.key === 'new-chat/c');
    await plus.onPress();
    assert.deepEqual(ui.requests.find(request => request[0] === 'POST' && request[1] === '/api/session'), [
        'POST', '/api/session', { location: { directory: '/work/gamma2' } },
        { server: 'wsl', directory: '/work/gamma2' },
    ]);
    assert.equal(values.assignments['wsl\0fresh'], 'c');
    assert.equal(ui.opened.at(-1).sessionId, 'fresh');
});

test('dragging a chat to another project performs a real move', async () => {
    const chats = [
        { id: 'mover', title: 'Mover', serverId: 'wsl', directory: '/work/alpha', updated: 2, status: 'idle' },
        { id: 'target', title: 'Target', serverId: 'wsl', directory: '/work/beta', updated: 1, status: 'idle' },
    ];
    const values = {
        folders: [
            { id: 'a', name: 'Alpha', serverId: 'wsl', directory: '/work/alpha' },
            { id: 'b', name: 'Beta', serverId: 'wsl', directory: '/work/beta' },
        ],
        assignments: { [address(chats[0])]: 'a', [address(chats[1])]: 'b' },
        collapsed: {},
        ordering: { smartCollapse: false, chats: 'manual' },
    };
    const ui = createUi({
        values, chats,
        servers: [{ key: 'wsl', name: 'Ubuntu-24.04' }],
        serverRequest: async (...args) => {
            if (args[0] === 'POST' && args[1].endsWith('/move')) return { ok: true };
            return { ok: true, json: { data: [] } };
        },
    });
    const root = () => ui.render();
    const group = id => root().nodes[1].nodes[0].nodes[1].nodes.find(node => node.key === 'group/' + id);
    const wrapper = group('a').nodes.find(node => node.key && node.key.startsWith('row/'));
    const row = wrapper.nodes[0];
    const source = row.nodes[0].nodes.find(node => node.onPointerDown);
    source.onPointerDown({ button: 'left', x: 12, y: 14 });
    source.onPointerMove({ x: 12, y: 70 }); // project b row starts at y=113; row top is 56
    ui.advance(20);
    assert.ok(root().nodes.find(node => node.key === 'moving-chat'));
    source.onPointerUp({ x: 12, y: 70 });
    await ui.settle();
    await ui.settle();
    ui.advance(200);
    assert.deepEqual(ui.requests.find(request => request[1].endsWith('/move')), [
        'POST', '/api/session/mover/move', { directory: '/work/beta', delivery: 'queue' },
        { server: 'wsl', directory: '/work/alpha', timeout: 30 },
    ]);
    assert.equal(values.assignments[address(chats[0])], 'b');
    assert.deepEqual(values.ordering.lists.b, ['wsl\0mover', 'wsl\0target']);
});

test('hidden busy chats behind the chat page do not keep the loader timer running', () => {
    const chats = Array.from({ length: 8 }, (_, i) => ({
        id: 'h' + i, title: 'Chat ' + i, serverId: 'wsl', directory: '/test', updated: 100 - i, status: 'idle',
    }));
    chats[7].busy = true;
    chats[7].status = 'busy';
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: Object.fromEntries(chats.map(chat => [address(chat), 'a'])),
        collapsed: {},
        ordering: {
            smartCollapse: false,
            modes: { a: 'manual' },
            lists: { a: chats.map(chat => address(chat)) },
        },
    };
    const ui = createUi({ values, chats });
    const group = () => ui.render().nodes[1].nodes[0].nodes[1].nodes[0];
    const spinning = () => [...ui.timers.values()].some(entry => entry.at === ui.now + 125);
    ui.render();
    assert.equal(spinning(), false, 'busy row beyond the six-chat page must not drive the spinner');
    const more = group().nodes.find(node => node.key === 'more/a');
    more.onPress();
    ui.render();
    assert.equal(spinning(), true, 'loading the page with the busy row starts the spinner');
    chats[7].busy = false;
    chats[7].status = 'idle';
    ui.fireSessions();
    ui.render();
    assert.equal(spinning(), false);
});

test('multiple loaders share one phase with unique keys and keep ticking', () => {
    const chats = [
        { id: 'a', title: 'One', serverId: 'wsl', directory: '/test', updated: 2, status: 'busy', busy: true },
        { id: 'b', title: 'Two', serverId: 'wsl', directory: '/test', updated: 1, status: 'busy', busy: true },
    ];
    const values = {
        folders: [
            { id: 'one', name: 'One', serverId: 'wsl' },
            { id: 'two', name: 'Two', serverId: 'wsl' },
        ],
        assignments: { [address(chats[0])]: 'one', [address(chats[1])]: 'two' },
        collapsed: {},
        ordering: { smartCollapse: false },
    };
    const ui = createUi({ values, chats });
    const collect = () => {
        const keys = [];
        (function walk(node) {
            if (!node) return;
            if (node.kind === 'box' && node.key && node.key.startsWith('dot/')) keys.push(node.key);
            for (const child of node.nodes || []) walk(child);
        })(ui.render());
        return keys;
    };
    const first = collect();
    assert.equal(first.length, 50);
    assert.equal(new Set(first).size, 50);
    const firstOpacities = boxes(ui.render(), 'icon-weak')
        .filter(node => node.key && node.key.startsWith('dot/')).map(node => node.opacity);
    assert.ok([...ui.timers.values()].some(entry => entry.at === ui.now + 125));
    ui.advance(125);
    assert.ok([...ui.timers.values()].some(entry => entry.at === ui.now + 125),
        'tick must schedule the next frame even before the host rerenders');
    const secondOpacities = boxes(ui.render(), 'icon-weak')
        .filter(node => node.key && node.key.startsWith('dot/')).map(node => node.opacity);
    assert.notDeepEqual(firstOpacities, secondOpacities);
    // Once chats stop working there is no visible loader and the timer stops.
    for (const chat of chats) {
        chat.busy = false;
        chat.status = 'idle';
    }
    ui.fireSessions();
    ui.render();
    assert.equal([...ui.timers.values()].some(entry => entry.at === ui.now + 125), false);
});
