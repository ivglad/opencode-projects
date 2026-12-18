// Server identity is part of a chat's address, including when two servers share an ID.
function host(chat) {
    return chat.serverId && chat.serverId !== 'sidecar' ? chat.serverId : 'local';
}

function address(chat) {
    return [host(chat), chat.id].join('\0');
}

const inbox = '__unassigned';
const priority = { idle: 0, busy: 1, unread: 2, error: 3, 'waiting-question': 4, 'waiting-permission': 5 };

function activity(chat, mark) {
    // A viewed failure returns to idle; API 1.21 keeps terminal error status.
    if (!(chat.status === 'error' && mark === 'read') && priority[chat.status]) return chat.status;
    if (mark === 'error') return 'error';
    if (chat.busy) return 'busy';
    return mark === 'unread' ? 'unread' : 'idle';
}

function timestamp(row) {
    return row.chat.updated || row.chat.created || 0;
}

function modeFor(order, id) {
    return order.modes && order.modes[id] || order.chats || 'updated';
}

function sections(projects, links, collapsed, chats, current, inboxTitle, order, marks) {
    const groups = projects.concat([{ id: inbox, name: inboxTitle }]).map(project => ({
        project, rows: [], signal: 'idle', updated: 0,
        mode: modeFor(order, project.id),
        closed: project.id === inbox ? collapsed[inbox] !== false : !!collapsed[project.id],
    }));
    const index = Object.create(null);
    for (const group of groups) index[group.project.id] = group;
    const seen = Object.create(null);
    const selected = current && address(current);
    for (const chat of chats) {
        if (!chat || !chat.id || chat.parentId) continue;
        const key = address(chat);
        if (seen[key]) continue;
        seen[key] = true;
        const group = index[links[key]] || index[inbox];
        const isUnread = !(selected === key) && !!(marks && marks[key] === 'unread');
        const mark = selected === key ? 'read' : marks && marks[key];
        const signal = activity(chat, mark);
        if (priority[signal] > priority[group.signal]) group.signal = signal;
        const row = { chat, key, signal, unread: isUnread, active: selected === key };
        group.updated = Math.max(group.updated, timestamp(row));
        group.rows.push(row);
    }
    for (const group of groups) {
        const positions = Object.create(null);
        const saved = order.lists[group.project.id] || [];
        if (group.mode === 'manual') saved.forEach((key, i) => { positions[key] = i; });
        const rank = item => positions[item.key] == null ? saved.length : positions[item.key];
        group.rows.sort((a, b) => rank(a) - rank(b) || timestamp(b) - timestamp(a));
    }
    if (order.projects === 'updated') {
        const unassigned = groups.pop();
        groups.sort((a, b) => b.updated - a.updated);
        groups.push(unassigned);
    }
    const last = groups[groups.length - 1];
    if (last && last.project.id === inbox && last.rows.length === 0) groups.pop();
    return groups;
}

