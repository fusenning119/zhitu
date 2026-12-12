const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

function load(data) {
    const context = vm.createContext({
        guideAnchor(path, signature) {
            const file = data.files.indexOf(path);
            const id = data.nodes.findIndex(node => node[3] === file && node[6] === signature);
            return id < 0 ? null : id;
        }
    });
    for (const name of ['change-scenarios', 'change-journeys']) {
        vm.runInContext(readFileSync(join(__dirname, '../app', name + '.js'), 'utf8'), context);
    }
    return context;
}

test('a review may relabel the original journey without replacing its phases or edges', () => {
    const file = 'AGENTS.md';
    const changes = [['M', file, file, '']];
    const data = {files: [file], text: ['### 修改边界\n### 每个 issue 独立执行四个阶段'], nodes: [], edges: []};
    const {buildChangeScenarios, changeJourney} = load(data);
    const [original] = buildChangeScenarios(changes, {profile: 'generic'});
    const review = {groups: [{title: '审阅协作流程', files: [file]}]};
    const [guided] = buildChangeScenarios(changes, {profile: 'generic', review});
    assert.equal(guided.title, '审阅协作流程');
    assert.deepEqual(guided.sections, original.sections);
    const originalGraph = changeJourney(original, data, changes);
    assert.equal(originalGraph.edges.length, 1);
    assert.deepEqual(changeJourney(guided, data, changes), originalGraph);
});

test('distinct steps in one method keep their lines, files and source-backed calls', () => {
    const file = 'src/Service.java', config = 'cfg/settings.yml';
    const changes = [['M', file, file, ''], ['M', config, config, '']];
    const data = {files: [file, config], text: ['a\nb\nc\nd\ne', 'a\nb'], nodes: [
        ['method','run',-1,0,1,3,'S#run()'], ['method','save',-1,0,4,5,'S#save()'],
    ], edges: [[0,1,'调用',0,2]]};
    const steps = [
        {title:'调用',file,symbol:'S#run()',line:2}, {title:'读取',file,symbol:'S#run()',line:3},
        {title:'保存',file,symbol:'S#save()'}, {title:'配置',file:config,line:2},
        {title:'旧配置',file:config,side:'before',line:1},
    ];
    const {buildChangeScenarios, changeJourney} = load(data);
    const [group] = buildChangeScenarios(changes, {review:{groups:[{title:'测试',files:[file,config],steps}]}});
    const after = changeJourney(group,data,changes,'after'), before = changeJourney(group,data,changes,'before');
    assert.deepEqual(Array.from(after.nodes, n => [n.title,n.line]), [['调用',2],['读取',3],['保存',4],['配置',2]]);
    assert.deepEqual(Array.from(before.nodes, n => [n.title,n.line]), [['保存',4],['旧配置',1]]);
    assert.deepEqual(Array.from(after.edges, e => [e.from,e.to,e.label]), [['step:0','step:2','调用']]);
    assert.equal(after.nodes[3].fileIndex, 1);
    assert.equal(after.nodes[3].file, 1);
});

test('independent flows can share one diff and exclude support-only files from the scenario menu', () => {
    const changes = [['M','Shared.java','Shared.java',''],['M','build.xml','build.xml','']];
    const {buildChangeScenarios,reviewForVersion} = load({});
    const groups = [
        {title:'代理请求', scenarioId:'proxy', files:['Shared.java']},
        {title:'后台更新', scenarioId:'refresh', afterScenarioId:null, files:['Shared.java']},
    ];
    const review={groups,supportFiles:[{file:'build.xml',reason:'更新构建依赖'}]};
    const scoped={tree:'target',base:'base',diff:'target.diff'};
    const catalog={reviewVersion:scoped,review,flowReviews:{'other.diff':{groups:[],supportFiles:[]}}};
    const result=buildChangeScenarios(changes,catalog,scoped);
    assert.deepEqual(Array.from(result,g=>[g.title,g.flowIds.before,g.flowIds.after,Array.from(g.sections[0].files)]),
        [['代理请求','proxy','proxy',[0]],['后台更新','refresh',null,[0]]]);
    const other={tree:'other',base:'base',diff:'other.diff'};
    assert.equal(reviewForVersion(catalog,other),catalog.flowReviews['other.diff']);
    assert.equal(buildChangeScenarios(changes,catalog,other).length,0);
    assert.equal(reviewForVersion(catalog,{...other,diff:'unknown'}),null);
});

