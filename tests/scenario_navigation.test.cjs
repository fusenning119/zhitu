const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '../app/scenarios.js'), 'utf8');

function reader(initialGuide, selector) {
    const ui = new Map();
    const context = vm.createContext({
        state: {data:{edges:[[1, 2, '调用']]}, points:new Map()},
        guide: initialGuide, projectGuide() { return context.guide; },
        selectorScenario: () => selector, usesShenyuGuide: () => !!selector,
        adjacency: id => id === 1 ? [0] : [],
        guideLocation: step => ({id:step.symbol ? Number(step.symbol) : null,
            file:step.symbol ? undefined : 0, line:step.line || 1}),
        hasGuideLocation: stop => Number.isInteger(stop?.id) || Number.isInteger(stop?.file),
        $: key => { if (!ui.has(key)) ui.set(key, {}); return ui.get(key); },
        selectNode: (id, reset, remember, line) => { context.lastSource = [id,line]; },
        openFile: (file, line) => { context.lastSource = [file,line]; },
        left() {}, leaveChangeScenes() {}, node: () => ['method', '', 0, 0], isChanged: () => false,
        changedLines: new Map(), fileChanges: new Map(), navigation: 0, tab:'scenarios', query:'', methodPatchId:null,
    });
    vm.runInContext(code, context);
    vm.runInContext('scenarioSurface=()=>{}; showScenarioSummary=()=>{}', context);
    return {context, run: expr => vm.runInContext(expr, context), load: guide => {
        context.guide = guide;
        context.state.data = {edges:[[1, 2, '调用']]};
    }};
}
const step = (title,file,symbol,line,extra={}) => ({title,file,symbol,line,...extra});

test('older flat guides group consecutive stops and draw only verified source relations', () => {
    const guide = {scenarios:[{title:'转交请求',steps:[
        step('接收','Gateway.java','1',10),step('校验','Gateway.java','1',18),
        step('转交','Proxy.java','2',23),step('查看配置','app.yml',null,7),
    ]}]};
    const {run,context} = reader(guide);
    const model = run('projectScenarios()[0]');
    assert.deepEqual(Array.from(model.stages, s=>s.stops.length), [2,1,1]);
    assert.deepEqual(Array.from(model.edges, edge=>[edge.from,edge.to,edge.label]),
        [[model.stages[0].key,model.stages[1].key,'调用']]);
    run('openSelectorScenario(null,null,0);toggleScenarioStage(activeScenario.stages[0].key)');
    assert.deepEqual(context.lastSource,[1,10]);
    run('openScenarioStop(scenarioStage,1)');
    assert.deepEqual(context.lastSource,[1,18]);
    run('toggleScenarioStage(scenarioStage)');
    assert.equal(run('scenarioStage'), null);
    run('toggleScenarioStage(activeScenario.stages[2].key)');
    assert.deepEqual(context.lastSource,[0,7]);
});

test('flat scenarios keep stage identities and group proven source roles in lanes', () => {
    const controller='admin/src/main/java/controller/SelectorController.java';
    const service='admin/src/main/java/service/impl/SelectorServiceImpl.java';
    const mapper='admin/src/main/resources/mapper/SelectorMapper.xml';
    const scenario={title:'新增路由选择器',steps:[
        step('新增路由选择器',controller,'1',10),step('校验',controller,'1',11),
        step('执行保存',service,'2',14),step('写入',mapper,null,21),step('返回',controller,'1',12),
    ]};
    const {run}=reader({scenarios:[scenario]});
    const stages=run('projectScenarios()[0].stages');
    assert.deepEqual(Array.from(stages,s=>s.lane),['控制器','服务层','映射层','控制器']);
    assert.deepEqual(Array.from(stages,s=>JSON.parse(s.key)),[[controller,0],[service,0],[mapper,0],[controller,1]]);
    assert.deepEqual(Array.from(stages,s=>Array.from(s.stops,p=>p.line)),[[10,11],[14],[21],[12]]);
});

test('flat scenarios distinguish verified source sets and leave ambiguous participants in one lane', () => {
    const runtime='module/src/main/java/routing/Matcher.java';
    const verification='module/src/test/java/service/RouteServiceTest.java';
    const files=[
        [runtime,verification], [runtime,'service/UnknownService.java'],
        ['misc/A.java','misc/B.java'], ['service/A.java','service/B.java'],
    ];
    const {run}=reader({scenarios:files.map((paths,i)=>({title:'场景'+i,
        steps:paths.map((file,j)=>step('服务层',file,String(j+1),1))}))});
    const lanes=Array.from(run('projectScenarios()'),s=>Array.from(s.stages,stage=>stage.lane));
    assert.deepEqual(lanes,[['运行时代码','测试'],[undefined,undefined],[undefined,undefined],[undefined,undefined]]);
});

test('the built-in selector layout uses source landmarks without claiming other scenarios sharing them', () => {
    const selector = {stages:['save','sync','write','cache','request','match'].map((key,i)=>({
        key,stops:[{id:i+1,line:1}],title:key,
    }))};
    const shared = [step('保存','A','1',1),step('写入','B','3',1),step('请求','C','5',1)];
    const scenarioName = '修改选择器后，请求怎样命中新配置';
    const {run} = reader({scenarios:[{title:'校验失败的分支',steps:shared},{title:scenarioName,steps:shared}]}, selector);
    const models = run('projectScenarios()');
    assert.equal(models.length,2);
    assert.equal(models[0].guided,true);
    assert.equal(models[1].guided,undefined);
    assert.equal(models[1].stages,selector.stages);
});

