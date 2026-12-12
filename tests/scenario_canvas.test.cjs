const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

class Element {
    constructor(tag) {
        this.tag = tag;
        this.children = [];
        this.style = {};
        this.dataset = {};
        this.attrs = {};
        this.classList = {add: cls => { this.className = [this.className, cls].filter(Boolean).join(' '); }};
    }
    setAttribute(key, value) { this.attrs[key] = String(value); }
    addEventListener() {}
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    descendants() { return this.children.flatMap(el => [el, ...el.descendants()]); }
    contains(el) { return this.descendants().includes(el); }
    getBoundingClientRect() { return {left: 0, top: 0, bottom: 50, width: 240, height: 50}; }
}

const code = readFileSync(join(__dirname, '../app/scenario-view.js'), 'utf8');
function reader() {
    const document = {createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag)};
    const context = vm.createContext({document, bindDiagramPan: () => () => {}, ResizeObserver: class { observe() {} disconnect() {} }});
    vm.runInContext(code, context);
    const host = new Element('main');
    let model, opened, selected;
    const actions=[];
    function render() {
        context.renderScenarioCanvas(host, model, opened, selected,
            key => { actions.push(['stage',key]); opened = opened === key ? null : key; selected = null; render(); },
            (key, index) => {
                actions.push(['stop',key,index]);
                const stage=model.stages.find(stage=>stage.key===key);
                selected={...[...stage.stops,...(stage.evidence||[])][index],index};
                render();
            });
    }
    return {host,actions,open(next) { model=next; opened=null; selected=null; render(); }};
}

function canvas(stages, edges = [], flow = {}) {
    const view=reader();
    view.open({guided:true,title:'保存和读取',stages,edges,...flow});
    return view.host;
}

const stages = [
    {key:'admin', title:'保存配置', lane:'管理端', stops:[
        {key:'check', id:0, line:8, title:'校验配置', changed:true, lineChanged:false},
        {key:'save', id:0, line:14, title:'保存配置', changed:true, lineChanged:true}
    ]},
    {key:'gateway', title:'读取配置', lane:'网关', stops:[
        {key:'get', id:null, file:0, line:5, title:'本地缓存', changed:true, lineChanged:false}
    ]}
];

test('the overview opens a stage before showing selectable source steps', () => {
    const host = canvas(stages);
    const buttons = () => host.descendants().filter(el => el.tag === 'button');
    const stage = key => buttons().find(button => button.dataset.stage === key);
    const stops = () => buttons().filter(button => button.dataset.stop !== undefined);
    assert.equal(stops().length, 0);
    assert.equal(host.descendants().filter(el => el.tag === 'svg').length, 0);
    stage('admin').onclick();
    assert.equal(stage('admin').attrs['aria-expanded'], 'true');
    assert.equal(stops().length, 2);
    stops()[1].onclick();
    assert.equal(stops()[1].attrs['aria-current'], 'step');
    assert.equal(stops()[0].attrs['aria-current'], undefined);
    stage('gateway').onclick();
    stops()[0].onclick();
    assert.equal(stops()[0].attrs['aria-current'], 'step'); // File id zero is a valid location.
    stage('gateway').onclick();
    assert.equal(stops().length, 0);
});

