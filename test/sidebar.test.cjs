const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { catalog, address, inbox, modeFor } = require('../plugin/catalog');
const { shortAge } = require('../plugin/format');
const radar = require('../plugin/radar');
const strings = require('../plugin/locales/en.json');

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

test('English is primary and Russian covers the same keys', () => {
    const en = require('../plugin/locales/en.json');
    const ru = require('../plugin/locales/ru.json');
    assert.deepEqual(Object.keys(ru), Object.keys(en));
    for (const value of [...Object.values(en), ...Object.values(ru)])
        assert.ok(typeof value === 'string' && value.length > 0);
});

function signal() {
    let version = 0;
    const listeners = [];
    return { Connect: fn => listeners.push(fn), Version: () => version,
        Fire: (...args) => { version++; listeners.forEach(fn => fn(...args)); } };
}

function memory(values) {
    return { Value(key, fallback) {
        const Changed = signal();
        return { Changed, Get: () => values[key] ?? fallback, Set(v) { values[key] = v; Changed.Fire(); } };
    } };
}

test('one-time assignment preserves other servers, does not undo a later manual move', () => {
    const values = { folders: [{ id: 'one', name: 'One' }], assignments: { 'local\0xyz': 'one', 'wsl\0xyz': 'one' } };
    const db = catalog(memory(values), () => 'two');
    const seed = { id: 'xyz', serverId: 'wsl', name: 'Two' };
    db.initialize(seed);
    assert.deepEqual(values.assignments, { 'local\0xyz': 'one', 'wsl\0xyz': 'two' });
    db.place(address(seed), inbox);
    db.initialize(seed);
    assert.deepEqual(values.assignments, { 'local\0xyz': 'one' });
    assert.equal(values.folders.length, 2);
});