function flowReader(afterId='proxy', beforeId='proxy', reviewPath) {
    class El {
        constructor(tag){this.tag=tag;this.dataset={};this.children=[];this.classList={add(){}}}
        append(...children){this.children.push(...children)}
        replaceChildren(...children){this.children=children}
        setAttribute(){}
    }
    const ui=new Map();
    const get=key=>{if(!ui.has(key))ui.set(key,new El(key));return ui.get(key)};
    const initial=id=>({id,title:'代理请求',guided:true,entryStages:['entry'],outcomeStages:['return'],
        mainPath:['entry','decide','return'],stages:[
        {key:'entry',title:'接收客户端请求',stops:[{key:'receive',id:0,line:10,title:'接收'}]},
        {key:'decide',title:'决定重放',stops:[{key:'check',id:1,line:20,title:'检查策略'}]},
        {key:'return',title:'返回客户端',stops:[{key:'write',id:null,file:2,line:30,title:'返回'}]},
    ],edges:[{from:'entry',to:'decide'},{from:'decide',to:'return'},{from:'entry',to:'return'}]});
    const after=initial(afterId), before=initial(beforeId);
    before.stages[1].stops[0].line=14;
    const sideData={before:{},after:{}}, renders=[];
    const context=vm.createContext({
        document:{createElement:t=>new El(t)},$:get,make:(t,txt)=>Object.assign(new El(t),{textContent:txt}),
        version:{tree:'t',base:'base'},catalog:{review:{groups:[{title:'凭证切换',scenarioId:afterId,
            beforeScenarioId:beforeId,reviewPath,files:['service.java']}],supportFiles:[]}},
        changes:[['M','service.java','service.java','']],changeLocations:[{before:[14],after:[20]}],
        projectGuide(){return {scenarios:[context.graphSide==='before'?before:after]}},
        projectScenarios(){return context.projectGuide().scenarios},
        markScenarioChanges(model){
            for(const stage of model.stages)for(const stop of stage.stops)stop.changed=stop.id===1;
            return model;
        },
        scenarioLocations:stage=>stage.stops,hasGuideLocation:stop=>Number.isInteger(stop?.id)||Number.isInteger(stop?.file),
        clearScenarioCanvas() {},
        renderScenarioCanvas(host,flow,stage,selection,onStage,onStop){
            renders.push({flow,stage,selection,onStage,onStop});
            host.replaceChildren(new El('full-flow'));
        },
        changeJourney(){throw Error('The partial journey should never replace a bound flow')},
        state:{points:new Map(),history:[],data:sideData.after},
        navigation:0,tab:'changes',graphSide:'after',methodPatchId:null,review:null,impactEntry:null,query:'',
        relationInfo:null,focusLine:null,pane:'source',fileId:null,changeId:null,
        clearReadingCanvas(){},versionLabel:()=>context.graphSide,scenarioSurface(){},left(){},
        beforeSnapshot:async()=>sideData.before,targetSnapshot:sideData.after,
        setGraphSide(side,data){context.graphSide=side;context.state.data=data},
        selectNode(id,reset,remember,line){
            context.focusLine=line;context.state.active=id;context.fileId=null;context.refreshChangeScene();
        },
        openFile(file,line){context.focusLine=line;context.fileId=file;context.refreshChangeScene()},
        notice:message=>{throw Error(message)},
    });
    // Keep the shared path validator from the rendering template in this fixture.
    const render=context.renderScenarioCanvas;
    vm.runInContext(readFileSync(join(__dirname,'../app/scenario-view.js'),'utf8'),context);
    context.renderScenarioCanvas=render;
    for(const mod of ['change-scenarios','change-scene-view','change-scene-reader']){
        vm.runInContext(readFileSync(join(__dirname,'../app',mod+'.js'),'utf8'),context);
    }
    context.openChangeScenes();
    return {context,renders,host:get('scenarioCanvas'),inspect:()=>vm.runInContext('changeScene',context)};
}