test('a whole workflow exposes sibling outcomes and keeps test assertions under their stage', () => {
    const src=(title,id,line)=>({key:title,id,line,title});
    const stages=[
        {key:'reject',title:'保留原条件',lane:'管理端',stops:[src('提前返回',1,10)],
            evidence:[{...src('断言条件未删除',5,26),changed:true,lineChanged:true}]},
        {key:'update',title:'核对更新行数',lane:'管理端',stops:[src('提交更新',1,8)]},
        {key:'publish',title:'通知网关',lane:'管理端',stops:[src('发布事件',2,15)]},
    ];
    const host=canvas(stages,[{from:'update',to:'reject',label:'零行'},
        {from:'update',to:'publish',label:'更新成功'}],{entryStages:['update'],outcomeStages:['reject','publish']});
    const all=()=>host.descendants();
    const stage=key=>all().find(el=>el.dataset.stage===key);
    assert.equal(all().some(el=>el.dataset.flowViewToggle),false);
    assert.equal(stage('update').style.gridRow,'2');
    assert.equal(stage('reject').style.gridRow,stage('publish').style.gridRow);
    assert.notEqual(stage('reject').style.gridColumn,stage('publish').style.gridColumn);
    assert.equal(all().filter(el=>el.tag==='g').length,2);
    assert.equal(all().some(el=>el.className?.includes('has-change')),false);
    assert.deepEqual(all().filter(el=>el.className==='scenario-role').map(el=>el.textContent),['入口','结果','结果']);
    stage('reject').onclick();
    const evidence=()=>all().find(el=>el.tag==='details');
    assert.equal(evidence().open,false);
    assert.equal(evidence().descendants().filter(el=>el.tag==='button').length,1);
    evidence().open=true;
    evidence().descendants().find(el=>el.tag==='button').onclick();
    assert.equal(evidence().open,true);
    assert.equal(evidence().descendants().find(el=>el.tag==='button').attrs['aria-current'],'step');
    assert.equal(all().filter(el=>el.tag==='g').length,2);
});

test('read and write edges require their own changed source line', () => {
    const edge = (kind, at) => ({from:'admin', to:'gateway', kind, at, label:kind});
    const host = canvas(stages, [
        edge('flow'), edge('write', {stage:'admin', step:'save'}),
        edge('write', {stage:'admin', step:'check'}), edge('read', {stage:'gateway', step:'get'}),
        edge('read'), edge('read', {stage:'unrelated', step:'save'})
    ]);
    const lines = host.descendants().filter(el => el.tag === 'g').map(el => el.attrs.class.split(' '));
    assert.deepEqual(lines.map(names => names.includes('state-link')), [false,true,true,true,true,true]);
    assert.deepEqual(lines.map(names => names.includes('has-change')), [true,true,false,false,false,false]);
});

test('expanded stages show the full labels of their incoming and outgoing edges', () => {
    const condition = '已收到主服务的全部响应正文，错误字段和值与同一条规则相符';
    const host = canvas(stages,[
        {from:'admin',to:'gateway',label:condition},
        {from:'gateway',to:'gateway',label:'刷新后重新读取'},
        {from:'gateway',to:'admin'},
        {from:'gateway',to:'missing',label:'不可定位的终点'},
        {from:'unknown',to:'gateway',label:'不可定位的起点'}
    ]);
    const groups = () => host.descendants().filter(el=>el.className==='scenario-stage-relations');
    const toggle = () => host.descendants().find(el=>el.dataset.stage==='gateway').onclick();
    assert.equal(groups().length,0);
    toggle();
    const rows = groups().map(group=>{
        const [heading,list]=group.children;
        return [heading.textContent, list.children.map(item=>item.children.map(part=>part.textContent).join(''))];
    });
    assert.deepEqual(rows,[
        ['来自哪些阶段',['保存配置 · '+condition]],
        ['通往哪些阶段',['读取配置 · 刷新后重新读取','保存配置']]
    ]);
    toggle();
    assert.equal(groups().length,0);
});

test('five relations in one direction fold independently of four in the other and of source controls', () => {
    const links=(from,to,count)=>Array.from({length:count},(_,i)=>({from,to,label:from+' 条件 '+(i+1)}));
    const incoming=links('admin','gateway',5), outgoing=links('gateway','admin',4);
    const host=canvas(stages,[...incoming,...outgoing]);
    for(const [key,heading] of [['gateway','来自哪些阶段'],['admin','通往哪些阶段']]) {
        host.descendants().find(el=>el.dataset.stage===key).onclick();
        const detail=host.descendants().find(el=>el.className==='scenario-stage-detail');
        const folds=detail.descendants().filter(el=>el.tag==='details');
        assert.equal(folds.length,1);
        const [fold]=folds;
        assert.equal(!!fold.open,false);
        const [summary]=fold.children;
        assert.equal(summary.tag,'summary');
        assert.ok(summary.textContent.includes(heading) && summary.textContent.includes('5'));
        const labels=detail.descendants().filter(el=>el.tag==='span').map(el=>el.textContent);
        assert.ok(outgoing.every(e=>labels.includes(' · '+e.label)));
        assert.ok(!fold.contains(detail.descendants().find(el=>el.dataset.stop==='0')));
        fold.open=true;
        assert.deepEqual(fold.descendants().filter(el=>el.tag==='span').map(el=>el.textContent),incoming.map(e=>' · '+e.label));
    }
});