test('sidebar follows status, style, drags and server-specific actions', async () => {
    const chats = Array.from({ length: 11 }, (_, i) => ({ id: 'c'+i, title: 'Topic '+i,
        directory: '/test', serverId: 'wsl', updated: 100-i, status: 'idle' }));
    const values = { folders: [{id:'a', name:'Alpha'}], assignments: Object.fromEntries(chats.map(c=>[address(c),'a'])) };
    const requests = [];
    let slot, choice, confirm = false, lastMenu;
    let now = 0, nextTimer = 1;
    const timers = new Map();
    function setTimeoutStub(fn, ms = 0) {
        const id = nextTimer++;
        timers.set(id, { at: now + ms, fn });
        return id;
    }
    function clearTimeoutStub(id) { timers.delete(id); }
    function advance(ms) {
        now += ms;
        for (;;) {
            let next = null;
            for (const [id, entry] of timers) {
                if (entry.at <= now && (!next || entry.at < next.at)) next = { id, ...entry };
            }
            if (!next) break;
            timers.delete(next.id);
            next.fn();
        }
    }
    const services = {
        System: { Now: () => now }, App: { ReducedMotion: () => false },
        Store: memory(values), I18n: { T: k => { assert.ok(strings[k], k); return strings[k]; }, Changed: signal() },
        Sessions: { List: () => chats, Routed: () => chats[0], Changed: signal(), RoutedChanged: signal() },
        Menu: { OpenAsync: async spec => { lastMenu = spec; return choice; } },
        Dialog: { ConfirmAsync: async () => confirm },
        Server: { EncodeUri: encodeURIComponent, RequestAsync: async (...args) => { requests.push(args); return { ok: true }; } },
        Toast: { Error: (_, e) => assert.fail(e) },
    };
    const ctx = { GetService: n => services[n], CreateSignal: signal, AddSlot: s => { slot = s; }, AddCommand() {} };
    const ui = new Proxy({}, { get: (_, kind) => (a, b) => ['text', 'icon'].includes(kind)
        ? { kind, value: a, ...b } : { kind, ...a, nodes: b || [] } });
    const load = new Function('module','require','setTimeout','clearTimeout',fs.readFileSync(__dirname + '/../plugin/main.js','utf8'));
    load({}, k => k === '@opencode/plugin' ? { defineWindow: fn => fn(ctx) } : k === '@opencode/ui' ? ui :
        k === './local' ? null : require('../plugin/' + k), setTimeoutStub, clearTimeoutStub);
    const render = () => slot.render({ Handler: fn => fn });
    const group = () => render().nodes[1].nodes[0];
    const list = () => group().nodes[1];
    const row = i => list().renderRow(i).nodes[0];
    const title = i => row(i).nodes[1].nodes[0].nodes[0];
    const meta = i => row(i).nodes[1].nodes[1];
    const statusWrap = i => row(i).nodes[1].nodes[0].nodes.find(n => n.key && n.key.startsWith('status/'));
    const header = () => group().nodes[0].nodes[0].nodes[1];
    const boxes = (node, fill) => {
        const found = [];
        (function walk(n) {
            if (!n) return;
            if (n.kind === 'box' && (!fill || n.fill === fill)) found.push(n);
            for (const child of n.nodes || []) walk(child);
        })(node);
        return found;
    };
    assert.equal(list().h, 470);
    assert.equal(render().maxH, 520);
    assert.equal(render().nodes[1].maxH, 492);
    const sort = async id => { choice = id; await render().nodes[0].nodes[1].onPress(); };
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
    assert.equal(meta(0).nodes[0].value, 'wsl');
    assert.equal(meta(0).nodes[1].value, 'now');
    assert.equal(meta(0).nodes[1].tabular, true);
    assert.equal(meta(0).nodes[0].color, 'text-muted');
    assert.equal(meta(1).nodes[0].color, 'text-faint');
    chats[1].busy = true;
    for (const [status, marker] of [['busy', 'radar'], ['waiting-question', 'status-warning'], ['waiting-permission', 'status-warning'], ['error', 'status-danger']]) {
        const before = list().version;
        chats[1].status = status;
        services.Sessions.Changed.Fire();
        assert.ok(list().version > before);
        const wrap = statusWrap(1);
        const mark = wrap.nodes[0];
        if (status === 'busy') {
            assert.equal(mark.key, 'radar');
            const dots = boxes(mark, 'icon-weak');
            assert.equal(dots.length, 25);
            assert.ok(dots.every(dot => dot.opacity >= 0.2 && dot.opacity <= 1));
        } else {
            assert.equal(mark.fill, marker);
        }
        assert.equal(mark.help, strings['nav.' + status]);
    }
    header().onPress();
    assert.equal(group().nodes.length, 1);
    assert.equal(header().nodes.at(-1).fill, 'status-danger');
    header().onPress();
    function drag(from, to, edge, cancel = false) {
        const source = row(from).nodes[0].nodes.find(n => n.onPointerDown);
        const point = { x: 12, y: (to - from) * 47 + (edge === 'before' ? 8 : 38) };
        source.onPointerDown({ button: 'left', x: 12, y: 14 });
        source.onPointerMove(point);
        const marker = list().renderRow(to).nodes[1];
        assert.equal(marker.pin[edge === 'before' ? 'top' : 'bottom'], 0);
        assert.equal(marker.h, 2);
        source.onPointerUp(cancel ? { x: 12, y: -800 } : point);
        assert.equal(list().renderRow(to).nodes.length, 1);
    }
    drag(2, 0, 'before', true);
    assert.equal(title(0).value, 'Topic 0');
    drag(2, 0, 'before');
    assert.equal(title(0).value, 'Topic 2');
    drag(0, 2, 'after');
    list().onScroll({ y: 47 });
    drag(3, 1, 'before');
    assert.equal(title(1).value, 'Topic 3');
    drag(1, 3, 'after');
    list().onScroll({ y: 0 });
    await sort('projects/manual');
    values.folders.push({ id: 'b', name: 'Beta' }, { id: 'c', name: 'Gamma' });
    values.collapsed = { a: true, b: true, c: true };
    const folders = () => render().nodes[1].nodes;
    const folderHandle = index => folders()[index].nodes[0].nodes[0].nodes[0].nodes.find(n => n.onPointerDown);
    const start = index => {
        const handle = folderHandle(index);
        handle.onPointerDown({ button: 'left', x: 10, y: 12 });
        return handle;
    };
    const first = start(0);
    const preview = () => render().nodes.find(n => n.key === 'moving-project');
    first.onPointerMove({ x: 11, y: 13 });
    assert.equal(preview(), undefined);
    const shifts = () => folders().map(n => n.offset?.y || 0);
    const dimensions = () => folders().map(({ mt, mb, pt, pb, h, gap }) => [mt, mb, pt, pb, h, gap]);
    const initial = dimensions();
    let previous = 0;
    // Both sides of the same seam, including a few pixels of pointer jitter.
    for (const y of [52, 57, 58, 60, 57]) {
        first.onPointerMove({ x: 10, y });
        advance(20);
        assert.equal(preview().nodes[1].value, 'Alpha');
        assert.equal(preview().pin.top + preview().offset.y, 28 + y - 12);
        assert.deepEqual(dimensions(), initial, 'opening a gap must not resize the list');
        const [source, upper, lower] = shifts();
        assert.equal(source, 0);
        assert.ok(upper < 0 && lower > 0 && lower - upper > previous);
        previous = lower - upper;
        assert.ok(folders().every(n => n.nodes.length === 1));
    }
    first.onPointerUp({ x: 10, y: 57, cancelled: true });
    assert.equal(preview(), undefined);
    advance(40);
    assert.ok(shifts()[2] > 0 && shifts()[2] - shifts()[1] < previous);
    advance(200);
    assert.deepEqual(shifts(), [0, 0, 0]);
    assert.deepEqual(values.folders.map(p => p.id), ['a', 'b', 'c']);
    const last = start(2);
    last.onPointerMove({ x: 22, y: -30 });
    assert.deepEqual(preview().offset, { x: 12, y: -42 });
    advance(200);
    assert.ok(shifts()[1] > 0);
    assert.equal(shifts()[2], 0);
    last.onPointerUp({ x: 10, y: -30 });
    assert.equal(preview(), undefined);
    assert.deepEqual(values.folders.map(p => p.id), ['a', 'c', 'b']);
    advance(200);
    assert.deepEqual(shifts(), [0, 0, 0]);
    values.collapsed = {};
    // Folder context menu changes only its own chat sorting mode.
    const cFolder = folders()[1];
    assert.equal(cFolder.nodes[0].nodes[0].nodes[1].nodes[0].value, 'Gamma');
    choice = 'order/updated';
    await cFolder.nodes[0].nodes[0].onContextMenu({ x: 5, y: 5 });
    const sortSubmenu = lastMenu.items.find(item => item.id === 'sort');
    assert.equal(sortSubmenu.title, strings['nav.sortChats']);
    assert.deepEqual(sortSubmenu.children.map(item => [item.title, item.checked]), [
        [strings['nav.sort.manual'], true], [strings['nav.sort.updated'], false],
    ]);
    assert.equal(modeFor(values.ordering, 'c'), 'updated');
    assert.equal(modeFor(values.ordering, 'a'), 'manual');
    assert.equal(modeFor(values.ordering, 'b'), 'manual');
    choice = 'erase'; await row(1).onContextMenu({}); assert.equal(requests.length, 0);
    choice = 'archive'; await row(1).onContextMenu({});
    assert.deepEqual(requests[0], ['PATCH', '/api/session/c1', { archived: true }, { directory: '/test', server: 'wsl' }]);
    assert.equal(values.assignments[address(chats[1])], 'a');
    choice = 'erase'; confirm = true; await row(1).onContextMenu({});
    assert.equal(requests[1][0], 'DELETE'); assert.equal(Object.keys(values.assignments).length, 10);
    const opened = [];
    services.Tabs = { Open: spec => opened.push(spec) };
    services.Server.RequestAsync = async (...args) => {
        requests.push(args);
        return { ok: true, json: { data: { id: 'fresh' } } };
    };
    header().onPress();
    const plus = group().nodes[0].nodes[0].nodes[2];
    assert.equal(plus.revealOnHover, true);
    assert.equal(plus.nodes[0].icon, 'plus');
    await Promise.all([plus.nodes[0].onPress(), plus.nodes[0].onPress()]);
    assert.deepEqual(requests.slice(2), [['POST', '/api/session', { location: { directory: '/test' } }, { server: 'wsl', directory: '/test' }]]);
    assert.equal(values.assignments['wsl\0fresh'], 'a');
    assert.equal(values.ordering.lists.a[0], 'wsl\0fresh');
    assert.equal(values.collapsed.a, false);
    assert.deepEqual(opened, [{ server: 'wsl', sessionId: 'fresh' }]);
    assert.equal(render().mb, 10);
    render().nodes[0].nodes[0].onPress();
    assert.equal(render().mb, 10);
});

