// Server identity is part of a chat's address, including when two servers share an ID.
function normalize(key) {
    return key && key !== 'sidecar' ? key : 'local';
}

function host(chat) {
    return normalize(chat && chat.serverId);
}

function address(chat) {
    return [host(chat), chat.id].join('\0');
}

function hostOfKey(key) {
    const index = key.indexOf('\0');
    return normalize(index < 0 ? key : key.slice(0, index));
}

const inbox = '__unassigned';
const recentHoursOptions = [6, 12, 24, 48, 72];
const priority = { idle: 0, busy: 1, unread: 2, error: 3, 'waiting-question': 4, 'waiting-permission': 5 };

function inboxScope(serverKey) {
    return inbox + '\0' + normalize(serverKey);
}

function activity(chat, mark) {
    // A viewed failure returns to idle; API 1.21 keeps terminal error status.
    if (!(chat.status === 'error' && mark === 'read') && priority[chat.status]) return chat.status;
    if (mark === 'error') return 'error';
    if (chat.busy) return 'busy';
    return mark === 'unread' ? 'unread' : 'idle';
}

// Host Session.updated mirrors server time_updated, which advances at step
// completion as well as other session events (for example moves and renames).
// Prefer the server's last idle/completion timestamp when available; fall back
// to updated/created until the marks refresh receives it.
function timestamp(row) {
    return row.activity || row.chat.updated || row.chat.created || 0;
}

// A working chat changes continuously, while its persisted `updated` timestamp
// only advances on step boundaries. Treat it as the freshest row in Recent sort.
function working(row) {
    const signal = row.signal;
    return signal === 'busy' || signal === 'waiting-question' || signal === 'waiting-permission';
}

function recentOrder(a, b) {
    return Number(working(b)) - Number(working(a)) || timestamp(b) - timestamp(a);
}

function modeFor(order, scope) {
    return order.modes && order.modes[scope] || order.chats || 'updated';
}

function recentHoursFor(order, scope) {
    return order.projectRecentHours?.[scope] || order.smartRecentHours;
}

function cleanDirectory(directory) {
    return typeof directory === 'string' ? directory.trim() : '';
}

function storedDirectory(directory) {
    const clean = cleanDirectory(directory);
    if (!clean || clean === '/' || /^[a-z]:[\\/]$/i.test(clean)) return clean;
    return clean.replace(/[\\/]+$/, '');
}

