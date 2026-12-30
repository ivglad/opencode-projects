const { host, inbox, address, normalize, modeFor } = require('./catalog');

module.exports = function actions(ctx, data, text, transferred) {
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
        const owner = normalize(serverKey || project?.serverId || defaultServer());
        if (project) {
            const name = await prompt(text('rename'), project.name);
            return name ? data.save(name, project.id, owner) : null;
        }
        const location = await projectDirectory(null, owner);
        if (!location) return null;
        const name = directoryName(location.directory) || location.directory;
        return data.save(name, null, owner, location.directory, location.nativeId);
    }

    async function create(serverKey) {
        const owner = normalize(serverKey || defaultServer());
        data.openServer(owner);
        return edit(null, owner);
    }

    async function editDirectory(project) {
        const directory = await chooseDirectory(normalize(project.serverId || defaultServer()), project.directory, project.name);
        if (!directory) return;
        const location = await prepareDirectory(directory, normalize(project.serverId || defaultServer()));
        data.setDirectory(project.id, location.directory, location.nativeId);
    }

    function absoluteDirectory(directory) {
        return typeof directory === 'string' && /^(?:\/|[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i.test(directory);
    }

    async function askDirectory(name, initial, body) {
        const directory = await prompt(text('directory') + ' · ' + name, initial || '', body || text('directoryAbsolute'));
        if (directory && !absoluteDirectory(directory)) throw new Error(text('directoryAbsolute'));
        return directory;
    }

    async function ensureDirectory(project) {
        if (project && absoluteDirectory(project.directory)) return project.directory;
        if (!project) return null;
        const server = normalize(project.serverId || defaultServer());
        try {
            const sessions = ctx.GetService('Sessions');
            const chats = sessions.List({ server }) || [];
            if (chats.length) data.learnDirectories(chats);
            const updated = data.all().find(item => item.id === project.id);
            if (updated && absoluteDirectory(updated.directory)) return updated.directory;
        } catch (_) { /* Fall back to the server's default location. */ }
        const location = await projectDirectory(project.name, server);
        if (!location) return null;
        data.setDirectory(project.id, location.directory, location.nativeId);
        return location.directory;
    }

    function windowsPath(path) {
        return /^[a-z]:[\\/]|^\\\\/i.test(path);
    }

    function directoryName(path, windows = windowsPath(path)) {
        return path.replace(windows ? /[\\/]+$/ : /\/+$/, '').split(windows ? /[\\/]/ : '/').pop();
    }

    function childDirectory(parent, name) {
        const separator = windowsPath(parent) ? '\\' : '/';
        return parent.replace(windowsPath(parent) ? /[\\/]+$/ : /\/+$/, '') + separator + name;
    }

    function parentDirectory(path) {
        const windows = windowsPath(path);
        const normalized = windows ? path.replace(/\\/g, '/') : path;
        const root = windows ? (normalized.match(/^(?:[a-z]:\/|\/\/[^/]+\/[^/]+\/?)/i)?.[0] || '') : '/';
        const clean = normalized.replace(/\/+$/, '');
        if (clean.length <= root.replace(/\/+$/, '').length) return null;
        const parent = clean.slice(0, clean.lastIndexOf('/') + 1);
        return windows ? parent.replace(/\//g, '\\') : parent;
    }

    async function listDirectory(directory, server) {
        try {
            return await api.RequestAsync('GET', '/api/fs/list?path=' + api.EncodeUri(directory), undefined, { server });
        } catch (error) {
            // Stable rejects HTTP errors instead of returning ServerResponse.
            if (error?.status === 404 || /http status:\s*404\s*$/i.test(String(error))) return { ok: false, status: 404 };
            throw error;
        }
    }

    async function chooseDirectory(server, initial, name) {
        const workspace = ctx.GetService('Workspace');
        if (server === 'local' && typeof workspace?.PickDirectoryAsync === 'function') {
            return workspace.PickDirectoryAsync({ title: text('directorySelect') });
        }
        let current = absoluteDirectory(initial) ? initial : await defaultDirectory(server);
        // A remote server's filesystem is not accessible to the OS picker.
        // Use the host's searchable selection dialog to browse it directly.
        while (true) {
            const reply = await listDirectory(current, server);
            if (!reply?.ok) {
                if (reply?.status === 404) return askDirectory(name || text('create'), current, text('directoryCreate'));
                throw new Error(reply?.error || text('directoryCreateFailed'));
            }
            const entries = Array.isArray(reply.json?.data) ? reply.json.data : [];
            const directories = entries.filter(entry => entry.type === 'directory' && typeof entry.path === 'string')
                .map(entry => directoryName(entry.path, windowsPath(current))).filter(Boolean).sort((a, b) => a.localeCompare(b));
            const parent = parentDirectory(current);
            const options = [
                { value: 'use', label: text('directoryUse'), description: current },
                { value: 'new-folder', label: text('directoryNew') },
                { value: 'path', label: text('directoryPath') },
            ];
            if (parent) options.push({ value: 'up', label: '..', description: parent });
            directories.forEach((folder, index) => options.push({ value: 'folder/' + index, label: folder }));
            const selected = await dialogs.SelectAsync({ title: text('directorySelect'), body: current,
                placeholder: text('directorySearch'), options });
            if (selected == null) return null;
            if (selected === 'use') return current;
            if (selected === 'path') return askDirectory(name || text('create'), name ? childDirectory(current, name) : current, text('directoryCreate'));
            if (selected === 'new-folder') {
                const component = await prompt(text('directoryNew'), name || '');
                if (!component) return null;
                if (component === '.' || component === '..' || /[\\/\x00-\x1f]/.test(component) ||
                    (windowsPath(current) && /[<>:"|?*]|[. ]$/.test(component))) throw new Error(text('directoryNameInvalid'));
                return childDirectory(current, component);
            }
            if (selected === 'up' && parent) current = parent;
            else if (selected.startsWith('folder/')) {
                const folder = directories[Number(selected.slice(7))];
                if (!folder) return null;
                current = childDirectory(current, folder);
            } else return null;
        }
    }

    function shellQuote(value) {
        return "'" + String(value).replace(/'/g, "'\\''") + "'";
    }

    function directoryCommand(directory) {
        if (!windowsPath(directory)) return 'mkdir -p -- ' + shellQuote(directory);
        const escaped = String(directory).replace(/'/g, "''");
        return 'powershell -NoProfile -NonInteractive -Command "New-Item -ItemType Directory -Force -LiteralPath \'' +
            escaped + '\' | Out-Null"';
    }

    // Server.RequestAsync always sends JSON and strips Content-Type on POST,
    // so binary /api/experimental/fs/write is unavailable to plugins. The shell
    // route accepts JSON and creates the missing folder on the owning server.
    async function createDirectoryWithShell(directory, server) {
        const started = await api.RequestAsync('POST', '/api/shell', { command: directoryCommand(directory) }, { server });
        if (!started?.ok) throw new Error(started?.error || text('directoryCreateFailed'));
        const info = started.json?.data || started.json;
        if (!info?.id) throw new Error(text('directoryCreateFailed'));
        const path = '/api/shell/' + api.EncodeUri(info.id);
        let status = info;
        const deadline = Date.now() + 10000;
        try {
            while (status.status === 'running' && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 40));
                const reply = await api.RequestAsync('GET', path, undefined, { server });
                if (!reply?.ok) throw new Error(reply?.error || text('directoryCreateFailed'));
                status = reply.json?.data || reply.json || status;
            }
            return status.status === 'exited' && status.exit === 0;
        } finally {
            try { await api.RequestAsync('DELETE', path, undefined, { server }); } catch (_) { /* Best-effort cleanup. */ }
        }
    }

    async function createDirectory(directory, server) {
        if (windowsPath(directory) && server === 'local') {
            const workspace = ctx.GetService('Workspace');
            if (typeof workspace?.CreateDirAsync === 'function') {
                const result = await workspace.CreateDirAsync(directory, { recursive: true });
                if (result?.ok) return true;
            }
        }
        return createDirectoryWithShell(directory, server);
    }

    async function prepareDirectory(directory, server) {
        const existing = await listDirectory(directory, server);
        if (!existing?.ok) {
            if (existing?.status !== 404) throw new Error(existing?.error || text('directoryCreateFailed'));
            if (!await createDirectory(directory, server) || !(await listDirectory(directory, server))?.ok) {
                throw new Error(text('directoryCreateFailed'));
            }
        }
        const reply = await api.RequestAsync('GET', '/api/location', undefined, { server, directory });
        const location = reply?.json;
        if (!reply?.ok || !absoluteDirectory(location?.directory)) throw new Error(text('directoryCreateFailed'));
        const nativeId = location.project?.canonical === location.directory && location.project.id !== 'global'
            ? location.project.id : location.project ? null : undefined;
        return { directory: location.directory, nativeId };
    }

    async function projectDirectory(name, server) {
        const directory = await chooseDirectory(server, null, name);
        if (!directory) return null;
        return prepareDirectory(directory, server);
    }

    async function defaultDirectory(server) {
        const reply = await api.RequestAsync('GET', '/api/location', undefined, { server });
        const directory = reply?.json?.directory;
        if (!reply?.ok || !absoluteDirectory(directory)) throw new Error(text('directoryDefaultFailed'));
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

    function destinationsFor(server) {
        const keys = [server];
        try {
            for (const entry of ctx.GetService('Servers').List() || []) {
                const key = normalize(entry.key);
                if ((!entry.state || entry.state === 'ready') && !keys.includes(key)) keys.push(key);
            }
        } catch (_) { /* The source server is always available as a destination. */ }
        return keys.flatMap(key => data.projectsFor(key).map(project => ({
            project, server: key, label: key === server ? project.name : serverName(key) + ' · ' + project.name,
        })));
    }

    const transferring = new Set();
    async function assignProject(chat, project, server) {
        const key = address(chat);
        if (server === host(chat)) {
            if (await moveInto(chat, project)) data.place(key, project.id);
            return;
        }
        if (transferring.has(key)) return;
        transferring.add(key);
        let progress;
        try {
            if (!await dialogs.ConfirmAsync({ title: text('move') + ' · ' + serverName(server),
                body: text('transferConfirm'), confirmLabel: text('move'), cancelLabel: text('cancel') })) return;
            const label = serverName(server) + ' · ' + project.name;
            progress = toast.Show({ title: text('transferProgress'), description: label, persistent: true });
            const directory = await ensureDirectory(project);
            if (!directory) return;
            const source = { server: host(chat), timeout: 60 };
            const id = api.EncodeUri(chat.id);
            const url = '/api/session/' + id;
            async function request(method, path, body, scope) {
                const reply = await api.RequestAsync(method, path, body, scope);
                if (!reply || !reply.ok) throw new Error(reply && (reply.error || reply.json?.message || 'HTTP ' + reply.status) || text('failure'));
                return reply.json?.data;
            }
            const active = await request('GET', '/api/session/active', undefined, source);
            const pending = await request('GET', url + '/inbox', undefined, source);
            if (!active || !Array.isArray(pending) || active[chat.id] || pending.length || chat.busy ||
                ['busy', 'waiting-question', 'waiting-permission'].includes(chat.status)) throw new Error(text('transferBusy'));
            const transcript = await request('GET', '/api/experimental/session/' + id + '/export', undefined, source);
            if (!transcript || transcript.info?.id !== chat.id || !Array.isArray(transcript.messages)) throw new Error(text('invalid'));
            const imported = await request('POST', '/api/experimental/session/import', {
                info: transcript.info, messages: transcript.messages, location: { directory },
            }, { server, timeout: 120 });
            if (imported?.id !== chat.id) throw new Error(text('transferInvalid'));
            const destination = address({ id: imported.id, serverId: server });
            data.place(destination, project.id, true);
            if (data.isPinned(key) && !data.isPinned(destination)) data.togglePin(destination);
            data.openServer(server);
            data.toggle({ scope: project.id, closed: true });
            // Keep the original transcript and any server-local state recoverable.
            try {
                await request('PATCH', url, { archived: true }, source);
            } catch (error) {
                transferred(chat, { ...chat, serverId: server, directory }, false);
                throw new Error(text('transferArchiveFailed') + ': ' + error.message);
            }
            transferred(chat, { ...chat, serverId: server, directory }, true);
            ctx.GetService('Tabs').Open({ server, sessionId: imported.id, directory, focus: true });
            toast.Success(text('transferDone'), label);
        } finally {
            if (progress) progress.Dismiss();
            transferring.delete(key);
        }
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
                const list = sessions.List({ server: '*' }) || [];
                const server = defaultServer();
                const preferred = match(list.filter(chat => chat && host(chat) === server));
                if (preferred) return preferred;
                const all = match(list);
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
        const choices = destinationsFor(server).map(entry => ({ id: entry.project.id, label: entry.label, server: entry.server }));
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
            if (!directory) return;
            await moveSession(chat, directory);
            data.place(address(chat), created);
            return;
        }
        if (choice.id === inbox) {
            data.place(address(chat), inbox);
            return;
        }
        if (choice.id === data.assigned(address(chat))) return;
        const project = data.all().find(item => item.id === choice.id);
        if (project) await assignProject(chat, project, choice.server);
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
            if (!absoluteDirectory(chat.directory) || host(chat) !== owner) continue;
            const directory = chat.directory;
            if (!options.some(entry => entry.directory === directory)) options.push({ server: owner, directory });
        }
        if (options.length === 1) return options[0];
        if (!options.length) {
            const directory = await defaultDirectory(owner);
            return { server: owner, directory };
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
            const scope = absoluteDirectory(group.project.directory)
                ? { server: normalize(group.serverKey || group.project.serverId || defaultServer()),
                    directory: group.project.directory }
                : id === inbox ? await locationFor(group)
                    : { server: normalize(group.serverKey || group.project.serverId || defaultServer()),
                        directory: await ensureDirectory(group.project) };
            if (!scope?.directory || !data.all().some(project => project.id === id)) return;
            data.setDirectory(id, scope.directory);
            // Session creation accepts location in the body, not the location
            // query/header that the host adds for options.directory.
            const reply = await api.RequestAsync('POST', '/api/session', { location: { directory: scope.directory } },
                { server: scope.server });
            if (!reply || !reply.ok) throw new Error((reply && (reply.error || reply.json?.message || reply.text || 'HTTP ' + reply.status)) || text('createFailed'));
            const session = reply.json && (reply.json.data || reply.json);
            if (!session || !session.id) throw new Error(text('createFailed'));
            const chat = { serverId: scope.server, id: session.id };
            data.place(address(chat), id, true);
            if (group.closed) data.toggle(group);
            ctx.GetService('Tabs').Open({ server: scope.server, sessionId: session.id, directory: scope.directory, focus: true });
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
        const choices = destinationsFor(server);
        const destinations = choices.map(({ project, label }) => ({ id: 'to/' + project.id, title: label, icon: 'folder', checked: project.id === parent }));
        destinations.push(divider, option('add', text('create'), 'plus'));
        const pinItem = { id: 'pin', title: text(row.pinned ? 'unpin' : 'pin'), checked: !!row.pinned };
        const items = [option('open', text('open')), option('title', text('rename')), option('export', text('export')),
            pinItem, divider, { id: 'move', title: text('move'), icon: 'folder', children: destinations }];
        if (parent !== inbox) items.push(option('detach', text('detach')));
        items.push(divider, { id: 'copy', title: text('copy'), icon: 'copy', children: [
            option('copy/session', text('copySessionId')),
            { id: 'copy/project', title: text('copyProjectId'), enabled: !!row.chat.projectId },
            option('copy/title', text('copySessionTitle')),
        ] });
        items.push(divider, option('archive', text('archive')), { id: 'erase', title: text('erase'), danger: true });
        const id = await choose(event, row.chat.title || text('untitled'), items);
        if (!id) return;
        if (id === 'open') return visit(row.chat);
        if (id.startsWith('copy/')) {
            const value = { 'copy/session': row.chat.id, 'copy/project': row.chat.projectId,
                'copy/title': row.chat.title }[id];
            if (value) ctx.GetService('System').CopyText(value);
            return;
        }
        if (id === 'pin') return data.togglePin(row.key);
        if (id === 'detach') return data.place(row.key, inbox);
        if (id.startsWith('to/')) {
            const targetId = id.slice(3);
            if (targetId === parent) return;
            const choice = choices.find(item => item.project.id === targetId);
            if (choice) await assignProject(row.chat, choice.project, choice.server);
            return;
        }
        if (id === 'add') {
            const target = await edit(null, server);
            if (!target) return;
            const project = data.all().find(item => item.id === target);
            const directory = await ensureDirectory(project);
            if (!directory) return;
            await moveSession(row.chat, directory);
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
        const order = data.settings();
        const source = flat.find(group => group.rows.some(item => item.key === key));
        const target = flat.find(group => group.project.id === projectId && group.serverKey === serverKey);
        if (!source || !target || modeFor(order, source.scope) !== 'manual' || modeFor(order, target.scope) !== 'manual') return;
        const row = source.rows.find(item => item.key === key);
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
        // The server move has succeeded even if sorting changed while it was queued.
        data.place(key, projectId);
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
        chatMenu: guard(chatMenu),
        drop: guard(drop),
    };
};