test('rows display server names and ages for chats from different servers', () => {
    const now = 1_000_000_000_000;
    const chats = [
        { id: 'w', title: 'Remote task', serverId: 'wsl', directory: '/remote', updated: now - 3 * 60000, status: 'idle' },
        { id: 'l', title: 'Local task', serverId: 'local', directory: '/local', updated: now - 2 * 3600000, status: 'idle' },
        { id: 'f', title: 'Failure', serverId: 'local', directory: '/local', updated: now - 60000, status: 'error' },
    ];
    const values = { folders: [{ id: 'a', name: 'Alpha' }], assignments: Object.fromEntries(chats.map(c => [address(c), 'a'])) };
    let slot;
    const services = {
        Store: memory(values), I18n: { T: k => strings[k], Changed: signal() },
        System: { Now: () => now }, App: { ReducedMotion: () => false },
        Sessions: { List: () => chats, Routed: () => null, Changed: signal(), RoutedChanged: signal() },
        Servers: { List: () => [{ key: 'wsl', name: 'Ubuntu-24.04' }, { key: 'local', name: 'This PC' }], Changed: signal() },
        Menu: { OpenAsync: async () => null }, Dialog: {}, Toast: { Error: () => {} },
        Server: { EncodeUri: encodeURIComponent, RequestAsync: async () => ({ ok: true, json: { data: [] } }) },
    };
    const ctx = { GetService: n => services[n], CreateSignal: signal, AddSlot: s => { slot = s; }, AddCommand() {} };
    const ui = new Proxy({}, { get: (_, kind) => (a, b) => ['text', 'icon'].includes(kind)
        ? { kind, value: a, ...b } : { kind, ...a, nodes: b || [] } });
    const load = new Function('module','require','setTimeout','clearTimeout',fs.readFileSync(__dirname + '/../plugin/main.js','utf8'));
    load({}, k => k === '@opencode/plugin' ? { defineWindow: fn => fn(ctx) } : k === '@opencode/ui' ? ui :
        k === './local' ? null : require('../plugin/' + k), () => 1, () => {});
    const rendered = slot.render({ Handler: fn => fn });
    const group = rendered.nodes[1].nodes[0];
    const cells = group.nodes.slice(1).map(wrapper => wrapper.nodes[0]);
    const second = cell => cell.nodes[1].nodes[1];
    const title = cell => cell.nodes[1].nodes[0].nodes[0].value;
    assert.equal(cells.length, 3);
    const rows = Object.fromEntries(cells.map(cell => [title(cell), cell]));
    assert.deepEqual(second(rows['Remote task']).nodes.map(n => [n.value, n.color]), [
        ['Ubuntu-24.04', 'text-faint'], ['3m', 'text-faint'],
    ]);
    assert.deepEqual(second(rows['Local task']).nodes.map(n => [n.value, n.color]), [
        ['This PC', 'text-faint'], ['2h', 'text-faint'],
    ]);
    assert.equal(second(rows['Failure']).nodes[0].value, 'This PC');
    assert.equal(second(rows['Failure']).nodes[1].value, '1m');
    const failure = rows['Failure'].nodes[1].nodes[0];
    assert.equal(failure.nodes[1].nodes[0].fill, 'status-danger');
});