test('a dense overview keeps every stage while the reader explores branches and all edges in place', () => {
    const keys=['entry','auth','reject','prepare','primary','headers','rule','inspect','decision',
        'retry','backup','read','write','error','cancel'];
    const stages=keys.map((key,id)=>({
        key,title:key,lane:['入口','凭证','协议','主服务','策略','备用服务','响应'][id%7],
        stops:[{id,line:id+1,title:key+' 的源码'}]
    }));
    const edges=[];
    function link(from,targets) {
        for(const to of targets) edges.push({from,to,label:from+' to '+to});
    }
    link('entry',['auth']);
    link('auth',['reject','prepare','error']);
    link('prepare',['primary','write','error']);
    link('primary',['headers','decision','error','cancel']);
    link('headers',['read','rule','decision']);
    link('rule',['inspect','decision']);
    link('inspect',['decision','error','cancel']);
    link('decision',['retry','backup','read','error']);
    link('retry',['primary','error','cancel']);
    link('backup',['read','error','cancel']);
    link('read',['write','read','decision','error','cancel']);
    const model={title:'代理请求', guided:true, stages,edges,
        entryStages:['entry'], outcomeStages:['write','reject','error','cancel']};
    const view=reader(), elements=()=>view.host.descendants();
    const stage=key=>elements().find(el=>el.dataset.stage===key);
    const stop=()=>elements().find(el=>el.dataset.stop==='0');
    const toggle=()=>elements().find(el=>el.dataset.flowViewToggle==='true');
    const drawn=()=>elements().filter(el=>el.tag==='g').map(el=>el.attrs['aria-label']);
    const name=edge=>edge.from+' → '+edge.to+' · '+edge.label;
    const allNames=edges.map(name).sort();

    view.open(model);
    const initial=drawn().sort();
    assert.deepEqual(elements().filter(el=>el.dataset.stage).map(el=>el.dataset.stage).sort(),[...keys].sort());
    assert.ok(initial.length>0 && initial.length<edges.length);
    assert.ok(initial.every(label=>allNames.includes(label)),'each drawn edge exists in the source graph');
    for(const key of model.outcomeStages) assert.ok(stage(key).children.some(el=>el.textContent==='结果'));
    assert.match(toggle().textContent,/显示全部连线/);
    const read=stage('read');
    const oldPosition=[read.style.gridRow,read.style.gridColumn];
    toggle().onclick();
    assert.equal(stage('read'),read,'changing line visibility keeps existing nodes mounted');
    assert.deepEqual([read.style.gridRow,read.style.gridColumn],oldPosition);
    assert.deepEqual(drawn().sort(),allNames);
    assert.equal(toggle().attrs['aria-pressed'],'true');
    assert.deepEqual(view.actions,[]);

    read.onclick();
    stop().onclick();
    assert.deepEqual(drawn().sort(),allNames,'opening source does not reset the full view');
    assert.match(toggle().textContent,/只看主要连线/);
    toggle().onclick();
    assert.deepEqual(view.actions,[['stage','read'],['stop','read',0]]);
    assert.equal(stage('read').attrs['aria-expanded'],'true');
    assert.equal(stop().attrs['aria-current'],'step');
    const local=drawn();
    assert.deepEqual(local.slice().sort(),[...new Set([...initial,...edges.filter(e=>e.from==='read'||e.to==='read').map(name)])].sort());
    stage('read').onclick();
    assert.deepEqual(drawn().sort(),initial);
    toggle().onclick();
    view.open({...model,title:'另一版本'});
    assert.deepEqual(drawn().sort(),initial,'a different flow model starts with its own overview');
    assert.equal(toggle().attrs['aria-pressed'],'false');
});