function catalog(store, uuid) {
    const projects = store.Value('folders', []);
    const membership = store.Value('assignments', {});
    const closed = store.Value('collapsed', {});
    const setup = store.Value('setup', '');
    const ordering = store.Value('ordering', {});
    function settings() {
        const value = ordering.Get() || {};
        return { projects: value.projects || 'manual', chats: value.chats || 'updated',
            modes: Object.assign({}, value.modes), lists: Object.assign({}, value.lists) };
    }
    const all = () => projects.Get() || [];
    const links = () => membership.Get() || {};

    function save(name, existing) {
        const id = existing || uuid();
        if (existing) projects.Set(all().map(item => item.id === id ? { id, name } : item));
        else projects.Set(all().concat([{ id, name }]));
        return id;
    }

    function place(key, id, first = false) {
        if (id !== inbox && !all().some(p => p.id === id)) return;
        const next = Object.assign({}, links());
        const previous = next[key] || inbox;
        if (previous !== id) {
            const order = settings();
            if (order.lists[previous]) order.lists[previous] = order.lists[previous].filter(item => item !== key);
            if (modeFor(order, id) === 'manual') {
                const list = (order.lists[id] || []).filter(item => item !== key);
                order.lists[id] = first ? [key].concat(list) : list.concat(key);
            }
            ordering.Set(order);
        }
        if (id === inbox) delete next[key];
        else next[key] = id;
        membership.Set(next);
    }

    function remove(id) {
        const order = settings();
        delete order.lists[id];
        ordering.Set(order);
        const next = Object.assign({}, links());
        for (const key of Object.keys(next)) if (next[key] === id) delete next[key];
        membership.Set(next);
        const flags = Object.assign({}, closed.Get());
        delete flags[id];
        closed.Set(flags);
        projects.Set(all().filter(item => item.id !== id));
    }

    function toggle(group) {
        const flags = Object.assign({}, closed.Get());
        flags[group.project.id] = !group.closed;
        closed.Set(flags);
    }

    function initialize(seed) {
        if (!seed || !seed.id || !seed.name) return;
        const stamp = JSON.stringify([address(seed), seed.name]);
        if (setup.Get() === stamp) return;
        const found = all().find(item => item.name === seed.name);
        place(address(seed), found ? found.id : save(seed.name));
        setup.Set(stamp);
    }

    function remember(order, groups) {
        for (const group of groups) {
            const id = group.project.id;
            const keys = group.rows.map(item => item.key);
            // A disconnected server may still have manually positioned chats.
            const visible = Object.create(null);
            for (const key of keys) visible[key] = true;
            const missing = (order.lists[id] || []).filter(key => !visible[key]);
            order.lists[id] = keys.concat(missing);
        }
    }

    function sort(kind, mode, groups, projectId) {
        const order = settings();
        if (kind === 'projects') {
            if (order.projects === mode) return;
            order.projects = mode;
            ordering.Set(order);
            return;
        }
        if (kind !== 'chats') return;
        if (projectId != null) {
            const group = groups.find(g => g.project.id === projectId);
            if (!group) return;
            if (mode === 'manual') remember(order, [group]);
            order.modes[projectId] = mode;
            ordering.Set(order);
            return;
        }
        order.chats = mode;
        order.modes = {};
        if (mode === 'manual') remember(order, groups);
        ordering.Set(order);
    }

    function drop(groups, payload, projectId, anchor, placement) {
        const target = groups.find(g => g.project.id === projectId);
        if (!target || typeof payload !== 'string') return;
        const order = settings();
        const after = placement === 'after' ? 1 : 0;
        if (payload.startsWith('folder:')) {
            if (order.projects !== 'manual') return;
            const source = payload.slice(7);
            if (source === projectId || source === inbox) return;
            const moving = all().find(p => p.id === source);
            if (!moving) return;
            const rest = groups.map(g => g.project).filter(p => p.id !== source && p.id !== inbox);
            const at = projectId === inbox ? rest.length : rest.findIndex(p => p.id === projectId) + after;
            rest.splice(at, 0, moving);
            projects.Set(rest);
            return;
        }
        if (!payload.startsWith('chat:')) return;
        const key = payload.slice(5);
        if (key === anchor || !groups.some(g => g.rows.some(item => item.key === key))) return;
        if (modeFor(order, projectId) !== 'manual') {
            if ((links()[key] || inbox) !== projectId) place(key, projectId);
            return;
        }
        remember(order, [target]);
        const list = order.lists[projectId].filter(item => item !== key);
        if (anchor && !list.includes(anchor)) return;
        const previous = links()[key] || inbox;
        if (previous !== projectId) {
            place(key, projectId);
            order.lists[previous] = (order.lists[previous] || []).filter(item => item !== key);
        }
        list.splice(anchor ? list.indexOf(anchor) + after : 0, 0, key);
        order.lists[projectId] = list;
        ordering.Set(order);
    }

    return { all, save, place, remove, toggle, initialize, sort, settings, drop,
        read: (chats, current, title, marks) => sections(all(), links(), closed.Get() || {}, chats, current, title, settings(), marks),
        watch: callback => {
            for (const value of [projects, membership, closed, ordering]) value.Changed.Connect(callback);
        },
    };
}

module.exports = { catalog, host, address, inbox, modeFor };