test('per-folder sorting, updated ordering, drag rules and persistence', () => {
    const values = {};
    let id = 0;
    const open = () => catalog(memory(values), () => String(++id));
    const db = open();
    const a = db.save('A'), b = db.save('B');
    const chats = [{id:'x',updated:1},{id:'y',updated:2},{id:'z',updated:3},{id:'w',updated:4}];
    const [x,y,z,w] = chats.map(address);
    db.place(x,a); db.place(y,a); db.place(z,b); db.place(w,b);
    const groups = () => db.read(chats, null, 'Other');
    const ids = () => groups().map(g=>g.project.id);
    const rows = project => groups().find(g=>g.project.id===project).rows.map(r=>r.key);
    assert.deepEqual(ids(),[a,b]); // empty Unassigned is hidden
    assert.deepEqual(rows(a),[y,x]);
    assert.deepEqual(rows(b),[w,z]);
    db.sort('projects','updated',groups());
    assert.deepEqual(ids(),[b,a]);
    db.drop(groups(),'folder:'+b,a,null,'after');
    assert.deepEqual(ids(),[b,a]);
    db.sort('projects','manual',groups());
    assert.deepEqual(ids(),[a,b]);
    db.drop(groups(),'folder:'+a,b,null,'after');
    assert.deepEqual(ids(),[b,a]);
    db.drop(groups(),'folder:'+b,a,null,'after');
    assert.deepEqual(ids(),[a,b]);
    assert.equal(modeFor(db.settings(), a), 'updated');
    assert.equal(modeFor(db.settings(), b), 'updated');
    // Only A becomes manual; B keeps sorting by update time.
    db.sort('chats','manual',groups(),a);
    assert.equal(modeFor(db.settings(), a), 'manual');
    assert.equal(modeFor(db.settings(), b), 'updated');
    assert.deepEqual(rows(a),[y,x]);
    chats.find(c=>c.id==='x').updated = 5;
    assert.deepEqual(rows(a),[y,x]);
    chats.find(c=>c.id==='w').updated = 0;
    assert.deepEqual(rows(b),[z,w]);
    db.drop(groups(),'chat:'+x,a,y,'before');
    assert.deepEqual(rows(a),[x,y]);
    // A drag may move a chat into an automatically sorted folder.
    db.drop(groups(),'chat:'+y,b,null,'after');
    assert.deepEqual(rows(a),[x]);
    assert.deepEqual(rows(b),[z,y,w]);
    db.sort('chats','manual',groups(),b);
    db.drop(groups(),'chat:'+w,b,z,'before');
    assert.deepEqual(rows(b),[w,z,y]);
    const again = open();
    const reloaded = again.read(chats, null, 'Other');
    const reloadedRows = project => reloaded.find(g=>g.project.id===project).rows.map(r=>r.key);
    assert.equal(modeFor(again.settings(), a), 'manual');
    assert.equal(modeFor(again.settings(), b), 'manual');
    assert.deepEqual(reloadedRows(a),[x]);
    assert.deepEqual(reloadedRows(b),[w,z,y]);
    again.sort('chats','updated',groups());
    assert.equal(modeFor(again.settings(), a), 'updated');
    assert.equal(modeFor(again.settings(), b), 'updated');
    assert.deepEqual(rows(a),[x]);
    assert.deepEqual(rows(b),[z,y,w]);
    again.sort('chats','manual',groups());
    assert.equal(modeFor(again.settings(), a), 'manual');
    assert.equal(modeFor(again.settings(), b), 'manual');
    assert.deepEqual(rows(a),[x]);
    assert.deepEqual(rows(b),[z,y,w]);
    again.sort('chats','manual',groups(),inbox);
    assert.equal(modeFor(again.settings(), inbox), 'manual');
    again.sort('chats','updated',groups());
    assert.equal(modeFor(again.settings(), inbox), 'updated');
    db.place(x, inbox);
    assert.equal(groups().at(-1).project.id, inbox);
    db.place(x, a);
    assert.equal(groups().some(g => g.project.id === inbox), false);
});