function absoluteDirectory(directory) {
    return /^(?:\/|[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i.test(cleanDirectory(directory));
}

// Compare directories without trailing separators; Windows drive and UNC paths
// are case-insensitive, POSIX paths keep their case.
function directoryKey(directory) {
    const clean = cleanDirectory(directory);
    if (!clean) return '';
    const windows = /^[a-z]:[\\/]/i.test(clean) || clean.startsWith('\\\\');
    const slashes = (windows ? clean.replace(/\\/g, '/') : clean).replace(/\/+$/, '');
    return windows ? slashes.toLowerCase() : slashes || '/';
}

function directoryName(directory) {
    const clean = cleanDirectory(directory);
    if (!clean) return '';
    const parts = clean.replace(/\\/g, '/').replace(/\/+$/, '').split('/').filter(Boolean);
    return parts[parts.length - 1] || (clean === '/' ? 'root' : clean);
}

function directoryScopeKey(serverKey, directory) {
    return normalize(serverKey) + '\0' + directoryKey(directory);
}

function ownerOf(folder, links) {
    if (folder && folder.serverId) return normalize(folder.serverId);
    if (links) {
        for (const key of Object.keys(links)) {
            if (links[key] === folder.id) return hostOfKey(key);
        }
    }
    return 'local';
}

// Build the sidebar hierarchy: servers -> projects -> chats, plus a hidden-unless-used
// Unassigned group at the bottom of each server.
function sections(projects, links, collapsed, chats, current, inboxTitle, order, marks, listedServers, activityMap, pins, runningMap) {
    const servers = [];
    const serverMap = Object.create(null);
    const smart = order.smartCollapse === true;
    const opened = smart && order.smartExpanded || {};
    const smartServersClosed = smart && order.smartCollapsedServers || {};

    function addServer(key, name) {
        const serverKey = normalize(key);
        let node = serverMap[serverKey];
        if (!node) {
            node = {
                key: serverKey,
                name: name || serverKey,
                projects: [],
                signal: 'idle',
                active: false,
                updated: 0,
                closed: smart ? smartServersClosed[serverKey] === true : collapsed['server:' + serverKey] === true,
            };
            serverMap[serverKey] = node;
            servers.push(node);
        } else if (name && (node.name === serverKey || !node.name)) {
            node.name = name;
        }
        return node;
    }

    for (const server of listedServers || []) {
        if (server && server.key) addServer(server.key, server.name || server.label || server.key);
    }
    for (const chat of chats || []) {
        if (chat && chat.id && !chat.parentId) addServer(host(chat));
    }
    for (const project of projects || []) addServer(ownerOf(project, links));

    const projectGroups = Object.create(null);
    for (const project of projects || []) {
        const serverKey = ownerOf(project, links);
        const server = addServer(serverKey);
        const scope = project.id;
        const closed = smart ? !opened[scope] : !!collapsed[project.id];
        const group = {
            project: Object.assign({}, project, { serverId: serverKey }),
            serverKey,
            scope,
            rows: [],
            signal: 'idle',
            active: false,
            updated: 0,
            mode: modeFor(order, scope),
            closed,
        };
        projectGroups[project.id] = group;
        server.projects.push(group);
    }

    function ensureInbox(server) {
        const scope = inboxScope(server.key);
        if (!server.inboxGroup) {
            const closed = smart
                ? !opened[scope]
                : Object.prototype.hasOwnProperty.call(collapsed, scope)
                    ? !!collapsed[scope]
                    : collapsed[inbox] !== false;
            server.inboxGroup = {
                project: { id: inbox, name: inboxTitle, serverId: server.key },
                serverKey: server.key,
                scope,
                rows: [],
                signal: 'idle',
                active: false,
                updated: 0,
                mode: modeFor(order, scope),
                closed,
                inbox: true,
            };
        }
        return server.inboxGroup;
    }

    const seen = Object.create(null);
    const selected = current && address(current);
    for (const chat of chats || []) {
        if (!chat || !chat.id || chat.parentId) continue;
        const key = address(chat);
        if (seen[key]) continue;
        seen[key] = true;
        const server = addServer(host(chat));
        const assigned = links[key];
        const group = (assigned && projectGroups[assigned]) || ensureInbox(server);
        const target = group.serverKey === server.key ? group : ensureInbox(server);
        const isSelected = selected === key;
        const mark = isSelected ? 'read' : marks && marks[key];
        let signal = activity(chat, mark);
        // A root session can report idle after its main turn ends while a subagent
        // or background job is still working inside it. Keep it visibly busy.
        if (runningMap && runningMap[key] === true &&
            signal !== 'waiting-question' && signal !== 'waiting-permission') {
            signal = 'busy';
        }
        if (priority[signal] > priority[target.signal]) target.signal = signal;
        const override = activityMap && Object.prototype.hasOwnProperty.call(activityMap, key) ? activityMap[key] : null;
        const row = { chat, key, signal, unread: !isSelected && mark === 'unread', active: isSelected,
            pinned: !!(pins && pins[key]),
            activity: typeof override === 'number' && override > 0 ? override : null };
        if (working(row)) target.active = true;
        target.updated = Math.max(target.updated, timestamp(row));
        target.rows.push(row);
    }

    for (const group of Object.values(projectGroups)) {
        const positions = Object.create(null);
        const saved = order.lists[group.scope] || [];
        if (group.mode === 'manual') saved.forEach((key, index) => { positions[key] = index; });
        const rank = item => positions[item.key] == null ? saved.length : positions[item.key];
        group.rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || rank(a) - rank(b) || recentOrder(a, b));
    }

    for (const server of servers) {
        const regular = server.projects.slice();
        let inboxGroup = null;
        if (server.inboxGroup) {
            inboxGroup = server.inboxGroup;
            const positions = Object.create(null);
            const saved = order.lists[inboxGroup.scope] || [];
            if (inboxGroup.mode === 'manual') saved.forEach((key, index) => { positions[key] = index; });
            const rank = item => positions[item.key] == null ? saved.length : positions[item.key];
            inboxGroup.rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || rank(a) - rank(b) || recentOrder(a, b));
            if (!inboxGroup.rows.length) inboxGroup = null;
        }
        if (order.projects === 'updated') {
            regular.sort((a, b) => Number(b.active) - Number(a.active) || b.updated - a.updated);
        }
        const groups = regular.concat(inboxGroup ? [inboxGroup] : []);
        let signal = 'idle';
        let active = false;
        let updated = 0;
        for (const group of groups) {
            if (priority[group.signal] > priority[signal]) signal = group.signal;
            if (group.active) active = true;
            updated = Math.max(updated, group.updated);
        }
        server.projects = groups;
        server.signal = signal;
        server.active = active;
        server.updated = updated;
    }

    const indexed = servers.map((node, index) => ({ node, index }));
    if (order.servers === 'updated') {
        indexed.sort((a, b) => Number(b.node.active) - Number(a.node.active) ||
            b.node.updated - a.node.updated || a.index - b.index);
    } else if (Array.isArray(order.serverOrder) && order.serverOrder.length) {
        const positions = Object.create(null);
        order.serverOrder.forEach((key, index) => { positions[key] = index; });
        const rank = node => positions[node.key] == null ? Infinity : positions[node.key];
        indexed.sort((a, b) => {
            const ra = rank(a.node);
            const rb = rank(b.node);
            if (ra !== rb) return ra - rb;
            return a.index - b.index;
        });
    }
    return indexed.map(entry => entry.node);
}

