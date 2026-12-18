const { host, inbox, address } = require('./catalog');

module.exports = function actions(ctx, data, text) {
    const dialogs = ctx.GetService('Dialog');
    const menus = ctx.GetService('Menu');
    const api = ctx.GetService('Server');
    const toast = ctx.GetService('Toast');
    const option = (id, title) => ({ id, title });
    const divider = { kind: 'separator' };
    const choose = (event, label, items) => menus.OpenAsync({ label, x: event.x, y: event.y, items });

    async function prompt(title, initial) {
        const answer = await dialogs.PromptAsync({ title, initial, confirmLabel: text('save'), cancelLabel: text('cancel') });
        return answer && answer.trim();
    }

    async function confirm(title, body) {
        return dialogs.ConfirmAsync({ title, body, destructive: true,
            confirmLabel: text('delete'), cancelLabel: text('cancel') });
    }

    async function edit(project) {
        const name = await prompt(text(project ? 'rename' : 'create'), project ? project.name : '');
        if (name) return data.save(name, project && project.id);
    }

    async function projectMenu(event, group, groups) {
        const project = group.project;
        const sortItems = ['manual', 'updated'].map(mode => ({
            id: 'order/' + mode, title: text('sort.' + mode), checked: group.mode === mode,
        }));
        const items = [];
        if (project.id !== inbox) items.push(option('edit', text('rename')), option('add', text('create')));
        items.push({ id: 'sort', title: text('sortChats'), children: sortItems });
        if (project.id !== inbox) items.push(divider, { id: 'remove', title: text('remove'), danger: true });
        const result = await choose(event, project.name, items);
        if (!result) return;
        if (result.startsWith('order/')) {
            data.sort('chats', result.slice(6), groups, project.id);
            return;
        }
        if (result === 'edit') await edit(project);
        if (result === 'add') await edit();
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
            const entry = listed && typeof listed.List === 'function'
                ? (listed.List() || []).find(server => server && server.key === key) : null;
            return entry && entry.name || key;
        } catch (_) {
            return key;
        }
    }

    async function locationFor(group) {
        const options = [];
        for (const { chat } of group.rows) {
            if (!chat.directory) continue;
            const server = host(chat);
            const directory = chat.directory;
            if (!options.some(o => o.server === server && o.directory === directory)) options.push({ server, directory });
        }
        if (options.length === 1) return options[0];
        if (!options.length) {
            const active = ctx.GetService('Tabs').List().find(tab => tab.active);
            const server = active && active.server || ctx.GetService('Servers').Current();
            if (!server) throw new Error(text('noServer'));
            const directory = await prompt(text('directory') + ' · ' + serverName(server), active && active.directory || '');
            return directory && { server, directory };
        }
        const matches = options.filter(o => o.directory.split(/[\\/]/).filter(Boolean).pop() === group.project.name);
        if (matches.length === 1) return matches[0];
        const selected = await dialogs.SelectAsync({ title: text('directory') + ' · ' + group.project.name,
            options: options.map((o, i) => ({ value: String(i), label: o.directory, description: serverName(o.server) })) });
        return selected == null ? null : options[selected];
    }

    const creating = Object.create(null);
    async function newChat(group) {
        const id = group.project.id;
        if (creating[id]) return;
        creating[id] = true;
        try {
            const scope = await locationFor(group);
            if (!scope || !data.all().some(p => p.id === id)) return;
            const reply = await api.RequestAsync('POST', '/api/session', { location: { directory: scope.directory } }, scope);
            if (!reply.ok) throw new Error(reply.error || 'HTTP ' + reply.status);
            const session = reply.json && reply.json.data;
            if (!session || !session.id) throw new Error(text('createFailed'));
            const chat = { serverId: scope.server, id: session.id };
            data.place(address(chat), id, true);
            if (group.closed) data.toggle(group);
            visit(chat);
        } finally {
            delete creating[id];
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

    async function chatMenu(event, row, parent) {
        const destinations = data.all().map(p => ({ id: 'to/' + p.id, title: p.name, checked: p.id === parent }));
        destinations.push(divider, option('add', text('create')));
        const items = [option('open', text('open')), option('title', text('rename')), option('export', text('export')),
            divider, { id: 'move', title: text('move'), children: destinations }];
        if (parent !== inbox) items.push(option('detach', text('detach')));
        items.push(divider, option('archive', text('archive')), { id: 'erase', title: text('erase'), danger: true });
        const id = await choose(event, row.chat.title || text('untitled'), items);
        if (!id) return;
        if (id === 'open') return visit(row.chat);
        if (id === 'detach') return data.place(row.key, inbox);
        if (id.startsWith('to/')) return data.place(row.key, id.slice(3));
        if (id === 'add') {
            const target = await edit();
            if (target) data.place(row.key, target);
            return;
        }
        await remote(row, id);
    }

    function guard(task) {
        return async function () {
            try { await task.apply(null, arguments); }
            catch (error) { toast.Error(text('failure'), String(error)); }
        };
    }
    return { visit, create: guard(() => edit()), newChat: guard(newChat), projectMenu: guard(projectMenu), chatMenu: guard(chatMenu) };
};