test('unread chats use accent status except routed and higher-priority states', () => {
    const values = { folders: [{id:'a',name:'A'}], assignments: {} };
    const db = catalog(memory(values), () => 'new');
    const chats = [
        {id:'unread', title:'First commit', serverId:'wsl', updated:2, status:'idle'},
        {id:'active', title:'Active', serverId:'wsl', updated:1, status:'idle'},
        {id:'busy', title:'Busy', serverId:'wsl', updated:3, status:'busy', busy:true},
        {id:'failed', title:'Failed', serverId:'wsl', updated:4, status:'error'},
    ];
    const map = Object.fromEntries(chats.map(c => [address(c), 'a']));
    values.assignments = map;
    const marks = {
        [address(chats[0])]: 'unread',
        [address(chats[1])]: 'unread',
        [address(chats[2])]: 'unread',
        [address(chats[3])]: 'read',
    };
    const group = db.read(chats, chats[1], 'Other', marks)[0];
    const byId = Object.fromEntries(group.rows.map(row => [row.chat.id, row]));
    assert.equal(byId.unread.signal, 'unread');
    assert.equal(byId.unread.unread, true);
    assert.equal(byId.active.signal, 'idle');
    assert.equal(byId.active.unread, false);
    assert.equal(byId.active.active, true);
    assert.equal(byId.busy.signal, 'busy');
    assert.equal(byId.failed.signal, 'idle', 'viewed failure must clear');
    assert.equal(group.signal, 'unread');
    marks[address(chats[3])] = 'error';
    const failedUnread = db.read(chats, chats[1], 'Other', marks)[0];
    assert.equal(failedUnread.rows.find(row => row.chat.id === 'failed').signal, 'error');
    assert.equal(failedUnread.signal, 'error');
});

