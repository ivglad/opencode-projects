const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { catalog, address, inbox } = require('../plugin/catalog');
const strings = require('../plugin/locales/en.json');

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
        Fire: () => { version++; listeners.forEach(fn => fn()); } };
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

test('sidebar follows status changes, selected chat, collapsing and server-specific actions', async () => {
    const chats = Array.from({ length: 11 }, (_, i) => ({ id: 'c'+i, title: 'Topic '+i,
        directory: '/test', serverId: 'wsl', updated: 100-i, status: 'idle' }));
    const values = { folders: [{id:'a', name:'Alpha'}], assignments: Object.fromEntries(chats.map(c=>[address(c),'a'])) };
    const requests = [];
    let slot, choice, confirm = false;
    let now = 0, pending;
    function advance(ms) {
        now += ms;
        const tick = pending;
        pending = null;
        if (tick) tick();
    }
    const services = {
        System: { Now:()=>now }, App: { ReducedMotion:()=>false },
        Store: memory(values), I18n: { T: k => {assert.ok(strings[k], k); return strings[k];}, Changed: signal() },
        Sessions: { List:()=>chats, Routed:()=>chats[0], Changed:signal(), RoutedChanged:signal() },
        Menu: { OpenAsync:async()=>choice }, Dialog: { ConfirmAsync:async()=>confirm },
        Server: { EncodeUri:encodeURIComponent, RequestAsync:async(...args)=>{requests.push(args);return {ok:true};} },
        Toast: { Error: (_,e)=>assert.fail(e) },
    };
    const ctx = { GetService:n=>services[n], CreateSignal:signal, AddSlot:s=>{slot=s;}, AddCommand(){} };
    const ui = new Proxy({}, {get:(_,kind)=>(a,b)=>['text','icon'].includes(kind)
        ? {kind,value:a,...b} : {kind,...a,nodes:b||[]} });
    const load = new Function('module','require','setTimeout','clearTimeout',fs.readFileSync(__dirname+'/../plugin/main.js','utf8'));
    load({}, k=>k==='@opencode/plugin'?{defineWindow:fn=>fn(ctx)}:k==='@opencode/ui'?ui:
        k==='./local'?null:require('../plugin/'+k), fn=>{pending=fn;return 1;}, ()=>{pending=null;});
    const render = ()=>slot.render({Handler:fn=>fn});
    const group = ()=>render().nodes[1].nodes[0];
    const list = ()=>group().nodes[1];
    const row = i=>list().renderRow(i).nodes[0];
    assert.equal(list().h,280);
    const sort = async id => { choice=id; await render().nodes[0].nodes[1].onPress(); };
    const canDrag = node => !!(node.kind==='dragItem' || node.cursor==='grab' || node.onDrag || node.onPointerDown || node.nodes?.some(canDrag));
    assert.equal(canDrag(row(0)),false,'updated chats must have no drag handle');
    await sort('projects/updated');
    assert.equal(canDrag(group().nodes[0]),false,'updated projects must have no drag handle');
    await sort('chats/manual');
    assert.equal(canDrag(row(0)),true);
    assert.equal(canDrag(group().nodes[0]),false);
    const header = () => group().nodes[0].nodes[0].nodes[1];
    assert.deepEqual(header().nodes.map(n=>n.value), ['Alpha']);
    assert.equal(row(0).nodes[1].nodes[0].color,'text-strong');
    assert.equal(row(1).nodes[1].nodes[0].color,'text-faint');
    chats[1].busy = true;
    for (const [status, icon] of [['busy','loader'],['waiting-question','status-warning'],['waiting-permission','status-warning'],['error','status-danger']]) {
        const before = list().version;
        chats[1].status = status;
        services.Sessions.Changed.Fire();
        assert.ok(list().version > before);
        const mark = row(1).nodes[1].nodes[1].nodes[0];
        assert.equal(mark.fill || mark.kind, icon);
        assert.equal(mark.help,strings['nav.'+status]);
    }
    header().onPress();
    assert.equal(group().nodes.length,1);
    assert.equal(header().nodes.at(-1).fill,'status-danger');
    header().onPress();
    function drag(from, to, edge, cancel = false) {
        const source = row(from).nodes[0].nodes.find(n=>n.onPointerDown);
        const point = {x:12,y:(to-from)*28+(edge==='before'?6:22)};
        source.onPointerDown({button:'left',x:12,y:14});
        source.onPointerMove(point);
        const marker = list().renderRow(to).nodes[1];
        assert.equal(marker.pin[edge==='before'?'top':'bottom'],0);
        assert.equal(marker.h,2);
        source.onPointerUp(cancel?{x:12,y:-800}:point);
        assert.equal(list().renderRow(to).nodes.length,1);
    }
    drag(2,0,'before',true);
    assert.equal(row(0).nodes[1].nodes[0].value,'Topic 0');
    drag(2,0,'before');
    assert.equal(row(0).nodes[1].nodes[0].value,'Topic 2');
    drag(0,2,'after');
    list().onScroll({y:28});
    drag(3,1,'before');
    assert.equal(row(1).nodes[1].nodes[0].value,'Topic 3');
    drag(1,3,'after');
    list().onScroll({y:0});
    await sort('projects/manual');
    values.folders.push({id:'b',name:'Beta'},{id:'c',name:'Gamma'});
    values.collapsed = {a:true,b:true,c:true};
    const folders = () => render().nodes[1].nodes;
    const folderHandle = index => folders()[index].nodes[0].nodes[0].nodes[0].nodes.find(n=>n.onPointerDown);
    const start = index => {
        const handle = folderHandle(index);
        handle.onPointerDown({button:'left',x:10,y:12});
        return handle;
    };
    const first = start(0);
    const preview = () => render().nodes.find(n=>n.key==='moving-project');
    first.onPointerMove({x:11,y:13});
    assert.equal(preview(),undefined);
    const shifts = () => folders().map(n=>n.offset?.y || 0);
    const dimensions = () => folders().map(({mt,mb,pt,pb,h,gap})=>[mt,mb,pt,pb,h,gap]);
    const initial = dimensions();
    let previous = 0;
    // Both sides of the same seam, including a few pixels of pointer jitter.
    for (const y of [52,57,58,60,57]) {
        first.onPointerMove({x:10,y});
        advance(20);
        assert.equal(preview().nodes[1].value,'Alpha');
        assert.equal(preview().pin.top + preview().offset.y,28+y-12);
        assert.deepEqual(dimensions(),initial,'opening a gap must not resize the list');
        const [source,upper,lower] = shifts();
        assert.equal(source,0);
        assert.ok(upper<0 && lower>0 && lower-upper>previous);
        previous = lower-upper;
        assert.ok(folders().every(n=>n.nodes.length===1));
    }
    first.onPointerUp({x:10,y:57,cancelled:true});
    assert.equal(preview(),undefined);
    advance(40);
    assert.ok(shifts()[2]>0 && shifts()[2]-shifts()[1]<previous);
    advance(200);
    assert.deepEqual(shifts(),[0,0,0,0]);
    assert.deepEqual(values.folders.map(p=>p.id),['a','b','c']);
    const last = start(2);
    last.onPointerMove({x:22,y:-30});
    assert.deepEqual(preview().offset,{x:12,y:-42});
    advance(200);
    assert.ok(shifts()[1]>0);
    assert.equal(shifts()[2],0);
    last.onPointerUp({x:10,y:-30});
    assert.equal(preview(),undefined);
    assert.deepEqual(values.folders.map(p=>p.id),['a','c','b']);
    advance(200);
    assert.deepEqual(shifts(),[0,0,0,0]);
    values.collapsed = {};
    choice='erase'; await row(1).onContextMenu({}); assert.equal(requests.length,0);
    choice='archive'; await row(1).onContextMenu({});
    assert.deepEqual(requests[0],['PATCH','/api/session/c1',{archived:true},{directory:'/test',server:'wsl'}]);
    assert.equal(values.assignments[address(chats[1])],'a');
    choice='erase'; confirm=true; await row(1).onContextMenu({});
    assert.equal(requests[1][0],'DELETE'); assert.equal(Object.keys(values.assignments).length,10);
    const opened = [];
    services.Tabs = { Open: spec => opened.push(spec) };
    services.Server.RequestAsync = async (...args) => {
        requests.push(args);
        return {ok:true,json:{data:{id:'fresh'}}};
    };
    header().onPress();
    const plus = group().nodes[0].nodes[0].nodes[2];
    assert.equal(plus.revealOnHover,true);
    assert.equal(plus.nodes[0].icon,'plus');
    await Promise.all([plus.nodes[0].onPress(),plus.nodes[0].onPress()]);
    assert.deepEqual(requests.slice(2),[['POST','/api/session',{location:{directory:'/test'}},{server:'wsl',directory:'/test'}]]);
    assert.equal(values.assignments['wsl\0fresh'],'a');
    assert.equal(values.ordering.lists.a[0],'wsl\0fresh');
    assert.equal(values.collapsed.a,false);
    assert.deepEqual(opened,[{server:'wsl',sessionId:'fresh'}]);
    assert.equal(render().mb,10);
    render().nodes[0].nodes[0].onPress();
    assert.equal(render().mb,10);
});

