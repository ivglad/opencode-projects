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
    const toasts = [];
    const opened = [];
    const menus = [];
    const owners = [];
    const selects = [];
    const menuItems = [];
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
    const serverEvents = new Map();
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
                if (spec.title === strings['nav.directorySelect']) return opts.directoryAnswer ? opts.directoryAnswer(spec) : 'path';
                return typeof selectAnswer === 'function' ? selectAnswer(spec) : selectAnswer;
            },
        },
        Menu: {
            OpenAsync: async spec => {
                menus.push(spec);
                return typeof menuAnswer === 'function' ? menuAnswer(spec) : menuAnswer;
            },
        },
        Toast: {
            Error: (...args) => errors.push(args),
            Show: spec => { toasts.push(spec); return { Dismiss: () => { toasts.push('dismissed'); } }; },
            Success: (...args) => toasts.push(args),
        },
        Server: {
            EncodeUri: encodeURIComponent,
            OnEvent: (prefix, options) => {
                assert.equal(options.server, '*');
                if (!serverEvents.has(prefix)) serverEvents.set(prefix, signal());
                return serverEvents.get(prefix);
            },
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
        values, chats, services, requests, errors, opened, menus, timers, owners, selects, menuItems, slots, toasts,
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
        fireServerEvent: event => {
            for (const [prefix, subscription] of serverEvents) {
                if (event.type.startsWith(prefix)) subscription.Fire(event);
            }
        },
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

test('projects reconcile with chat directories on first install and stay idempotent', () => {
    const values = {};
    let serial = 0;
    const db = catalog(memory(values), () => 'new' + (++serial));
    const chats = [
        { id: 'a', serverId: 'wsl', directory: '/home/ivglad/' },
        { id: 'b', serverId: 'wsl', directory: '/home/ivglad' },
        { id: 'c', serverId: 'wsl', directory: '/home/ivglad/projects/project-v' },
        { id: 'd', serverId: 'local', directory: 'C:\\Users\\Fenrir\\Repo' },
    ];
    db.reconcile(chats);
    assert.equal(values.folders.length, 3);
    const byDir = directory => values.folders.find(folder => folder.directory === directory);
    const home = byDir('/home/ivglad');
    const project = byDir('/home/ivglad/projects/project-v');
    const repo = byDir('C:\\Users\\Fenrir\\Repo');
    assert.equal(home.name, 'ivglad');
    assert.equal(project.name, 'project-v');
    assert.equal(repo.name, 'Repo');
    assert.equal(repo.serverId, 'local');
    assert.equal(values.assignments[address(chats[0])], home.id);
    assert.equal(values.assignments[address(chats[1])], home.id);
    assert.equal(values.assignments[address(chats[2])], project.id);
    assert.equal(values.assignments[address(chats[3])], repo.id);
    const snapshot = JSON.stringify([values.folders, values.assignments]);
    db.reconcile(chats);
    assert.equal(JSON.stringify([values.folders, values.assignments]), snapshot);
});

test('reconcile preserves custom assignments, directories, detach and delete decisions', () => {
    const values = {
        folders: [
            { id: 'home', name: 'ivglad', serverId: 'wsl', directory: '/home/ivglad' },
            { id: 'poe', name: 'poe2-build-lab', serverId: 'wsl', directory: '/home/ivglad' },
            { id: 'win', name: 'Windows', serverId: 'local', directory: 'C:\\Users\\Fenrir' },
            { id: 'games', name: 'PoE 2', serverId: 'local', directory: 'C:\\Users\\Fenrir' },
            { id: 'mixed', name: 'Mixed', serverId: 'wsl' },
        ],
        assignments: {
            'wsl\0a': 'poe',
            'wsl\0b': 'poe',
            'local\0w': 'win',
        },
        detached: { 'wsl\0d': true },
        dismissed: { 'wsl\0/work/old': true },
    };
    let serial = 0;
    const chats = [
        { id: 'a', serverId: 'wsl', directory: '/home/ivglad' },
        { id: 'b', serverId: 'wsl', directory: '/home/ivglad/projects/poe2-build-lab' },
        { id: 'd', serverId: 'wsl', directory: '/home/ivglad' },
        { id: 'e', serverId: 'wsl', directory: '/home/ivglad/projects/job-engine' },
        { id: 'w', serverId: 'local', directory: 'C:\\Users\\Fenrir' },
        { id: 'x', serverId: 'local', directory: 'C:\\Users\\Fenrir' },
        { id: 'old', serverId: 'wsl', directory: '/work/old' },
    ];
    const db = catalog(memory(values), () => 'new' + (++serial));
    db.reconcile(chats);
    assert.equal(values.folders.find(folder => folder.id === 'poe').directory,
        '/home/ivglad');
    assert.equal(values.assignments['wsl\0a'], 'poe');
    assert.equal(values.assignments['wsl\0b'], 'poe');
    assert.equal(values.assignments['wsl\0d'], undefined);
    assert.equal(values.assignments['local\0w'], 'win');
    assert.equal(values.assignments['local\0x'], undefined);
    assert.equal(values.assignments['wsl\0old'], undefined);
    assert.equal(values.folders.some(folder => folder.directory === '/work/old'), false);
    const job = values.folders.find(folder => folder.name === 'job-engine');
    assert.ok(job);
    assert.equal(values.assignments['wsl\0e'], job.id);

    const snapshot = JSON.stringify([values.folders, values.assignments]);
    db.reconcile(chats);
    assert.equal(JSON.stringify([values.folders, values.assignments]), snapshot);

    db.remove(job.id);
    assert.equal(values.assignments['wsl\0e'], undefined);
    assert.equal(values.detached['wsl\0e'], true);
    assert.equal(values.dismissed['wsl\0/home/ivglad/projects/job-engine'], true);
    db.reconcile(chats);
    assert.equal(values.folders.some(folder => folder.name === 'job-engine'), false);
    assert.equal(values.assignments['wsl\0e'], undefined);

    const restored = db.save('job-engine', null, 'wsl');
    db.setDirectory(restored, '/home/ivglad/projects/job-engine');
    assert.equal(values.dismissed['wsl\0/home/ivglad/projects/job-engine'], undefined);
    db.place('wsl\0e', restored);
    assert.equal(values.assignments['wsl\0e'], restored);
    assert.equal(values.detached['wsl\0e'], undefined);
});

test('native project ids group worktree chats and duplicate directories keep choices', () => {
    const values = {
        folders: [
            { id: 'v', name: 'project-v', serverId: 'wsl', directory: '/work/project-v' },
            { id: 'vibe', name: 'vibepass', serverId: 'wsl', directory: '/work/vibepass' },
            { id: 'win', name: 'Windows', serverId: 'local', directory: 'C:\\Users\\Fenrir' },
            { id: 'poe', name: 'PoE 2', serverId: 'local', directory: 'C:\\Users\\Fenrir' },
        ],
        assignments: { 'wsl\0route': 'v', 'wsl\0main': 'vibe', 'local\0w': 'win', 'local\0p': 'poe' },
    };
    const chats = [
        { id: 'route', serverId: 'wsl', directory: '/work/project-v/.worktrees/route', projectId: 'native-v' },
        { id: 'main', serverId: 'wsl', directory: '/work/project-v', projectId: 'native-v' },
        { id: 'w', serverId: 'local', directory: 'C:\\Users\\Fenrir', projectId: 'native-win' },
        { id: 'p', serverId: 'local', directory: 'C:\\Users\\Fenrir', projectId: 'native-win' },
        { id: 'fresh', serverId: 'wsl', directory: '/work/new-project', projectId: 'native-new' },
        { id: 'new-route', serverId: 'wsl', directory: '/work/project-v/.worktrees/another', projectId: 'native-v' },
    ];
    let serial = 0;
    const db = catalog(memory(values), () => 'new' + (++serial));
    db.reconcile(chats);
    assert.equal(values.folders.find(folder => folder.id === 'v').nativeId, 'native-v');
    assert.equal(values.assignments['wsl\0route'], 'v');
    assert.equal(values.assignments['wsl\0main'], 'vibe');
    assert.equal(values.assignments['wsl\0new-route'], 'v');
    assert.equal(values.assignments['local\0w'], 'win');
    assert.equal(values.assignments['local\0p'], 'poe');
    const created = values.folders.find(folder => folder.directory === '/work/new-project');
    assert.ok(created);
    assert.equal(created.name, 'new-project');
    assert.equal(created.nativeId, 'native-new');
    assert.equal(values.assignments['wsl\0fresh'], created.id);
    assert.equal(values.folders.some(folder => folder.name.includes('worktrees')), false);
});

test('explicit nested project folders retain their path without claiming the enclosing native project', () => {
    const values = { folders: [
        { id: 'root', name: 'Root', serverId: 'wsl', directory: '/work/repo', nativeId: 'native-repo' },
        { id: 'nested', name: 'Nested', serverId: 'wsl', directory: '/work/repo/nested', nativeId: null },
    ], assignments: {} };
    const db = catalog(memory(values), () => 'unexpected');
    const chats = [
        { id: 'nested-chat', serverId: 'wsl', directory: '/work/repo/nested', projectId: 'native-repo' },
        { id: 'root-chat', serverId: 'wsl', directory: '/work/repo', projectId: 'native-repo' },
        { id: 'worktree', serverId: 'wsl', directory: '/work/branch', projectId: 'native-repo' },
    ];
    db.reconcile(chats);
    assert.equal(values.assignments[address(chats[0])], 'nested');
    assert.equal(values.assignments[address(chats[1])], 'root');
    assert.equal(values.assignments[address(chats[2])], 'root');
    assert.equal(values.folders[1].nativeId, null);
});

test('recovery survives restart, queued moves and deleted native worktrees', () => {
    const values = {};
    let serial = 0;
    const open = () => catalog(memory(values), () => 'new' + (++serial));
    const first = { id: 'a', serverId: 'wsl', directory: '/work/repo', projectId: 'native-repo' };
    const worktree = { id: 'b', serverId: 'wsl', directory: '/work/branch', projectId: 'native-repo' };
    let db = open();
    db.reconcile([first]);
    const original = values.assignments[address(first)];
    db = open();
    db.reconcile([worktree]);
    assert.equal(values.assignments[address(worktree)], original);
    const destination = db.save('Other', null, 'wsl');
    db.setDirectory(destination, '/work/other');
    db.place(address(first), destination);
    db = open();
    db.reconcile([first, worktree]);
    assert.equal(values.assignments[address(first)], destination);
    db.remove(original);
    const later = { ...worktree, id: 'c', directory: '/work/another-branch' };
    db = open();
    db.reconcile([later]);
    assert.equal(values.assignments[address(later)], undefined);
    assert.equal(values.folders.length, 1);
    const restored = db.save('Repo', null, 'wsl');
    db.setDirectory(restored, '/work/repo');
    db.reconcile([first, later]);
    assert.equal(values.assignments[address(later)], restored);
    assert.equal(values.assignments[address(first)], destination);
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
    db.drop(tree(), 'chat:' + z, 'a', null, 'inside', 'wsl');
    assert.equal(values.assignments[z], 'b', 'recently sorted source cannot be dragged');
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
    assert.deepEqual(rows('a'), [x, y]);
    assert.deepEqual(rows('b'), [z, w]);

    db.sort('chats', 'manual', tree(), 'b');
    db.drop(tree(), 'chat:' + y, 'b', w, 'after', 'wsl');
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
    const tail = i => row(i).nodes[2].nodes[0];
    const header = () => group().nodes[0].nodes[0].nodes[1];
    const statusWrap = i => row(i).nodes[2].nodes.find(node => node.key && node.key.startsWith('status/'));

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
    assert.deepEqual([root().nodes[0].nodes[1].icon, root().nodes[0].nodes[1].variant, root().nodes[0].nodes[1].size],
        ['sliders', 'ghost-muted', 'small']);
    assert.equal(root().nodes[0].nodes[1].label, strings['nav.settings']);
    const collapseButton = () => root().nodes[0].nodes.find(node => node.key === 'smart-collapse');
    assert.deepEqual([collapseButton().icon, collapseButton().variant, collapseButton().size, collapseButton().pressed],
        ['collapse', 'ghost-muted', 'small', false]);
    collapseButton().onPress();
    assert.equal(values.ordering.smartCollapse, true);
    assert.equal(collapseButton().pressed, true);
    collapseButton().onPress();
    assert.equal(values.ordering.smartCollapse, false);
    assert.equal(collapseButton().pressed, false);
    assert.equal(tree().gap, 10, 'servers use the native section spacing');

    // A single native menu owns the entire settings hierarchy.
    const sort = async id => { ui.setMenu(id); await root().nodes[0].nodes[1].onPress(); };
    await sort(null);
    const settingsMenu = ui.menus.at(-1);
    assert.equal(settingsMenu.anchorKey, 'sorting');
    assert.equal(settingsMenu.align, 'end');
    assert.equal(settingsMenu.items[0].title, strings['nav.sort']);
    const entries = settingsMenu.items[0].children;
    assert.deepEqual(entries.map(item => [item.id, item.title, item.detail]), [
        ['servers', strings['nav.sort.servers'], strings['nav.sort.manual']],
        ['projects', strings['nav.sort.projects'], strings['nav.sort.manual']],
        ['chats', strings['nav.sort.chats'], strings['nav.sort.updated']],
    ]);
    assert.deepEqual(entries[0].children.map(item => [item.title, item.checked]), [
        [strings['nav.sort.manual'], true], [strings['nav.sort.updated'], false],
    ]);
    assert.equal(settingsMenu.items.find(item => item.id === 'smart-collapse').checked, false);
    assert.equal(settingsMenu.items.some(item => item.id === 'active-chats'), false);
    await sort('smart-collapse');
    assert.equal(values.ordering.smartCollapse, true);
    await sort('smart-collapse');
    assert.equal(values.ordering.smartCollapse, false);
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
    row(0).onHover({ entered: true });
    assert.equal(tail(0).icon, 'opencode-projects:pin');
    assert.equal(tail(0).value, undefined);
    row(0).onHover({ entered: false });
    assert.equal(tail(0).value, 'now');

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
    row(1).onHover({ entered: true });
    assert.ok(statusWrap(1), 'status remains visible alongside hover pin');
    assert.equal(row(1).nodes[2].nodes[0].icon, 'opencode-projects:pin');
    assert.equal(row(1).nodes[2].nodes.at(-1).key, statusWrap(1).key, 'status stays at the right edge on hover');
    row(1).onHover({ entered: false });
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
    const scrollSource = row(0).nodes[0].nodes.find(node => node.onPointerDown);
    scrollSource.onPointerDown({ button: 'left', x: 12, y: 14 });
    scrollSource.onPointerMove({ x: 12, y: 70 });
    const beforeScroll = root().nodes.find(node => node.key === 'moving-chat').offset.y;
    tree().onScroll({ y: 56 });
    scrollSource.onPointerMove({ x: 12, y: 126 });
    assert.equal(root().nodes.find(node => node.key === 'moving-chat').offset.y, beforeScroll,
        'scrolling does not move the preview away from the stationary cursor');
    scrollSource.onPointerUp({ x: 12, y: 126, cancelled: true });
    tree().onScroll({ y: 0 });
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
        if (args[1] === '/api/location') return { ok: true, json: { directory: args[3].directory || '/projects' } };
        return { ok: true, json: { data: { id: 'fresh' } } };
    };
    header().onPress();
    const projectHeader = () => group().nodes[0].nodes[0];
    projectHeader().onHover({ entered: true });
    const projectActions = group().nodes[0].nodes[0].nodes[2];
    assert.equal(projectActions.key, 'project-actions/a');
    assert.equal(projectActions.direction, 'row', 'sort and plus buttons stay in one row');
    const sortButton = projectActions.nodes.find(node => node.key === 'project-sort/a');
    assert.equal(projectActions.opacity, 1);
    assert.deepEqual([sortButton.icon, sortButton.label, sortButton.help],
        ['sliders', strings['nav.settings'] + ' · Alpha', strings['nav.settings'] + ' · Alpha']);
    assert.deepEqual([sortButton.variant, sortButton.size, sortButton.menuTrigger], ['ghost-muted', 'small', true]);
    let dismissProjectMenu;
    let menuSessionReads = 0;
    const listSessions = ui.services.Sessions.List;
    ui.services.Sessions.List = (...args) => { menuSessionReads++; return listSessions(...args); };
    ui.setMenu(() => new Promise(resolve => { dismissProjectMenu = resolve; }));
    const pendingProjectMenu = sortButton.onPress();
    projectHeader().onHover({ entered: false });
    const openActions = group().nodes[0].nodes[0].nodes[2];
    assert.equal(openActions.key, projectActions.key);
    assert.equal(openActions.opacity, 1, 'both project buttons remain visible after pointer leaves for the menu');
    assert.equal(openActions.nodes.find(node => node.key === 'new-chat/a').revealOnHover, undefined);
    assert.equal(openActions.nodes.find(node => node.key === 'project-sort/a').revealOnHover, undefined);
    assert.equal(openActions.nodes.find(node => node.key === 'project-sort/a').pressed, true);
    dismissProjectMenu(null);
    await pendingProjectMenu;
    assert.equal(group().nodes[0].nodes[0].nodes[2].opacity, 0);
    projectHeader().onHover({ entered: true });
    assert.equal(group().nodes[0].nodes[0].nodes[2].opacity, 1);
    assert.equal(menuSessionReads, 0, 'opening and dismissing project options must not rebuild the sidebar session snapshot');
    ui.services.Sessions.List = listSessions;
    const projectSortMenu = ui.menus.at(-1);
    assert.equal(projectSortMenu.label, strings['nav.settings'] + ' · Alpha');
    assert.equal(projectSortMenu.anchorKey, 'project-sort/a');
    assert.equal(projectSortMenu.items[0].title, strings['nav.sort']);
    const projectSortEntries = projectSortMenu.items[0].children;
    assert.deepEqual(projectSortEntries.map(item => [item.id, item.title, item.detail]), [
        ['chats', strings['nav.sort.chats'], strings['nav.sort.manual']],
    ]);
    assert.deepEqual(projectSortEntries[0].children.map(item => [item.title, item.checked]), [
        [strings['nav.sort.manual'], true], [strings['nav.sort.updated'], false],
    ]);
    ui.setMenu('chats/updated');
    await sortButton.onPress();
    assert.equal(modeFor(values.ordering, 'a'), 'updated');
    ui.setMenu('chats/manual');
    await sortButton.onPress();
    assert.equal(modeFor(values.ordering, 'a'), 'manual');
    const plus = projectActions.nodes.find(node => node.key === 'new-chat/a');
    assert.equal(plus.icon, 'plus');
    await Promise.all([plus.onPress(), plus.onPress()]);
    assert.deepEqual(ui.requests.slice(2), [
        ['POST', '/api/session', { location: { directory: '/test' } }, { server: 'wsl' }],
    ]);
    assert.equal(values.assignments['wsl\0fresh'], 'a');
    assert.equal(values.ordering.lists.a[0], 'wsl\0fresh');
    assert.equal(ui.opened[0].sessionId, 'fresh');
    assert.equal(root().mb, 10);

    // The first project's own plus button creates a project directly in its server.
    ui.setPrompt('/projects/Created');
    const serverPlus = serverRow().nodes[2].nodes[0];
    await serverPlus.onPress();
    assert.deepEqual(values.folders.at(-1), { id: 'test-id', name: 'Created', serverId: 'wsl', directory: '/projects/Created' });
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
    assert.equal(rows['Local task'].nodes[2].nodes[0].value, '2h');
    assert.equal(rows['Failure'].nodes[2].nodes[0].nodes[0].fill, 'status-danger');
    assert.equal(rows['Failure'].nodes[2].nodes[0].value, undefined);
    assert.match(rows['Busy'].nodes[2].nodes[0].nodes[0].key, /^radar\/chat\//);
    assert.equal(rows['Busy'].nodes[2].nodes[0].value, undefined);
    for (const outer of localRows) {
        assert.equal(outer.nodes[1].nodes.some(node => node.value === 'This PC'), false,
            'server name must not repeat on chat rows');
    }
    const wslRow = servers[0].nodes[1].nodes[0].nodes[1].nodes[0];
    assert.equal(wslRow.nodes[2].nodes[0].value, '3m');

    // Moving chats offers projects on every connected server, source first.
    await wslRow.onContextMenu({ x: 5, y: 5 });
    let move = ui.menus.at(-1).items.find(item => item.id === 'move');
    assert.deepEqual(move.children.filter(item => item.id && item.id.startsWith('to/')).map(item => item.id), ['to/remote', 'to/local']);
    await rows['Local task'].onContextMenu({ x: 5, y: 5 });
    move = ui.menus.at(-1).items.find(item => item.id === 'move');
    assert.deepEqual(move.children.filter(item => item.id && item.id.startsWith('to/')).map(item => item.id), ['to/local', 'to/remote']);
    assert.equal(move.children.find(item => item.id === 'to/remote').title, 'Ubuntu-24.04 · Remote');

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

test('global status list shows non-idle chats above servers even when their projects are collapsed', () => {
    const chats = [
        { id: 'one', title: 'Working', serverId: 'wsl', status: 'busy', busy: true },
        { id: 'one', title: 'Waiting', serverId: 'local', status: 'waiting-permission' },
        { id: 'error', title: 'Failed', serverId: 'local', status: 'error' },
        { id: 'unread', title: 'Unread', serverId: 'wsl', status: 'unread' },
        { id: 'idle', title: 'Idle', serverId: 'wsl', status: 'idle' },
    ];
    const values = { folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: { [address(chats[0])]: 'a', [address(chats[4])]: 'a' },
        ordering: { smartCollapse: true, smartCollapsedServers: { wsl: true, local: true } } };
    const ui = createUi({ values, chats, servers: [{ key: 'wsl' }, { key: 'local' }] });
    const list = () => findUi(ui.render(), node => node.key === 'status-chat-list');
    const toggle = () => findUi(ui.render(), node => node.key === 'status-chats');
    assert.equal(list(), null);
    toggle().onPress();
    assert.equal(ui.render().nodes[1].key, 'status-chat-list');
    assert.equal(ui.render().nodes[2].key, 'tree');
    assert.equal(toggle().expanded, true);
    assert.equal(values.ordering.statusListOpen, true);
    assert.ok(findUi(createUi({ values, chats }).render(), node => node.key === 'status-chat-list'));
    const titles = () => list().nodes.map(row => row.nodes[0].nodes[0].value).sort();
    assert.deepEqual(titles(), ['Failed', 'Unread', 'Waiting', 'Working']);
    assert.equal(list().nodes.some(row => findUi(row, node => node.onPointerDown)), false);
    const waiting = list().nodes.find(row => row.nodes[0].nodes[0].value === 'Waiting');
    assert.match(waiting.nodes[1].nodes[0].value, /^local \//);
    assert.equal(waiting.nodes[1].nodes[1].kind, 'text');
    assert.equal(findUi(waiting, node => node.kind === 'icon' && node.value === 'folder'), null);
    assert.deepEqual(ui.render().nodes[0].nodes.filter(node => node.kind === 'iconButton').map(node => node.key),
        ['sorting', 'status-chats', 'smart-collapse', 'new-project']);
    waiting.onPress();
    const tree = findUi(ui.render(), node => node.key === 'tree');
    assert.equal(tree.kind, 'virtualList');
    assert.equal(tree.rowKey(tree.scrollToIndex), 'row/' + JSON.stringify(address(chats[1])));
    assert.equal(values.ordering.smartCollapsedServers.local, undefined);
    assert.deepEqual(ui.opened.at(-1), { server: 'local', sessionId: 'one' });
    chats[0].busy = false;
    chats[0].status = 'idle';
    ui.fireSessions(chats[0]);
    assert.deepEqual(titles(), ['Failed', 'Unread', 'Waiting']);
    toggle().onPress();
    assert.equal(list(), null);
    assert.equal(toggle().expanded, false);
    assert.equal(values.ordering.statusListOpen, false);
    assert.equal(findUi(createUi({ values, chats }).render(), node => node.key === 'status-chat-list'), null);
});

test('enabled status list hides when no chats have status and returns when one appears', async () => {
    const chat = { id: 'idle', title: 'Idle', serverId: 'wsl', directory: '/test', updated: 100, status: 'idle' };
    const values = { folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }], assignments: {},
        ordering: { smartCollapse: true, statusListOpen: true } };
    const ui = createUi({ now: 1000, values, chats: [chat], servers: [{ key: 'wsl', name: 'Ubuntu-24.04' }] });
    const root = () => ui.render();
    const list = () => findUi(root(), node => node.key === 'status-chat-list');
    const toggle = () => findUi(root(), node => node.key === 'status-chats');
    await ui.advance(0);
    await ui.settle();
    assert.equal(toggle().pressed, true, 'enabled option stays enabled');
    assert.equal(toggle().expanded, true);
    assert.equal(list(), null, 'empty status list takes no space');
    assert.equal(root().nodes[1].key, 'tree', 'projects follow the header directly');
    chat.status = 'busy';
    chat.busy = true;
    ui.fireSessions(chat);
    assert.ok(list(), 'list appears as soon as a chat has status');
    assert.equal(root().nodes[1].key, 'status-chat-list');
    chat.busy = false;
    chat.status = 'idle';
    ui.fireSessions(chat);
    assert.equal(list(), null, 'list hides again when no chats have status');
    assert.equal(toggle().pressed, true);
    assert.equal(values.ordering.statusListOpen, true);
});

test('status navigation reveals a paginated chat and copies native session fields', async () => {
    const chats = Array.from({ length: 10 }, (_, i) => ({ id: 'chat-' + i, title: 'Chat ' + i,
        projectId: 'native-alpha', serverId: 'wsl', directory: '/test', updated: 100 - i,
        status: i === 9 ? 'unread' : 'idle' }));
    const values = { folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl', directory: '/test' }],
        assignments: Object.fromEntries(chats.map(chat => [address(chat), 'a'])),
        ordering: { smartCollapse: false, chats: 'manual' }, collapsed: { a: true, 'server:wsl': true } };
    const copied = [];
    const ui = createUi({ values, chats, now: 60000 });
    ui.services.System.CopyText = value => copied.push(value);
    findUi(ui.render(), node => node.key === 'status-chats').onPress();
    const summary = findUi(ui.render(), node => node.key === 'chat/summary/' + JSON.stringify(address(chats[9])));
    assert.equal(summary.nodes[1].nodes[0].value, 'wsl / Alpha');
    assert.equal(summary.nodes[1].nodes[1].value, 'now');
    summary.onPress();
    const tree = findUi(ui.render(), node => node.key === 'tree');
    assert.equal(values.collapsed.a, false);
    assert.equal(values.collapsed['server:wsl'], false);
    const index = tree.scrollToIndex;
    assert.equal(tree.rowKey(index), 'row/' + JSON.stringify(address(chats[9])));
    // Contract 1.22 virtual callbacks run outside the plugin render context.
    for (let i = 0; i < tree.count; i++) {
        assert.equal(findUi(tree.renderRow(i), node => node.kind === 'surface'), null,
            'ui.surface draws only while a plugin renders');
    }
    // Native virtual rows are constructed in a separate render callback. No
    // node handle may be retained or returned again on a subsequent callback.
    const firstRender = tree.renderRow(index);
    const secondRender = tree.renderRow(index);
    assert.notEqual(firstRender, secondRender);
    assert.notEqual(firstRender.nodes[0], secondRender.nodes[0]);
    const row = findUi(secondRender, node => node.key === 'chat/' + JSON.stringify(address(chats[9])));
    await row.onContextMenu({ x: 5, y: 5 });
    const copy = ui.menus.at(-1).items.find(item => item.id === 'copy');
    assert.deepEqual(copy.children.map(item => item.title), ['Session ID', 'Project ID', 'Session title']);
    for (const id of ['copy/session', 'copy/project', 'copy/title']) {
        ui.setMenu(id);
        await summary.onContextMenu({ x: 5, y: 5 });
    }
    assert.deepEqual(copied, ['chat-9', 'native-alpha', 'Chat 9']);
    const handle = findUi(secondRender, node => node.onDrag);
    assert.ok(handle, 'manual chat keeps a drag handle inside virtual rows');
    handle.onDrag({ phase: 'down', dx: 0, dy: 0 });
    handle.onDrag({ phase: 'move', dx: 0, dy: -9 * 28 - 8 });
    handle.onDrag({ phase: 'up', dx: 0, dy: -9 * 28 - 8 });
    const reordered = findUi(ui.render(), node => node.key === 'tree');
    assert.equal(reordered.rowKey(2), 'row/' + JSON.stringify(address(chats[9])));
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
    const rowTail = wrapper => wrapper.nodes[0].nodes[2].nodes[0];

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
    assert.equal(values.ordering.smartClosed, undefined, 'legacy full-collapse state is discarded');
    assert.ok(header().label.endsWith(strings['nav.expand']));
    assert.deepEqual(rows().map(rowTitle), [
        'Waiting task', 'Busy task', 'Selected idle', 'Unread task', 'Error task',
    ], 'manual collapse restores the original smart view');
    assert.equal(header().nodes.length, 1, 'visible status rows replace the duplicate project badge');

    // Toggling the native menu item resets manual expansion and collapse states.
    const pickSettings = async id => { ui.setMenu(id); await root().nodes[0].nodes[1].onPress(); };
    await pickSettings('smart-collapse');
    assert.equal(values.ordering.smartCollapse, false);
    assert.equal(srv().nodes[1].key, 'server-closed/wsl', 'disabling restores stored server collapse');
    assert.equal(serverToggle().onPress instanceof Function, true);
    await pickSettings(null);
    assert.equal(ui.menus.at(-1).items.some(item => item.id === 'active-chats'), false);
    await pickSettings('smart-collapse');
    assert.equal(values.ordering.smartCollapse, true);
    assert.deepEqual(values.ordering.smartExpanded, {}, 're-enabling collapses every project again');
    assert.equal(values.ordering.smartClosed, undefined);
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
    assert.equal(values.ordering.smartExpanded.a, undefined);
    assert.deepEqual(rows().map(rowTitle), [
        'Waiting task', 'Busy task', 'Idle 0', 'Unread task', 'Error task',
    ], 'manual collapse restores the smart view with the new selection');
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
    const header = () => group().nodes[0].nodes[0].nodes[1];
    const initialTitles = titles();
    header().onPress();
    header().onPress();
    assert.deepEqual(titles(), initialTitles, 'manual collapse restores recent chats too');
    const legacy = createUi({ values: { ...values, ordering: { ...values.ordering, smartClosed: { a: true } } },
        chats, now, routed: chats.find(chat => chat.id === 'selected') });
    const legacyGroup = legacy.render().nodes[1].nodes[0].nodes[1].nodes[0];
    assert.deepEqual(legacyGroup.nodes.filter(node => node.key && node.key.startsWith('row/'))
        .map(wrapper => wrapper.nodes[0].nodes[1].nodes[0].value).sort(), initialTitles,
    'legacy full-collapse flags no longer hide active chats');

    const pickSettings = async id => { ui.setMenu(id); await root().nodes[0].nodes[1].onPress(); };
    await pickSettings(null);
    const items = ui.menus.at(-1).items;
    assert.equal(items.find(item => item.id === 'smart-collapse').checked, true);
    assert.deepEqual(items[items.findIndex(item => item.id === 'smart-collapse') + 1],
        { kind: 'group', title: strings['nav.smartCollapseHelp'] });
    assert.deepEqual(items[items.findIndex(item => item.id === 'active-chats') + 1],
        { kind: 'group', title: strings['nav.activeChatsHelp'] });
    const hours = items.find(item => item.id === 'active-chats').children;
    assert.deepEqual(hours.map(item => [item.title, item.checked]), [
        [strings['nav.hours6'], false], [strings['nav.hours12'], false],
        [strings['nav.hours24'], true], [strings['nav.hours48'], false],
        [strings['nav.hours72'], false],
    ]);
    const expected = {
        6: ['Busy old', 'Recent 5', 'Selected old'],
        12: ['Busy old', 'Recent 5', 'Recent 8', 'Selected old'],
        24: ['Busy old', 'Recent 20', 'Recent 5', 'Recent 8', 'Selected old'],
        48: ['Busy old', 'Recent 20', 'Recent 40', 'Recent 5', 'Recent 8', 'Selected old'],
        72: ['Busy old', 'Recent 20', 'Recent 40', 'Recent 5', 'Recent 60', 'Recent 8', 'Selected old'],
    };
    for (const hours of [6, 12, 24, 48, 72]) {
        await pickSettings('hours/' + hours);
        assert.equal(values.ordering.smartRecentHours, hours);
        assert.deepEqual(titles(), expected[hours].sort());
    }
    assert.equal(catalog(memory(values), () => 'id').settings().smartRecentHours, 72);

    const projectOptions = () => group().nodes[0].nodes[0].nodes[2].nodes.find(node => node.key === 'project-sort/a');
    ui.setMenu('hours/6');
    await projectOptions().onPress();
    assert.deepEqual(titles(), expected[6].sort());
    assert.equal(values.ordering.smartRecentHours, 72);
    assert.equal(values.ordering.projectRecentHours.a, 6);
    await pickSettings('hours/48');
    assert.deepEqual(titles(), expected[6].sort(), 'project override survives global changes');
    ui.setMenu('hours/default');
    await projectOptions().onPress();
    assert.deepEqual(titles(), expected[48].sort());

    ui.setMenu('chats/manual');
    await projectOptions().onPress();
    const collapsedRow = group().nodes.find(node => node.key && node.key.startsWith('row/'));
    assert.ok(findUi(collapsedRow, node => node.onPointerDown), 'visible chats in a manually sorted collapsed project can be dragged');
    ui.setMenu('chats/updated');
    await projectOptions().onPress();
    assert.equal(findUi(group().nodes.find(node => node.key && node.key.startsWith('row/')), node => node.onPointerDown), null);

    await pickSettings('smart-collapse');
    await pickSettings(null);
    const switchedOff = ui.menus.at(-1).items;
    assert.equal(switchedOff.find(item => item.id === 'smart-collapse').checked, false);
    assert.equal(switchedOff.some(item => item.id === 'active-chats'), false);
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
    const pinControl = row => findUi(row, node => node.kind === 'iconButton' && node.icon === 'opencode-projects:pin');
    assert.equal(pinControl(wrapper), null);
    assert.equal(wrapper.nodes[0].nodes.at(-1).nodes[0].key, 'time');
    const tailWidth = wrapper.nodes[0].nodes.at(-1).w;
    wrapper.nodes[0].onHover({ entered: true });
    wrapper = wrappers().find(node => node.nodes[0].nodes[1].nodes[0].value === 'Pinned old');
    assert.ok(pinControl(wrapper));
    assert.equal(wrapper.nodes[0].nodes.at(-1).nodes[0].icon, 'opencode-projects:pin');
    assert.equal(wrapper.nodes[0].nodes.at(-1).w, tailWidth);
    ui.setMenu(null);
    await wrapper.nodes[0].onContextMenu({});
    let pinItem = ui.menus.at(-1).items.find(item => item.id === 'pin');
    assert.deepEqual([pinItem.title, pinItem.icon, pinItem.checked], [strings['nav.pin'], undefined, false]);
    pinControl(wrapper).onPress();
    assert.equal(values.pinned[address(chats[2])], true);

    header().onPress();
    assert.equal(values.ordering.smartExpanded.a, undefined);
    assert.deepEqual(titles(), ['Pinned old', 'Busy', 'Recent normal'],
        'manual collapse restores the smart view, including pins');
    wrapper = wrappers()[0];
    const pinIcon = pinControl(wrapper);
    assert.ok(pinIcon.pressed, 'pinned row uses the standard pin button');
    wrapper.nodes[0].onHover({ entered: false });
    wrapper = wrappers()[0];
    assert.equal(pinControl(wrapper), null);
    assert.equal(wrapper.nodes[0].nodes.at(-1).nodes[0].key, 'time');
    ui.setMenu(null);
    await wrapper.nodes[0].onContextMenu({});
    pinItem = ui.menus.at(-1).items.find(item => item.id === 'pin');
    assert.deepEqual([pinItem.title, pinItem.icon, pinItem.checked], [strings['nav.unpin'], undefined, true]);
    ui.setMenu('pin');
    await wrapper.nodes[0].onContextMenu({});
    assert.equal(values.pinned[address(chats[2])], undefined);
    assert.deepEqual(titles(), ['Busy', 'Recent normal'], 'old unpinned chat disappears from the smart view');

    ui.setMenu('smart-collapse');
    await root().nodes[0].nodes[1].onPress();
    await root().nodes[0].nodes[1].onPress();
    assert.deepEqual(values.ordering.smartExpanded, {}, 'toggling resets manual expansion');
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
    const rows = () => group().nodes
        .filter(node => node.key && node.key.startsWith('row/'))
        .map(wrapper => wrapper.nodes[0]);
    const lines = () => rows().map(row => row.nodes[1]);
    assert.deepEqual(lines().map(line => line.nodes[0].value), ['Moved later', 'Finished later']);
    await ui.advance(0);
    await ui.settle();
    assert.deepEqual(lines().map(line => line.nodes[0].value), ['Finished later', 'Moved later'],
        'completion time from time.idle wins over a later move timestamp');
    assert.deepEqual(rows().map(row => row.nodes[2].nodes[0].value), ['1h', '6h'],
        'displayed ages use the same completion timestamp');
});

test('idle server event refreshes unread marks without a prior observed busy state', async () => {
    const chat = { id: 'u', title: 'Completed', serverId: 'wsl', updated: 100, status: 'idle' };
    let idle = 100;
    let viewed = 100;
    let releaseSlowServer;
    const slowServer = new Promise(resolve => { releaseSlowServer = resolve; });
    const ui = createUi({ now: 1000, chats: [chat], servers: [{ key: 'wsl' }, { key: 'local' }],
        serverRequest: async (method, path, body, options) => options.server === 'local' ? slowServer :
            { ok: true, json: { data: [{ id: 'u', outcome: 'succeeded', time: { idle, viewed } }] } } });
    ui.advance(0);
    await ui.settle();
    assert.equal(boxes(ui.render(), 'accent').length, 0);
    idle = 200;
    ui.fireSessions(chat);
    ui.fireServerEvent({ type: 'session.status', serverId: 'wsl', data: { sessionID: 'u', status: { type: 'idle' } } });
    ui.advance(0);
    await ui.settle();
    assert.equal(boxes(ui.render(), 'accent').length, 1);
    assert.equal(findUi(ui.render(), node => node.key === 'time'), null);
    viewed = 200;
    ui.fireServerEvent({ type: 'session.viewed', serverId: 'wsl', data: { sessionID: 'u', idle } });
    await ui.settle();
    assert.equal(boxes(ui.render(), 'accent').length, 0);
    idle = 300;
    ui.fireServerEvent({ type: 'session.execution.succeeded', serverId: 'wsl', data: { sessionID: 'u' } });
    await ui.settle();
    assert.equal(boxes(ui.render(), 'accent').length, 1);
    releaseSlowServer({ ok: true, json: { data: [] } });
    await ui.settle();
    assert.equal(boxes(ui.render(), 'accent').length, 1, 'another server cannot overwrite this mark');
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

test('active subagents and live background jobs keep roots visible; stale jobs do not', async () => {
    const old = 1_000_000_000_000;
    const chat = { id: 'root', title: 'Orchestrator', serverId: 'wsl', directory: '/test', updated: 1, status: 'idle', busy: false };
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl', directory: '/test' }],
        assignments: { [address(chat)]: 'a' },
        ordering: { smartCollapse: true, statusListOpen: true },
        collapsed: {},
    };
    let active = {};
    let jobs = [{ id: 'held-subagent', kind: 'subagent', status: 'running', sessionID: 'root',
        childSessionID: 'child', agent: 'general', description: 'Deep review', time: { started: 10 } }];
    let shells = {};
    let sessions = [{ id: 'root', location: { directory: '/test' }, outcome: 'succeeded', time: { idle: 1, viewed: 1 } }];
    const ui = createUi({
        now: old, values, chats: [chat], servers: [{ key: 'wsl', name: 'Ubuntu-24.04' }],
        serverRequest: async (method, path, body, options) => {
            if (path === '/api/session/active') return { ok: true, json: { data: active } };
            if (path === '/api/experimental/job?status=running') return { ok: true, json: { data: jobs } };
            if (path.startsWith('/api/shell/')) {
                const shell = shells[decodeURIComponent(path.slice('/api/shell/'.length))];
                if (!shell) return { ok: false, status: 404, error: 'Shell command not found' };
                assert.equal(options.directory, '/test');
                return { ok: true, json: { data: shell } };
            }
            if (path.startsWith('/api/session?')) return { ok: true, json: { data: sessions } };
            return { ok: true };
        },
    });
    const rootRow = () => findUi(ui.render(), node =>
        node.key === 'row/' + JSON.stringify(address(chat)));
    const statusRows = () => {
        const list = findUi(ui.render(), node => node.key === 'status-chat-list');
        return list ? list.nodes.filter(node => node.key && node.key.startsWith('chat/summary/')) : [];
    };
    await ui.advance(0);
    await ui.settle();
    assert.equal(statusRows().length, 0, 'held subagent job alone does not keep the root working');
    assert.equal(rootRow(), null);

    active = { child: { type: 'running' } };
    sessions = [
        { id: 'root', parentID: undefined, location: { directory: '/test' }, outcome: 'succeeded', time: { idle: 1, viewed: 1 } },
        { id: 'child', parentID: 'root', location: { directory: '/test' }, outcome: 'succeeded', time: { idle: 2, viewed: 2 } },
    ];
    ui.fireServerEvent({ type: 'session.execution.started', serverId: 'wsl', data: { sessionID: 'child' } });
    await ui.settle();
    assert.equal(statusRows().length, 1, 'an active child session marks its root busy');
    assert.match(statusRows()[0].label, /Working/);
    assert.ok(rootRow(), 'root remains visible in its collapsed project while the subagent runs');

    active = {};
    ui.fireServerEvent({ type: 'session.execution.succeeded', serverId: 'wsl', data: { sessionID: 'child' } });
    await ui.settle();
    assert.equal(statusRows().length, 0);
    assert.equal(rootRow(), null);

    jobs = [{ id: 'sh_live', kind: 'shell', shellID: 'sh_live', status: 'running', sessionID: 'root', time: { started: 10 } }];
    shells = { sh_live: { id: 'sh_live', status: 'running' } };
    ui.fireServerEvent({ type: 'experimental.job.updated', serverId: 'wsl', data: { info: jobs[0] } });
    await ui.settle();
    assert.equal(statusRows().length, 1, 'a live background shell job marks its root busy');
    assert.match(statusRows()[0].label, /Working/);
    assert.ok(rootRow());

    shells = {};
    ui.fireServerEvent({ type: 'experimental.job.updated', serverId: 'wsl', data: { info: jobs[0] } });
    await ui.settle();
    assert.equal(statusRows().length, 0, 'a stale job whose shell is gone does not keep the root working');
    assert.equal(rootRow(), null);

    jobs = [{ id: 'sh_persistent', kind: 'shell', shellID: 'sh_persistent', persistent: true,
        status: 'running', sessionID: 'root', time: { started: 10 } }];
    shells = { sh_persistent: { id: 'sh_persistent', status: 'running' } };
    ui.fireServerEvent({ type: 'experimental.job.updated', serverId: 'wsl', data: { info: jobs[0] } });
    await ui.settle();
    assert.equal(statusRows().length, 0, 'persistent shells do not keep the root working');
    assert.equal(rootRow(), null);
});

test('plugin manifest targets contract 1.22', () => {
    const manifest = fs.readFileSync(__dirname + '/../plugin/plugin.toml', 'utf8');
    assert.match(manifest, /^contract = "1\.22"$/m);
    for (const store of ['folders', 'assignments', 'detached', 'dismissed'])
        assert.match(manifest, new RegExp('\\[\\[stores\\]\\]\\nname = "' + store + '"'));
});

test('native session menu, header picker and project badges stay in sync', async () => {
    const chats = [
        { id: 'one', title: 'One', serverId: 'wsl', directory: '/test', updated: 2, status: 'idle' },
        { id: 'two', title: 'Two', serverId: 'wsl', directory: '/test', updated: 1, status: 'idle' },
    ];
    const values = {
        folders: [{ id: 'a', name: 'Alpha', serverId: 'wsl' }],
        assignments: { [address(chats[0])]: 'a' },
        detached: { [address(chats[1])]: true },
        collapsed: {},
    };
    const ui = createUi({ values, chats, serverRequest: async (method, path) =>
        path === '/api/location' ? { ok: true, json: { directory: '/projects/beta' } } : { ok: true } });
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
    ui.setPrompt('/projects/beta');
    await ui.renderHeader({ sessionId: 'two' }).onPress();
    assert.ok(ui.selects.some(spec => spec.title === strings['nav.move'] + ' · Two'));
    assert.deepEqual(values.folders.at(-1), {
        id: 'test-id', name: 'beta', serverId: 'wsl', directory: '/projects/beta',
    });
    assert.equal(values.assignments[address(chats[1])], 'test-id');
    assert.deepEqual(ui.owners.at(-1), ['two', { badge: 'beta' }]);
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
            if (args[1] === '/api/location') return { ok: true, json: { directory: args[3].directory || '/work/gamma' } };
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

    // A legacy folder without a directory prompts for and remembers its own path.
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
        { server: 'wsl' },
    ]);
    assert.equal(values.assignments['wsl\0fresh'], 'c');
    assert.equal(ui.opened.at(-1).sessionId, 'fresh');
});

test('cross-server moves import history before archiving the original', async () => {
    const chat = { id: 'one', title: 'One', serverId: 'wsl', directory: '/source', status: 'idle' };
    const values = { folders: [
        { id: 'a', name: 'Same', serverId: 'wsl', directory: '/source' },
        { id: 'b', name: 'Same', serverId: 'local', directory: 'Билды' },
    ], assignments: { [address(chat)]: 'a' }, pinned: { [address(chat)]: true } };
    const transcript = { info: { id: 'one' }, messages: [{ id: 'message' }] };
    let failing = true;
    let active = true;
    const ui = createUi({ values, chats: [chat], confirmAnswer: true, selectAnswer: '1',
        promptAnswer: spec => spec.initial,
        servers: [{ key: 'wsl', name: 'WSL' }, { key: 'local', name: 'PC' }],
        serverRequest: async (method, path, body, options) => {
            if (path === '/api/location') {
                assert.equal(options.server, 'local');
                return { ok: true, json: { directory: options.directory || 'C:\\Users\\Fenrir' } };
            }
            if (path === '/api/session/active') return { ok: true, json: { data: active ? { one: { type: 'running' } } : {} } };
            if (path.endsWith('/inbox')) return { ok: true, json: { data: [] } };
            if (path.endsWith('/export')) return { ok: true, json: { data: transcript } };
            if (path.endsWith('/import')) return failing ? { ok: false, status: 409 } : { ok: true, json: { data: { id: 'one' } } };
            return { ok: true };
        } });
    const move = ui.menuItems.find(item => item.id === 'move-to-project');
    await move.run('one');
    assert.equal(ui.selects.find(spec => spec.title.startsWith(strings['nav.move'])).options[1].label, 'PC · Same');
    assert.equal(ui.requests.some(request => request[1].endsWith('/export')), false);
    active = false;
    await move.run('one');
    assert.equal(values.assignments['local\0one'], undefined);
    assert.equal(ui.requests.some(request => request[0] === 'PATCH'), false);
    failing = false;
    await move.run('one');
    assert.equal(values.assignments['local\0one'], 'b');
    assert.equal(values.pinned['local\0one'], true);
    assert.deepEqual(ui.requests.at(-2), ['POST', '/api/experimental/session/import',
        { ...transcript, location: { directory: 'C:\\Users\\Fenrir\\Same' } }, { server: 'local', timeout: 120 }]);
    assert.equal(values.folders[1].directory, 'C:\\Users\\Fenrir\\Same');
    assert.deepEqual(ui.requests.at(-1), ['PATCH', '/api/session/one', { archived: true }, { server: 'wsl', timeout: 60 }]);
    assert.equal(values.assignments[address(chat)], 'a', 'archived source retains its project for recovery');
    assert.deepEqual(ui.opened.at(-1), { server: 'local', sessionId: 'one', directory: 'C:\\Users\\Fenrir\\Same', focus: true });
    assert.ok(ui.toasts.some(toast => toast?.title === strings['nav.transferProgress'] && toast.persistent));
    assert.ok(ui.toasts.some(toast => Array.isArray(toast) && toast[0] === strings['nav.transferDone']));
    assert.equal(ui.toasts.at(-1), 'dismissed');
    const moved = findUi(ui.render(), node => node.key === 'chat/' + JSON.stringify('local\0one'));
    assert.ok(moved, 'imported chat appears before native session cache refreshes');
    assert.equal(findUi(ui.render(), node => node.key === 'chat/' + JSON.stringify(address(chat))), null);
});

test('new projects create or select a real folder before saving, on the owning server', async () => {
    const values = { folders: [], assignments: {} };
    const requests = [];
    const failures = [];
    let answer = '';
    let selection = null;
    let exists = false;
    let rejectWrite = false;
    let serial = 0;
    const shellCommands = [];
    let shell = null;
    const db = catalog(memory(values), () => 'project-id-' + (++serial));
    const actions = require('../plugin/actions');
    const services = {
        Dialog: { PromptAsync: async spec => typeof answer === 'function' ? answer(spec) : answer,
            SelectAsync: async spec => typeof selection === 'function' ? selection(spec) : selection },
        Menu: {}, Toast: { Error: (...args) => failures.push(args) },
        Server: {
            EncodeUri: encodeURIComponent,
            RequestAsync: async (method, path, body, options) => {
                requests.push([method, path, body, options]);
                assert.equal(options.server, 'ssh:remote');
                if (method === 'POST' && path === '/api/experimental/fs/write') {
                    // Desktop's Server.RequestAsync sends JSON and strips the
                    // octet-stream Content-Type, so the host returns HTTP 415.
                    return { ok: false, status: 415, error: 'Unsupported content-type: application/json' };
                }
                if (path === '/api/location') return { ok: true, json: { directory: options.directory || '/home/user/projects',
                    project: { id: 'native-demo', canonical: options.directory === '/home/user/other' ? '/home/user' : options.directory } } };
                if (method === 'POST' && path === '/api/shell') {
                    shellCommands.push(body.command);
                    const id = 'sh_' + shellCommands.length;
                    shell = { id, status: 'running', command: body.command };
                    return { ok: true, json: { location: { directory: '/home/user/projects' }, data: shell } };
                }
                if (path.startsWith('/api/shell/')) {
                    if (method === 'DELETE') return { ok: true };
                    const exit = rejectWrite ? 1 : 0;
                    if (exit === 0) exists = true;
                    return { ok: true, json: { location: { directory: '/home/user/projects' },
                        data: { ...shell, status: 'exited', exit } } };
                }
                if (method === 'GET') {
                    if (decodeURIComponent(path).endsWith('/home/user/projects')) return { ok: true, json: { data: [{ path: 'projects/Existing/', type: 'directory' }] } };
                    if (!exists) throw new Error('GET ' + path + ': Directory not found: /home/user/projects/Demo: http status: 404');
                    return { ok: true, status: 200 };
                }
                return { ok: false, status: 500 };
            },
        },
    };
    const menu = actions({ GetService: name => services[name] }, db, id => strings['nav.' + id]);
    selection = null;
    await menu.create('ssh:remote');
    assert.equal(values.folders.length, 0);
    selection = 'new-folder';
    answer = 'Demo';
    rejectWrite = true;
    await menu.create('ssh:remote');
    assert.equal(values.folders.length, 0);
    assert.equal(failures.length, 1);
    rejectWrite = false;
    await menu.create('ssh:remote');
    assert.deepEqual(values.folders, [{ id: 'project-id-1', name: 'Demo', serverId: 'ssh:remote', directory: '/home/user/projects/Demo', nativeId: 'native-demo' }]);
    assert.deepEqual(shellCommands, ["mkdir -p -- '/home/user/projects/Demo'", "mkdir -p -- '/home/user/projects/Demo'"]);
    assert.equal(requests.some(request => request[1] === '/api/experimental/fs/write'), false,
        'folder creation never uses the binary fs.write route through JSON Server.RequestAsync');
    assert.deepEqual(requests.at(-1), ['GET', '/api/location', undefined, { server: 'ssh:remote', directory: '/home/user/projects/Demo' }]);
    assert.equal(requests.filter(request => request[0] === 'DELETE' && request[1].startsWith('/api/shell/')).length, 2);
    const shellCount = shellCommands.length;
    selection = 'path';
    answer = '/home/user/other';
    await menu.create('ssh:remote');
    assert.equal(values.folders.at(-1).directory, '/home/user/other');
    assert.equal(values.folders.at(-1).nativeId, null, 'nested folders do not claim their enclosing repository ID');
    assert.equal(shellCommands.length, shellCount);
});

test('folder chooser uses the native local picker and browses remote directories before saving', async () => {
    const values = { folders: [], assignments: {} };
    let serial = 0;
    const db = catalog(memory(values), () => 'folder-' + (++serial));
    const selected = [];
    const failures = [];
    const requests = [];
    const services = {
        Workspace: { PickDirectoryAsync: async spec => { selected.push(spec.title); return 'C:\\Work\\Demo'; } },
        Dialog: { SelectAsync: async spec => {
            selected.push(spec.body);
            if (spec.body === '/home/user') {
                assert.equal(spec.options.some(option => option.label === 'notes.txt'), false);
                return spec.options.find(option => option.label === 'projects').value;
            }
            return 'use';
        } },
        Menu: {}, Toast: { Error: (...args) => failures.push(args) },
        Server: { EncodeUri: encodeURIComponent, RequestAsync: async (method, path, body, options) => {
            requests.push([method, path, options.server]);
            if (path === '/api/location') return { ok: true, json: { directory: options.directory || '/home/user' } };
            return { ok: true, json: { data: [{ path: 'projects/', type: 'directory' }, { path: 'notes.txt', type: 'file' }] } };
        } },
    };
    const menu = require('../plugin/actions')({ GetService: name => services[name] }, db, id => strings['nav.' + id]);
    await menu.create('local');
    await menu.create('ssh:remote');
    assert.deepEqual(selected, [strings['nav.directorySelect'], '/home/user', '/home/user/projects']);
    assert.deepEqual(values.folders.map(folder => [folder.name, folder.directory, folder.serverId]), [
        ['Demo', 'C:\\Work\\Demo', 'local'], ['projects', '/home/user/projects', 'ssh:remote'],
    ]);
    assert.equal(requests.some(request => request[0] === 'POST'), false);
    assert.deepEqual(failures, []);
});

test('new chats target the owning remote server even when another server is active', async () => {
    const values = { folders: [{ id: 'remote', name: 'Remote project', serverId: 'ssh:remote' }],
        ordering: { smartCollapse: false }, assignments: {}, collapsed: {} };
    const ui = createUi({ values, promptAnswer: '/work/remote', currentServer: 'local', servers: [{ key: 'local' }, { key: 'ssh:remote' }],
        serverRequest: async (method, path, body, options) => {
            if (path === '/api/location') {
                assert.equal(options.server, 'ssh:remote');
                return { ok: true, json: { directory: options.directory || '/work/remote' } };
            }
            if (method === 'POST' && path === '/api/session') {
                assert.deepEqual(options, { server: 'ssh:remote' });
                assert.deepEqual(body, { location: { directory: '/work/remote' } });
                return { ok: true, json: { data: { id: 'created' } } };
            }
            return { ok: true, json: { data: [] } };
        } });
    const plus = findUi(ui.render(), node => node.key === 'new-chat/remote');
    await plus.onPress();
    assert.equal(ui.errors.length, 0);
    assert.equal(values.assignments['ssh:remote\0created'], 'remote');
    assert.equal(values.folders[0].directory, '/work/remote');
    assert.deepEqual(ui.opened.at(-1), { server: 'ssh:remote', sessionId: 'created', directory: '/work/remote', focus: true });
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