test('marks refresh paints unread and clears viewed errors and routed chat', async () => {
    const values = { folders: [{id:'a',name:'Alpha'}], assignments: {} };
    const chats = [
        {id:'u', title:'Completed', serverId:'wsl', directory:'/test', updated:4, status:'idle'},
        {id:'v', title:'Viewed', serverId:'wsl', directory:'/test', updated:3, status:'idle'},
        {id:'e', title:'Viewed failure', serverId:'wsl', directory:'/test', updated:2, status:'error'},
        {id:'f', title:'Unread failure', serverId:'wsl', directory:'/test', updated:1, status:'error'},
    ];
    values.assignments = Object.fromEntries(chats.map(c => [address(c), 'a']));
    let slot, routed = chats[1];
    const changed = signal(), routedChanged = signal();
    const requests = [];
    let nextTimer = 1;
    const timers = new Map();
    const api = {
        Store: memory(values), I18n: { T: k => { assert.ok(strings[k], k); return strings[k]; }, Changed: signal() },
        System: { Now: () => 0 }, App: { ReducedMotion: () => false },
        Sessions: { List: () => chats, Routed: () => routed, Changed: changed, RoutedChanged: routedChanged },
        Servers: { List: () => [{ key: 'wsl' }], Changed: signal() },
        Menu: { OpenAsync: async () => null }, Dialog: {}, Toast: { Error: () => {} },
        Server: {
            EncodeUri: encodeURIComponent,
            RequestAsync: async (...args) => {
                requests.push(args);
                return { ok: true, json: { data: [
                    { id: 'u', outcome: 'succeeded', time: { idle: 100, viewed: 50 } },
                    { id: 'v', outcome: 'succeeded', time: { idle: 50, viewed: 50 } },
                    { id: 'e', outcome: 'failed', time: { idle: 100, viewed: 100 } },
                    { id: 'f', outcome: 'failed', time: { idle: 200, viewed: 100 } },
                ] } };
            },
        },
    };
    const ctx = { GetService: n => api[n], CreateSignal: signal, AddSlot: s => { slot = s; }, AddCommand() {} };
    const ui = new Proxy({}, { get: (_, kind) => (a, b) => ['text','icon'].includes(kind)
        ? { kind, value: a, ...b } : { kind, ...a, nodes: b || [] } });
    const load = new Function('module','require','setTimeout','clearTimeout',fs.readFileSync(__dirname + '/../plugin/main.js','utf8'));
    load({}, k => k === '@opencode/plugin' ? { defineWindow: fn => fn(ctx) } : k === '@opencode/ui' ? ui :
        k === './local' ? null : require('../plugin/' + k),
        (fn, ms) => { const id = nextTimer++; timers.set(id, fn); return id; },
        id => timers.delete(id));
    async function flushTimers() {
        const list = [...timers.values()];
        timers.clear();
        for (const fn of list) fn();
        await new Promise(resolve => setImmediate(resolve));
        await new Promise(resolve => setImmediate(resolve));
    }
    const markers = fill => {
        const found = [];
        (function walk(node) {
            if (!node) return;
            if (node.kind === 'box' && node.fill === fill) found.push(node);
            for (const child of node.nodes || []) walk(child);
        })(slot.render({ Handler: fn => fn }));
        return found;
    };
    await flushTimers();
    assert.ok(requests.length >= 1);
    assert.equal(requests[0][0], 'GET');
    assert.match(requests[0][1], /\/api\/session\?archived=false&limit=1000$/);
    assert.equal(requests[0][3].server, 'wsl');
    const dots = markers('accent');
    assert.equal(dots.length, 1);
    assert.equal(dots[0].help, strings['nav.unread']);
    assert.equal(markers('status-danger').length, 1, 'only the unseen failure stays red');
    // The currently routed chat must stay clear even while server data is stale.
    routed = chats[0];
    routedChanged.Fire(chats[0]);
    await flushTimers();
    assert.equal(markers('accent').length, 0);
    assert.equal(markers('status-danger').length, 1);
    // Reading an unseen failure clears its red dot; the other unread reply returns.
    routed = chats[3];
    routedChanged.Fire(chats[3]);
    await flushTimers();
    assert.equal(markers('status-danger').length, 0);
    assert.equal(markers('accent').length, 1);
    // Finishing a previously busy chat refreshes the unread timestamps too.
    const before = requests.length;
    chats[1].busy = true;
    changed.Fire(chats[1]);
    chats[1].busy = false;
    changed.Fire(chats[1]);
    await flushTimers();
    assert.ok(requests.length > before);
});