test('independent modes, dragging between folders and restoration after reload', () => {
    const values = {};
    let id = 0;
    const open = () => catalog(memory(values), () => String(++id));
    const db = open();
    const a = db.save('A'), b = db.save('B');
    const chats = [1,2,3].map(n => ({id:String(n),updated:n}));
    const [x,y,z] = chats.map(address);
    db.place(x,a); db.place(y,a); db.place(z,b);
    const groups = () => db.read(chats, null, 'Other');
    const ids = () => groups().map(g=>g.project.id);
    const rows = project => groups().find(g=>g.project.id===project).rows.map(r=>r.key);
    db.sort('projects','updated',groups());
    assert.deepEqual(ids(),[b,a,inbox]);
    db.drop(groups(),'folder:'+b,a,null,'after');
    assert.deepEqual(ids(),[b,a,inbox]);
    db.sort('projects','manual',groups());
    db.drop(groups(),'folder:'+a,b,null,'after');
    assert.deepEqual(ids(),[b,a,inbox]);
    db.drop(groups(),'folder:'+b,a,null,'after');
    assert.deepEqual(ids(),[a,b,inbox]);
    assert.equal(db.settings().chats,'updated');
    db.drop(groups(),'chat:'+z,a,y,'after');
    assert.deepEqual(rows(b),[z]);
    db.sort('chats','manual',groups());
    db.drop(groups(),'chat:'+z,a,y,'after');
    assert.deepEqual(rows(a),[y,z,x]);
    assert.deepEqual(rows(b),[]);
    chats[0].updated=5;
    assert.deepEqual(rows(a),[y,z,x]);
    db.sort('chats','updated',groups());
    assert.deepEqual(rows(a),[x,z,y]);
    db.sort('chats','manual',groups());
    assert.deepEqual(open().read(chats,null,'Other')[0].rows.map(r=>r.key),[y,z,x]);
    db.drop(groups(),'chat:'+z,b,null,'inside');
    assert.deepEqual(rows(b),[z]);
    db.drop(groups(),'chat:'+x,inbox,null,'inside');
    assert.deepEqual(rows(inbox),[x]);
});
