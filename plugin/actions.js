const { host, inbox, address, normalize } = require('./catalog');

module.exports = function actions(ctx, data, text) {
    const dialogs = ctx.GetService('Dialog');
    const menus = ctx.GetService('Menu');
    const api = ctx.GetService('Server');
    const toast = ctx.GetService('Toast');
    const option = (id, title, icon) => (icon ? { id, title, icon } : { id, title });
    const divider = { kind: 'separator' };
    const choose = (event, label, items) => menus.OpenAsync({ label, x: event.x, y: event.y, items });

    async function prompt(title, initial, body) {
        const answer = await dialogs.PromptAsync({ title, initial, body, confirmLabel: text('save'), cancelLabel: text('cancel') });
        return answer && answer.trim();
    }

    async function confirm(title, body) {
        return dialogs.ConfirmAsync({ title, body, destructive: true,
            confirmLabel: text('delete'), cancelLabel: text('cancel') });
    }

    function defaultServer() {
        try {
            const active = ctx.GetService('Tabs').List().find(tab => tab.active);
            if (active && active.server) return normalize(active.server);
        } catch (_) { /* Optional tab service. */ }
        try {
            const current = ctx.GetService('Servers').Current();
            if (current) return normalize(current);
        } catch (_) { /* Optional servers service. */ }
        return 'local';
    }

    async function edit(project, serverKey) {
        const name = await prompt(text(project ? 'rename' : 'create'), project ? project.name : '');
        if (!name) return null;
        const owner = serverKey || (project && project.serverId) || defaultServer();
        return data.save(name, project && project.id, owner);
    }

    async function create(serverKey) {
        const owner = normalize(serverKey || defaultServer());
        data.openServer(owner);
        return edit(null, owner);
    }

    async function editDirectory(project) {
        const directory = await prompt(text('directory') + ' · ' + project.name, project.directory || '');
        if (!directory) return;
        data.setDirectory(project.id, directory);
    }

    async function ensureDirectory(project) {
        if (project && project.directory) return project.directory;
        if (!project) return null;
        try {
            const sessions = ctx.GetService('Sessions');
            const chats = sessions.List({ server: normalize(project.serverId || defaultServer()) }) || [];
            if (chats.length) data.learnDirectories(chats);
            const updated = data.all().find(item => item.id === project.id);
            if (updated && updated.directory) return updated.directory;
        } catch (_) { /* Fall back to asking for the directory. */ }
        const directory = await prompt(text('directory') + ' · ' + project.name, '', text('directoryNeeded'));
        if (!directory) return null;
        data.setDirectory(project.id, directory);
        return directory;
    }

    async function moveSession(chat, directory) {
        const scope = { server: host(chat), timeout: 30 };
        if (chat.directory) scope.directory = chat.directory;
        const reply = await api.RequestAsync('POST', '/api/session/' + api.EncodeUri(chat.id) + '/move',
            { directory, delivery: 'queue' }, scope);
        if (!reply || !reply.ok) throw new Error(reply && (reply.error || 'HTTP ' + reply.status) || text('failure'));
    }

    async function moveInto(chat, project) {
        const directory = await ensureDirectory(project);
        if (!directory) return false;
        await moveSession(chat, directory);
        return true;
    }

    async function chatSortMenu(group, servers, anchorKey) {
        const sortItems = ['manual', 'updated'].map(mode => ({
            id: 'order/' + mode, title: text('sort.' + mode), checked: group.mode === mode,
        }));
        const result = await menus.OpenAsync({
            anchorKey, label: text('sortChats') + ' · ' + group.project.name, items: sortItems,
        });
        if (result && result.startsWith('order/')) data.sort('chats', result.slice(6), servers, group);
    }

    async function projectMenu(event, group, servers) {
        const project = group.project;
        const sortItems = ['manual', 'updated'].map(mode => ({
            id: 'order/' + mode, title: text('sort.' + mode), checked: group.mode === mode,
        }));
        const items = [];
        if (project.id !== inbox) {
            items.push(option('edit', text('rename')));
            items.push({ id: 'directory', title: text('directory') + '…',
                detail: project.directory || undefined });
        }
        items.push(option('add', text('create')));
        items.push({ id: 'sort', title: text('sortChats'), children: sortItems });
        if (project.id !== inbox) items.push(divider, { id: 'remove', title: text('remove'), danger: true });
        const result = await choose(event, project.name, items);
        if (!result) return;
        if (result.startsWith('order/')) {
            data.sort('chats', result.slice(6), servers, group);
            return;
        }
        if (result === 'edit') await edit(project, group.serverKey);
        if (result === 'directory') await editDirectory(project);
        if (result === 'add') await edit(null, group.serverKey);
        if (result === 'remove' && await confirm(project.name, text('keepChats'))) {
            data.remove(project.id);
        }
    }

    function visit(chat) {
        ctx.GetService('Tabs').Open({ server: host(chat), sessionId: chat.id });
    }

    function serverName(key) {
        try {
            const listed = ctx.GetService('Servers');
            const target = normalize(key);
            const entry = listed && typeof listed.List === 'function'
                ? (listed.List() || []).find(server => server && normalize(server.key) === target) : null;
            return entry && (entry.name || entry.label) || target;
        } catch (_) {
            return normalize(key);
        }
    }

    function findChat(sessionId) {
        if (!sessionId) return null;
        let sessions;
        try { sessions = ctx.GetService('Sessions'); } catch (_) { return null; }
        if (!sessions) return null;
        const match = list => (list || []).find(chat => chat && chat.id === sessionId && !chat.parentId) || null;
        try {
            if (typeof sessions.List === 'function') {
                const all = match(sessions.List({ server: '*' }));
                if (all) return all;
                const current = match(sessions.List());
                if (current) return current;
            }
            if (typeof sessions.Get === 'function') return match([sessions.Get(sessionId)]);
        } catch (_) { /* Optional session lookup. */ }
        return null;
    }

    function canMoveChat(sessionId) {
        return !!findChat(sessionId) && typeof dialogs.SelectAsync === 'function';
    }

    function canDetachChat(sessionId) {
        const chat = findChat(sessionId);
        return !!chat && data.assigned(address(chat)) !== inbox;
    }

    function sessionProject(sessionId) {
        const chat = findChat(sessionId);
        if (!chat) return null;
        const projectId = data.assigned(address(chat));
        if (projectId === inbox) return { chat, project: null };
        return { chat, project: data.all().find(project => project.id === projectId) || null };
    }

    async function moveChat(sessionId) {
        const chat = findChat(sessionId);
        if (!chat || typeof dialogs.SelectAsync !== 'function') return;
        const server = host(chat);
        const choices = data.projectsFor(server).map(project => ({ id: project.id, label: project.name }));
        choices.push({ id: inbox, label: text('inbox') });
        choices.push({ id: 'new', label: text('create') + '…' });
        const picked = await dialogs.SelectAsync({
            title: text('move') + ' · ' + (chat.title || text('untitled')),
            options: choices.map((choice, index) => ({ value: String(index), label: choice.label })),
        });
        if (picked == null) return;
        const choice = choices[Number(picked)] || choices.find(item => item.id === picked);
        if (!choice) return;
        if (choice.id === 'new') {
            const created = await edit(null, server);
            if (!created) return;
            const project = data.all().find(item => item.id === created);
            const directory = await ensureDirectory(project);
            if (!directory) { data.remove(created); return; }
            try {
                await moveSession(chat, directory);
            } catch (error) {
                data.remove(created);
                throw error;
            }
            data.place(address(chat), created);
            return;
        }
        if (choice.id === inbox) {
            data.place(address(chat), inbox);
            return;
        }
        if (choice.id === data.assigned(address(chat))) return;
        const project = data.all().find(item => item.id === choice.id);
        if (!project || !await moveInto(chat, project)) return;
        data.place(address(chat), choice.id);
    }

    async function detachChat(sessionId) {
        const chat = findChat(sessionId);
        if (!chat) return;
        data.place(address(chat), inbox);
    }

    async function locationFor(group) {
        const owner = normalize(group.serverKey || group.project.serverId || defaultServer());
        const options = [];
        for (const { chat } of group.rows) {
            if (!chat.directory || host(chat) !== owner) continue;
            const directory = chat.directory;
            if (!options.some(entry => entry.directory === directory)) options.push({ server: owner, directory });
        }
        if (options.length === 1) return options[0];
        if (!options.length) {
            let initial = '';
            try {
                const active = ctx.GetService('Tabs').List().find(tab => tab.active);
                if (active && normalize(active.server) === owner && active.directory) initial = active.directory;
            } catch (_) { /* Optional active tab. */ }
            const directory = await prompt(text('directory') + ' · ' + serverName(owner), initial);
            return directory && { server: owner, directory };
        }
        const matches = options.filter(entry =>
            entry.directory.split(/[\\/]/).filter(Boolean).pop() === group.project.name);
        if (matches.length === 1) return matches[0];
        const selected = await dialogs.SelectAsync({
            title: text('directory') + ' · ' + group.project.name,
            options: options.map((entry, index) => ({
                value: String(index), label: entry.directory, description: serverName(entry.server),
            })),
        });
        return selected == null ? null : options[selected];
    }

    const creating = Object.create(null);
    async function newChat(group) {
        const id = group.project.id;
        const lock = group.scope || (group.serverKey + ':' + id);
        if (creating[lock]) return;
        creating[lock] = true;
        try {
            const scope = group.project.directory
                ? { server: normalize(group.serverKey || group.project.serverId || defaultServer()),
                    directory: group.project.directory }
                : await locationFor(group);
            if (!scope || !data.all().some(project => project.id === id)) return;
            data.setDirectory(id, scope.directory);
            const reply = await api.RequestAsync('POST', '/api/session', { location: { directory: scope.directory } }, scope);
            if (!reply.ok) throw new Error(reply.error || 'HTTP ' + reply.status);
            const session = reply.json && reply.json.data;
            if (!session || !session.id) throw new Error(text('createFailed'));
            const chat = { serverId: scope.server, id: session.id };
            data.place(address(chat), id, true);
            if (group.closed) data.toggle(group);
            visit(chat);
        } finally {
            delete creating[lock];
        }
    }

    async function remote(row, command) {
        const chat = row.chat;
        const scope = { directory: chat.directory, server: host(chat) };
        const id = api.EncodeUri(chat.id);
        const url = '/api/session/' + id;
        let reply;
        switch (command) {
            case 'title': {
                const title = await prompt(text('rename'), chat.title || '');
                if (!title || title === chat.title) return;
                reply = await api.RequestAsync('PATCH', url, { title }, scope);
                break;
            }
            case 'archive':
                reply = await api.RequestAsync('PATCH', url, { archived: true }, scope);
                break;
            case 'erase':
                if (!await confirm(chat.title || text('untitled'), text('permanent'))) return;
                reply = await api.RequestAsync('DELETE', url, undefined, scope);
                break;
            case 'export':
                reply = await api.RequestAsync('GET', '/api/experimental/session/' + id + '/export', undefined, scope);
                break;
            default: return;
        }
        if (!reply.ok) throw new Error(reply.error || 'HTTP ' + reply.status);
        if (command === 'erase') data.place(row.key, inbox);
        if (command === 'export') {
            if (!reply.json || !reply.json.data) throw new Error(text('invalid'));
            const json = JSON.stringify(reply.json.data, null, 2);
            await ctx.GetService('Workspace').SaveFileAsAsync(id + '.json', json);
        }
    }

    async function chatMenu(event, row, group) {
        const server = host(row.chat);
        const parent = group.project.id;
        const destinations = data.projectsFor(server)
            .map(project => ({ id: 'to/' + project.id, title: project.name, icon: 'folder', checked: project.id === parent }));
        destinations.push(divider, option('add', text('create'), 'plus'));
        const pinItem = { id: 'pin', title: text(row.pinned ? 'unpin' : 'pin'), icon: 'pin', checked: !!row.pinned };
        const items = [option('open', text('open')), option('title', text('rename')), option('export', text('export')),
            pinItem, divider, { id: 'move', title: text('move'), icon: 'folder', children: destinations }];
        if (parent !== inbox) items.push(option('detach', text('detach')));
        items.push(divider, option('archive', text('archive')), { id: 'erase', title: text('erase'), danger: true });
        const id = await choose(event, row.chat.title || text('untitled'), items);
        if (!id) return;
        if (id === 'open') return visit(row.chat);
        if (id === 'pin') return data.togglePin(row.key);
        if (id === 'detach') return data.place(row.key, inbox);
        if (id.startsWith('to/')) {
            const targetId = id.slice(3);
            if (targetId === parent) return;
            const project = data.all().find(item => item.id === targetId);
            if (!project || !await moveInto(row.chat, project)) return;
            data.place(row.key, targetId);
            return;
        }
        if (id === 'add') {
            const target = await edit(null, server);
            if (!target) return;
            const project = data.all().find(item => item.id === target);
            const directory = await ensureDirectory(project);
            if (!directory) { data.remove(target); return; }
            try {
                await moveSession(row.chat, directory);
            } catch (error) {
                data.remove(target);
                throw error;
            }
            data.place(row.key, target);
            return;
        }
        await remote(row, id);
    }

    async function drop(servers, payload, projectId, anchor, placement, serverKey) {
        if (!payload || !payload.startsWith('chat:')) {
            data.drop(servers, payload, projectId, anchor, placement, serverKey);
            return;
        }
        const key = payload.slice(5);
        const flat = (servers || []).flatMap(server => server.projects || []);
        let row = null;
        for (const group of flat) {
            row = (group.rows || []).find(item => item.key === key) || null;
            if (row) break;
        }
        if (!row) return;
        const current = data.assigned(key);
        if (projectId === inbox || projectId === current) {
            data.drop(servers, payload, projectId, anchor, placement, serverKey);
            return;
        }
        const project = data.all().find(item => item.id === projectId);
        if (!project) return;
        const chat = row.chat;
        if (normalize(project.serverId || serverKey) !== host(chat)) return;
        if (!await moveInto(chat, project)) return;
        data.drop(servers, payload, projectId, anchor, placement, serverKey);
    }

    function guard(task) {
        return async function () {
            try { await task.apply(null, arguments); }
            catch (error) { toast.Error(text('failure'), String(error)); }
        };
    }
    return {
        visit,
        canMoveChat,
        canDetachChat,
        sessionProject,
        create: guard(create),
        newChat: guard(newChat),
        moveChat: guard(moveChat),
        detachChat: guard(detachChat),
        projectMenu: guard(projectMenu),
        sortChats: guard(chatSortMenu),
        chatMenu: guard(chatMenu),
        drop: guard(drop),
    };
};