function flatten(tree) {
    const groups = [];
    for (const item of tree || []) {
        if (item && Array.isArray(item.projects)) {
            for (const group of item.projects) groups.push(group);
        } else if (item && item.project) {
            groups.push(item);
        }
    }
    return groups;
}

function catalog(store, uuid) {
    const projects = store.Value('folders', []);
    const membership = store.Value('assignments', {});
    const closed = store.Value('collapsed', {});
    const setup = store.Value('setup', '');
    const ordering = store.Value('ordering', {});
    const pinnedStore = store.Value('pinned', {});
    const detached = store.Value('detached', {});
    const dismissed = store.Value('dismissed', {});
    function settings() {
        const value = ordering.Get() || {};
        return {
            servers: value.servers || 'manual',
            serverOrder: Array.isArray(value.serverOrder) ? value.serverOrder.slice() : [],
            projects: value.projects || 'manual',
            chats: value.chats || 'updated',
            modes: Object.assign({}, value.modes),
            lists: Object.assign({}, value.lists),
            smartCollapse: value.smartCollapse !== false,
            statusListOpen: value.statusListOpen === true,
            smartExpanded: Object.assign({}, value.smartExpanded),
            smartCollapsedServers: Object.assign({}, value.smartCollapsedServers),
            projectRecentHours: Object.fromEntries(Object.entries(value.projectRecentHours || {})
                .filter(([, hours]) => recentHoursOptions.includes(hours))),
            smartRecentHours: recentHoursOptions.includes(Number(value.smartRecentHours))
                ? Number(value.smartRecentHours) : 24,
        };
    }
    const all = () => projects.Get() || [];
    const links = () => membership.Get() || {};
    const assigned = key => links()[key] || inbox;

    // One-time ownership migration: legacy projects had no server. A folder with
    // chats from several servers is split so every project belongs to one server.
    function migrate(defaultServer) {
        const current = all();
        if (!current.some(folder => !folder.serverId)) return;
        const currentLinks = links();
        const nextLinks = Object.assign({}, currentLinks);
        const order = settings();
        let linksChanged = false;
        let orderChanged = false;
        const nextFolders = [];
        for (const folder of current) {
            if (folder.serverId) {
                nextFolders.push(folder);
                continue;
            }
            const hosts = [];
            for (const key of Object.keys(currentLinks)) {
                if (currentLinks[key] !== folder.id) continue;
                const serverKey = hostOfKey(key);
                if (!hosts.includes(serverKey)) hosts.push(serverKey);
            }
            const owner = hosts[0] || normalize(defaultServer);
            nextFolders.push(Object.assign({}, folder, { serverId: owner }));
            for (const extra of hosts.slice(1)) {
                const cloneId = uuid();
                nextFolders.push(Object.assign({}, folder, { id: cloneId, serverId: extra }));
                for (const key of Object.keys(currentLinks)) {
                    if (currentLinks[key] === folder.id && hostOfKey(key) === extra) {
                        nextLinks[key] = cloneId;
                        linksChanged = true;
                    }
                }
                if (order.lists[folder.id]) {
                    const moved = order.lists[folder.id].filter(key => hostOfKey(key) === extra);
                    const rest = order.lists[folder.id].filter(key => hostOfKey(key) !== extra);
                    if (moved.length) {
                        order.lists[cloneId] = moved;
                        order.lists[folder.id] = rest;
                        orderChanged = true;
                    }
                }
                if (order.modes[folder.id]) {
                    order.modes[cloneId] = order.modes[folder.id];
                    orderChanged = true;
                }
            }
        }
        projects.Set(nextFolders);
        if (linksChanged) membership.Set(nextLinks);
        if (orderChanged) ordering.Set(order);
    }

    function restoreDirectory(server, directory) {
        const scope = directoryScopeKey(server, directory);
        const next = Object.assign({}, dismissed.Get() || {});
        let changed = false;
        for (const key of Object.keys(next)) {
            if (key !== scope && next[key] !== scope) continue;
            delete next[key];
            changed = true;
        }
        if (changed) dismissed.Set(next);
    }

    function save(name, existing, serverId, directory, nativeId) {
        const id = existing || uuid();
        if (existing) {
            projects.Set(all().map(item => item.id === id ? Object.assign({}, item, { name }) : item));
        } else {
            const project = { id, name, serverId: normalize(serverId) };
            if (directory) {
                project.directory = directory;
                if (nativeId !== undefined) project.nativeId = nativeId;
                restoreDirectory(project.serverId, directory);
            }
            projects.Set(all().concat([project]));
        }
        return id;
    }

    function projectsFor(serverKey) {
        const key = normalize(serverKey);
        const currentLinks = links();
        return all().filter(project => ownerOf(project, currentLinks) === key);
    }

    function setDirectory(id, directory, nativeId) {
        const current = all();
        const target = current.find(project => project.id === id);
        if (!target) return;
        const nextValue = typeof directory === 'string' ? directory.trim() : '';
        if ((target.directory || '') === nextValue && (nativeId === undefined || nativeId === target.nativeId)) return;
        if (nextValue) restoreDirectory(ownerOf(target, links()), nextValue);
        projects.Set(current.map(project => {
            if (project.id !== id) return project;
            const next = Object.assign({}, project);
            if (nativeId !== undefined) next.nativeId = nativeId;
            else if (target.directory !== nextValue) delete next.nativeId;
            if (nextValue) next.directory = nextValue;
            else delete next.directory;
            return next;
        }));
    }

    // Bind legacy folders to a real project directory: use the clear majority
    // of assigned chat directories, or a unique directory matching the name.
    function learnDirectories(chats) {
        const current = all();
        if (!current.some(project => !project.directory)) return;
        const currentLinks = links();
        const byProject = Object.create(null);
        for (const chat of chats || []) {
            if (!chat || !chat.id || chat.parentId || !chat.directory) continue;
            const projectId = currentLinks[address(chat)];
            if (!projectId || projectId === inbox) continue;
            const project = current.find(item => item.id === projectId);
            if (!project || project.directory || ownerOf(project, currentLinks) !== host(chat)) continue;
            if (!byProject[projectId]) byProject[projectId] = new Map();
            const counts = byProject[projectId];
            counts.set(chat.directory, (counts.get(chat.directory) || 0) + 1);
        }
        const tail = value => String(value || '').trim().replace(/[\\/]+$/, '').split(/[\\/]/).pop().toLowerCase();
        function choose(project, counts) {
            if (!counts || !counts.size) return null;
            const entries = [...counts.entries()].sort((a, b) => b[1] - a[1]);
            if (entries.length === 1) return entries[0][0];
            const total = entries.reduce((sum, entry) => sum + entry[1], 0);
            if (entries[0][1] > total / 2) return entries[0][0];
            const name = tail(project.name);
            const matching = entries.filter(entry => tail(entry[0]) === name);
            return matching.length === 1 ? matching[0][0] : null;
        }
        let changed = false;
        const next = current.map(project => {
            if (project.directory) return project;
            const directory = choose(project, byProject[project.id]);
            if (!directory) return project;
            changed = true;
            return Object.assign({}, project, { directory });
        });
        if (changed) projects.Set(next);
    }

    function reconcile(chats) {
        learnDirectories(chats);
        const folders = all().slice();
        const currentLinks = links();
        const nextLinks = Object.assign({}, currentLinks);
        const detachedKeys = detached.Get() || {};
        const dismissedKeys = dismissed.Get() || {};
        const groups = new Map();
        for (const chat of chats || []) {
            if (!chat?.id || chat.parentId || !absoluteDirectory(chat.directory)) continue;
            const server = host(chat);
            const nativeId = chat.projectId && chat.projectId !== 'global' ? chat.projectId : null;
            const scope = directoryScopeKey(server, chat.directory);
            const key = nativeId ? server + '\0native\0' + nativeId : scope;
            if (!groups.has(key)) groups.set(key, { server, nativeId, chats: [] });
            groups.get(key).chats.push(chat);
        }
        let foldersChanged = false;
        let linksChanged = false;
        for (const { server, nativeId, chats: members } of groups.values()) {
            const missing = members.filter(chat => {
                const key = address(chat);
                return !detachedKeys[key] && !folders.some(folder =>
                    folder.id === currentLinks[key] && ownerOf(folder, currentLinks) === server);
            });
            if (!missing.length) continue;
            const directories = new Map();
            for (const chat of members) {
                const key = directoryKey(chat.directory);
                const entry = directories.get(key) || { directory: storedDirectory(chat.directory), count: 0 };
                entry.count++;
                directories.set(key, entry);
            }
            const candidates = folders.filter(folder => ownerOf(folder, currentLinks) === server &&
                ((nativeId && folder.nativeId === nativeId) ||
                    directories.has(directoryKey(folder.directory))));
            const suppressed = (nativeId && dismissedKeys[server + '\0native\0' + nativeId]) ||
                [...directories.values()].some(entry => dismissedKeys[directoryScopeKey(server, entry.directory)]);
            if (suppressed) continue;
            const nativeMatches = nativeId ? candidates.filter(folder => folder.nativeId === nativeId) : [];
            let target = nativeMatches.length === 1 ? nativeMatches[0] :
                !nativeMatches.length && candidates.length === 1 && candidates[0].nativeId === undefined
                    ? candidates[0] : null;
            if (!candidates.length) {
                const representative = [...directories.values()].sort((a, b) => b.count - a.count)[0].directory;
                const base = directoryName(representative) || 'Project';
                const used = new Set(folders.filter(folder => ownerOf(folder, currentLinks) === server)
                    .map(folder => folder.name.toLowerCase()));
                let name = base;
                let suffix = 2;
                while (used.has(name.toLowerCase())) name = base + ' ' + suffix++;
                target = { id: uuid(), name, serverId: server, directory: representative };
                if (nativeId) target.nativeId = nativeId;
                folders.push(target);
                foldersChanged = true;
            } else if (target && nativeId && target.nativeId === undefined) {
                // Remember an unambiguous directory match for later worktree sessions.
                const updated = Object.assign({}, target, { nativeId });
                folders[folders.indexOf(target)] = updated;
                target = updated;
                foldersChanged = true;
            }
            for (const chat of missing) {
                const exact = candidates.filter(folder => directoryKey(folder.directory) === directoryKey(chat.directory));
                const destination = exact.length === 1 ? exact[0] : exact.length ? null : target;
                if (!destination) continue;
                nextLinks[address(chat)] = destination.id;
                linksChanged = true;
            }
        }
        if (foldersChanged) projects.Set(folders);
        if (linksChanged) membership.Set(nextLinks);
    }

    function place(key, id, first = false) {
        const target = id === inbox ? null : all().find(project => project.id === id);
        if (id !== inbox && !target) return;
        if (target && ownerOf(target, links()) !== hostOfKey(key)) return;
        const next = Object.assign({}, links());
        const nextDetached = Object.assign({}, detached.Get() || {});
        const previous = next[key] || inbox;
        if (previous !== id) {
            const hostKey = hostOfKey(key);
            const order = settings();
            const previousScope = previous === inbox ? inboxScope(hostKey) : previous;
            const targetScope = id === inbox ? inboxScope(hostKey) : id;
            if (order.lists[previousScope]) {
                order.lists[previousScope] = order.lists[previousScope].filter(item => item !== key);
            }
            if (modeFor(order, targetScope) === 'manual') {
                const list = (order.lists[targetScope] || []).filter(item => item !== key);
                order.lists[targetScope] = first ? [key].concat(list) : list.concat(key);
            }
            ordering.Set(order);
        }
        if (id === inbox) {
            delete next[key];
            if (!nextDetached[key]) {
                nextDetached[key] = true;
                detached.Set(nextDetached);
            }
        } else {
            next[key] = id;
            if (nextDetached[key]) {
                delete nextDetached[key];
                detached.Set(nextDetached);
            }
        }
        membership.Set(next);
    }

    function remove(id) {
        const target = all().find(project => project.id === id);
        const currentLinks = links();
        const next = Object.assign({}, currentLinks);
        const nextDetached = Object.assign({}, detached.Get() || {});
        const nextDismissed = Object.assign({}, dismissed.Get() || {});
        let detachedChanged = false;
        let dismissedChanged = false;
        if (target && absoluteDirectory(target.directory)) {
            const scope = directoryScopeKey(ownerOf(target, currentLinks), target.directory);
            if (!nextDismissed[scope]) {
                nextDismissed[scope] = true;
                dismissedChanged = true;
            }
        }
        if (target?.nativeId) {
            const scope = ownerOf(target, currentLinks) + '\0native\0' + target.nativeId;
            nextDismissed[scope] = directoryScopeKey(ownerOf(target, currentLinks), target.directory);
            dismissedChanged = true;
        }
        for (const key of Object.keys(next)) {
            if (next[key] !== id) continue;
            delete next[key];
            if (!nextDetached[key]) {
                nextDetached[key] = true;
                detachedChanged = true;
            }
        }
        const order = settings();
        delete order.lists[id];
        if (order.modes) delete order.modes[id];
        if (order.smartExpanded) delete order.smartExpanded[id];
        delete order.projectRecentHours[id];
        ordering.Set(order);
        if (detachedChanged) detached.Set(nextDetached);
        if (dismissedChanged) dismissed.Set(nextDismissed);
        membership.Set(next);
        const flags = Object.assign({}, closed.Get());
        delete flags[id];
        closed.Set(flags);
        projects.Set(all().filter(item => item.id !== id));
    }

    function toggle(group) {
        const key = group.scope || group.project.id;
        const order = settings();
        if (order.smartCollapse) {
            const expanded = Object.assign({}, order.smartExpanded);
            if (group.closed) {
                expanded[key] = true;
            } else {
                delete expanded[key];
            }
            order.smartExpanded = expanded;
            ordering.Set(order);
            return;
        }
        const flags = Object.assign({}, closed.Get());
        flags[key] = !group.closed;
        closed.Set(flags);
    }

    function toggleServer(server) {
        const order = settings();
        if (order.smartCollapse) {
            const flags = Object.assign({}, order.smartCollapsedServers);
            if (server.closed) delete flags[server.key];
            else flags[server.key] = true;
            order.smartCollapsedServers = flags;
            ordering.Set(order);
            return;
        }
        const key = 'server:' + server.key;
        const flags = Object.assign({}, closed.Get());
        flags[key] = !server.closed;
        closed.Set(flags);
    }

    function openServer(serverKey) {
        const key = normalize(serverKey);
        const order = settings();
        if (order.smartCollapse) {
            if (!order.smartCollapsedServers[key]) return;
            const flags = Object.assign({}, order.smartCollapsedServers);
            delete flags[key];
            order.smartCollapsedServers = flags;
            ordering.Set(order);
            return;
        }
        const flags = Object.assign({}, closed.Get());
        if (flags['server:' + key] === false) return;
        flags['server:' + key] = false;
        closed.Set(flags);
    }

    function setSmartCollapse(enabled) {
        const order = settings();
        const next = !!enabled;
        if (order.smartCollapse === next) return;
        order.smartCollapse = next;
        if (next) {
            order.smartExpanded = {};
            order.smartCollapsedServers = {};
        }
        ordering.Set(order);
    }

    function setStatusListOpen(enabled) {
        const order = settings();
        if (order.statusListOpen === enabled) return;
        order.statusListOpen = enabled;
        ordering.Set(order);
    }

    function setRecentHours(hours, scope) {
        const next = Number(hours);
        const order = settings();
        if (scope != null && hours == null) {
            delete order.projectRecentHours[scope];
        } else if (!recentHoursOptions.includes(next)) return;
        else if (scope != null) order.projectRecentHours[scope] = next;
        else {
            if (order.smartRecentHours === next) return;
            order.smartRecentHours = next;
        }
        ordering.Set(order);
    }

    function togglePin(key) {
        if (!key) return;
        const next = Object.assign({}, pinnedStore.Get() || {});
        if (next[key]) delete next[key];
        else next[key] = true;
        pinnedStore.Set(next);
    }

    function initialize(seed) {
        if (!seed || !seed.id || !seed.name) return;
        const stamp = JSON.stringify([address(seed), seed.name]);
        if (setup.Get() === stamp) return;
        const serverKey = host(seed);
        const found = all().find(item => item.name === seed.name && ownerOf(item, links()) === serverKey);
        place(address(seed), found ? found.id : save(seed.name, null, serverKey));
        setup.Set(stamp);
    }

    function remember(order, groups) {
        for (const group of groups) {
            const scope = group.scope || group.project.id;
            const keys = group.rows.map(item => item.key);
            const visible = Object.create(null);
            for (const key of keys) visible[key] = true;
            const missing = (order.lists[scope] || []).filter(key => !visible[key]);
            order.lists[scope] = keys.concat(missing);
        }
    }

    function sort(kind, mode, groups, target) {
        const order = settings();
        if (kind === 'servers') {
            if (mode === 'manual' && !order.serverOrder.length && Array.isArray(groups)) {
                const keys = groups.map(item => item && item.key).filter(Boolean);
                if (keys.length) order.serverOrder = keys;
            }
            order.servers = mode;
            ordering.Set(order);
            return;
        }
        if (kind === 'projects') {
            if (order.projects === mode) return;
            order.projects = mode;
            ordering.Set(order);
            return;
        }
        if (kind !== 'chats') return;
        const flat = flatten(groups);
        let group = null;
        if (target && typeof target === 'object') group = target;
        else if (target != null) group = flat.find(item => item.scope === target || item.project.id === target);
        if (group) {
            const scope = group.scope || group.project.id;
            if (mode === 'manual') remember(order, [group]);
            order.modes[scope] = mode;
            ordering.Set(order);
            return;
        }
        order.chats = mode;
        order.modes = {};
        if (mode === 'manual') remember(order, flat);
        ordering.Set(order);
    }

    function moveServer(orderKeys, source, target, placement) {
        if (!Array.isArray(orderKeys) || source === target) return;
        const list = orderKeys.slice();
        const from = list.indexOf(source);
        if (from < 0) return;
        list.splice(from, 1);
        const at = list.indexOf(target);
        if (at < 0) list.push(source);
        else list.splice(at + (placement === 'after' ? 1 : 0), 0, source);
        const order = settings();
        order.servers = 'manual';
        order.serverOrder = list;
        ordering.Set(order);
    }

    function drop(groups, payload, projectId, anchor, placement, serverKey) {
        const flat = flatten(groups);
        let target = null;
        if (serverKey) target = flat.find(group => group.serverKey === serverKey && group.project.id === projectId);
        if (!target) target = flat.find(group => group.project.id === projectId);
        if (!target || typeof payload !== 'string') return;
        const order = settings();
        const after = placement === 'after' ? 1 : 0;

        if (payload.startsWith('folder:')) {
            if (order.projects !== 'manual') return;
            const source = payload.slice(7);
            if (source === projectId || source === inbox) return;
            const moving = all().find(project => project.id === source);
            if (!moving) return;
            const currentLinks = links();
            const sourceServer = ownerOf(moving, currentLinks);
            const targetServer = target.serverKey || serverKey;
            if (targetServer && targetServer !== sourceServer) return;
            const targetProject = projectId === inbox ? null : all().find(project => project.id === projectId);
            if (projectId !== inbox && (!targetProject || ownerOf(targetProject, currentLinks) !== sourceServer)) return;
            const current = all();
            const serverFolders = current.filter(project => ownerOf(project, currentLinks) === sourceServer && project.id !== source);
            if (projectId === inbox) {
                serverFolders.push(moving);
            } else {
                const at = serverFolders.findIndex(project => project.id === projectId);
                if (at < 0) return;
                serverFolders.splice(at + after, 0, moving);
            }
            const positions = [];
            current.forEach((project, index) => {
                if (ownerOf(project, currentLinks) === sourceServer) positions.push(index);
            });
            const next = current.slice();
            positions.forEach((position, index) => { next[position] = serverFolders[index]; });
            projects.Set(next);
            return;
        }

        if (!payload.startsWith('chat:')) return;
        const key = payload.slice(5);
        const source = flat.find(group => group.rows.some(item => item.key === key));
        if (key === anchor || !source || modeFor(order, source.scope) !== 'manual') return;
        const chatServer = hostOfKey(key);
        if ((target.serverKey && target.serverKey !== chatServer) || (serverKey && serverKey !== chatServer)) return;
        const targetId = target.project.id;
        if (targetId !== inbox) {
            const folder = all().find(project => project.id === targetId);
            if (!folder || ownerOf(folder, links()) !== chatServer) return;
        }
        const scope = target.scope || (targetId === inbox ? inboxScope(chatServer) : targetId);
        if (modeFor(order, scope) !== 'manual') return;
        remember(order, [target]);
        const list = (order.lists[scope] || []).filter(item => item !== key);
        if (anchor && !list.includes(anchor)) return;
        const previous = assigned(key);
        if (previous !== targetId) {
            place(key, targetId);
            const previousScope = previous === inbox ? inboxScope(chatServer) : previous;
            order.lists[previousScope] = (order.lists[previousScope] || []).filter(item => item !== key);
        }
        list.splice(anchor ? list.indexOf(anchor) + after : 0, 0, key);
        order.lists[scope] = list;
        ordering.Set(order);
    }

    return {
        all,
        assigned,
        save,
        projectsFor,
        setDirectory,
        learnDirectories,
        reconcile,
        place,
        remove,
        toggle,
        toggleServer,
        openServer,
        setSmartCollapse,
        setStatusListOpen,
        setRecentHours,
        togglePin,
        isPinned: key => !!(pinnedStore.Get() || {})[key],
        initialize,
        migrate,
        sort,
        moveServer,
        settings,
        drop,
        read: (chats, current, title, marks, servers, activityMap, runningMap) =>
            sections(all(), links(), closed.Get() || {}, chats, current, title, settings(), marks, servers,
                activityMap, pinnedStore.Get() || {}, runningMap),
        watch: callback => {
            for (const value of [projects, membership, closed, ordering, pinnedStore]) value.Changed.Connect(callback);
        },
    };
}

module.exports = { catalog, host, address, inbox, modeFor, recentHoursFor, normalize };