test('switching snapshots retains a stable stage and stop, including a trip through a missing scenario', () => {
    function guide(name, steps) {
        return {scenarios:[{id:'order',title:name,stages:[{id:'save',title:'保存',steps}],
            relations:[]}]};
    }
    const a=step('写入','Dao','1',2,{id:'write'}), b=step('提交','Dao','1',3,{id:'commit'});
    const {run,load,context} = reader(guide('保存订单',[a,b]));
    run("openSelectorScenario(null,null,0);openScenarioStop('save',1)");
    load({scenarios:[{title:'另一条路径', steps:[step('读取','Config','2',5)]}]});
    run('openSelectorScenario(scenarioStage,scenarioStep)');
    assert.equal(run('activeScenario'),null);
    load(guide('保存新订单',[{...b,line:21,title:'提交事务'},a]));
    run('openSelectorScenario(scenarioStage,scenarioStep)');
    assert.deepEqual(context.lastSource,[1,21]);
    assert.equal(run('scenarioStep'),0);
    load(guide('保存新订单',[a]));
    run('openSelectorScenario(scenarioStage,scenarioStep)');
    assert.equal(run('scenarioStep'),null);
    assert.equal(run('scenarioStage'),'save');
});

test('a complete authored catalogue keeps the early exit even with the selector preset title or ID', () => {
    const selector={stages:['save','sync','write','cache','request','match'].map((key,i)=>({
        key,stops:[{id:i+1,line:1}],title:key
    }))};
    for(const [id,title] of [['save','修改选择器后，请求怎样命中新配置'],
                            ['shenyu-selector-sync','修改选择器'],['new-route','更新网关路由']]){
        const scenario={id,title,entryStages:['submit'],outcomeStages:['success','noRow'],
            stages:[
                {id:'submit',title:'提交配置',steps:[step('更新','A','1',10)]},
                {id:'success',title:'新配置生效',steps:[step('读取缓存','B','5',14)]},
                {id:'noRow',title:'保留原条件',steps:[step('提前返回','A','1',16)],
                    evidence:[step('验证未发布事件','RouteTest','7',37)]}
            ],relations:[
                {from:'submit',to:'success',label:'命中记录'},
                {from:'submit',to:'noRow',label:'更新为零行'}
            ]};
        const {run,context}=reader({scenarios:[scenario]},selector);
        const models=run('projectScenarios()');
        assert.equal(models.length,1);
        assert.deepEqual(Array.from(models[0].stages,stage=>stage.key),['submit','success','noRow']);
        assert.equal(models[0].edges[1].label,'更新为零行');
        assert.deepEqual(Array.from(models[0].stages[2].stops,stop=>stop.id),[1]);
        run("openSelectorScenario(null,null,0);openScenarioStop('noRow',1)");
        assert.deepEqual(context.lastSource,[7,37]);
    }
});

test('the preferred reading path belongs to the selected snapshot', () => {
    function guide(keys) {
        return {scenarios:[{id:'order', title:'保存订单', entryStages:['submit'], outcomeStages:['done'],
            stages:keys.map(key=>({id:key,title:key,steps:[step(key,'Order','1',2)]})),
            relations:keys.slice(1).map((to,index)=>({from:keys[index],to,label:to})), mainPath:keys}]};
    }
    const original=['submit','done'], revised=['submit','check','done'];
    const {run,load}=reader(guide(original));
    run('openSelectorScenario(null,null,0)');
    assert.deepEqual(Array.from(run('activeScenario.mainPath')),original);
    load(guide(revised));
    run('openSelectorScenario()');
    assert.deepEqual(Array.from(run('activeScenario.mainPath')),revised);
    const oldGuide=guide(original);
    delete oldGuide.scenarios[0].mainPath;
    load(oldGuide);
    run('openSelectorScenario()');
    assert.equal(run('activeScenario.mainPath'),undefined);
});

test('evidence selection follows its own stable identity across snapshots', () => {
    function guide(stops,assertionLine) {
        return {scenarios:[{id:'route',title:'更新路由',entryStages:['save'],outcomeStages:['save'],
            stages:[{id:'save',title:'保存',steps:stops,evidence:[
                step('核对结果','RouteTest','7',assertionLine,{id:'save'})
            ]}],relations:[]}]};
    }
    const save=step('持久化','Dao','1',8,{id:'save'});
    const {run,load,context}=reader(guide([save],14));
    run("openSelectorScenario(null,null,0);openScenarioStop('save',1)");
    load(guide([save,step('返回','Controller','1',10,{id:'return'})],21));
    run('openSelectorScenario(scenarioStage,scenarioStep)');
    assert.deepEqual(context.lastSource,[7,21]);
    assert.equal(run('scenarioStep'),2);
    const different=guide([save],45);
    different.scenarios[0].id='other-operation';
    load(different);
    run('openSelectorScenario(scenarioStage,scenarioStep)');
    assert.equal(run('activeScenario'),null);
});