test('clicking a change group opens its full project flow through unchanged entry and response on each side', async () => {
    const {context,renders,host}=flowReader('new-proxy','old-proxy');
    const graph=()=>renders.at(-1);
    assert.deepEqual(graph().flow.stages.map(stage=>stage.key),['entry','decide','return']);
    assert.deepEqual(graph().flow.stages.map(stage=>stage.stops[0].changed),[false,true,false]);
    assert.equal(host.children[0].tag,'full-flow');
    assert.equal(host.children[1].className,'change-scene-view');
    assert.equal(host.children[1].children[0].dataset.fold,'browse');
    graph().onStage('decide');
    assert.equal(context.focusLine,20);
    await context.compareChangeFlowSide();
    assert.equal(graph().flow.id,'old-proxy');
    assert.equal(context.focusLine,14);
    graph().onStop('return',0);
    assert.deepEqual([context.fileId,context.focusLine],[2,30]);
    await context.compareChangeFlowSide();
    assert.equal(graph().flow.id,'new-proxy');
    assert.equal(graph().selection.file,2);
});

test('review navigation uses only valid paths for the active side and leaves the project path intact', async () => {
    const project=['entry','decide','return'], focused=['entry','return'];
    for(const paths of [{after:focused}, {before:focused}, {after:['entry','absent','return']}]){
        const {context,renders}=flowReader('new-proxy','old-proxy',paths);
        for(const side of ['after','before','after']){
            if(context.graphSide!==side)await context.compareChangeFlowSide();
            const flow=renders.at(-1).flow;
            const expected=paths[side]===focused?focused:project;
            assert.deepEqual(Array.from(flow.mainPath),expected);
            assert.deepEqual(context.projectScenarios()[0].mainPath,project);
        }
    }
});

test('an explicitly absent side keeps the file browser and never opens a replacement workflow', async () => {
    const {context,inspect,host,renders}=flowReader('added',null);
    renders.at(-1).onStage('decide');
    await context.compareChangeFlowSide();
    assert.equal(inspect().flow,null);
    assert.equal(host.children[0].className,'change-scene-view');
    assert.match(host.children[0].children[0].textContent,/修改前没有此业务流程/);
    await context.compareChangeFlowSide();
    assert.equal(inspect().flow.id,'added');
    assert.equal(inspect().flowStage,'decide');
    assert.equal(context.focusLine,20);
});

test('grouped support files expand to one entry per file with the shared reason', () => {
    const context = vm.createContext({});
    vm.runInContext(readFileSync(join(__dirname, '../app/change-scene-reader.js'), 'utf8'), context);
    const rows = context.reviewSupportFiles({
        supportFiles: [{file: 'build.xml', reason: '更新构建依赖'},
                       {files: ['docs/a.md', 'docs/b.md'], reason: '其他 issue 的本地记录'}]
    });
    assert.deepEqual(Array.from(rows, row => [row.file, row.reason]),
        [['build.xml', '更新构建依赖'], ['docs/a.md', '其他 issue 的本地记录'], ['docs/b.md', '其他 issue 的本地记录']]);
    assert.deepEqual(Array.from(context.reviewSupportFiles({})), []);
    assert.deepEqual(Array.from(context.reviewSupportFiles({supportFiles: [{file: '', reason: 'x'}]})), []);
});
