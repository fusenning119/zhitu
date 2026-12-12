// Names describe ShenYu capabilities. Snapshot node IDs and edges always come from the index.
const adminAreas = {
    '路由配置':{Selector:'选择器',Rule:'规则',ProxySelector:'代理选择器',Plugin:'插件',PluginHandle:'插件配置项',NamespacePlugin:'命名空间插件'},
    '后台管理':{Namespace:'命名空间',DashboardUser:'用户',Permission:'权限',DataPermission:'数据权限',Role:'角色',Resource:'菜单与资源',OperationRecordLog:'操作日志',Platform:'登录与平台信息',Index:'首页',ShenyuDict:'数据字典',Paged:'分页查询'},
    'API 与应用管理':{Api:'API',Tag:'标签',TagRelation:'API 标签关系',SwaggerImport:'接口导入',MetaData:'元数据',AppAuth:'应用授权',AppAuthLifecycle:'授权生命周期',Sandbox:'沙箱调试',Detail:'详情配置',Field:'字段配置',MockRequestRecord:'模拟请求记录'},
    'AI 网关':{AgentGatewayOpenApi:'Agent 接口配置',AiProxyApiKey:'代理密钥'},
    '注册发现与同步':{Discovery:'服务发现',DiscoveryUpstream:'上游实例',Registry:'注册中心',RegistrationFencing:'注册写入控制',ShenyuClientHttpRegistry:'客户端注册',ClusterDataChangedEvent:'集群变更通知',Config:'配置订阅',ConfigsExportImport:'配置导入导出'},
    '运维与监控':{AlertReceiver:'告警接收人',AlertReport:'告警上报',Instance:'网关实例',ScalePolicy:'伸缩策略',ScaleRlue:'伸缩规则'}
};
const pluginNames={
    AiProxy:'转发 AI 请求',AiPrompt:'处理提示词',AiTokenLimiter:'限制 Token 用量',AiRequestTransformer:'转换 AI 请求',
    AiResponseTransformer:'转换 AI 响应',AgentGateway:'代理 Agent 请求',McpServer:'处理 MCP 请求',Divide:'分发 HTTP 请求',
    Sign:'校验签名',Jwt:'校验 JWT',BasicAuth:'执行基础认证',KeyAuth:'校验访问密钥',OAuth2:'处理 OAuth2 认证',
    Waf:'过滤防火墙规则',PiiDetection:'检测个人信息',SensitiveWord:'检测敏感词',RateLimiter:'限制请求速率',
    Sentinel:'执行 Sentinel 流控',Resilience4J:'处理熔断与降级',WebSocket:'转发 WebSocket 请求',Grpc:'转发 gRPC 请求',
    Mock:'返回模拟响应',Redirect:'重定向请求',Rewrite:'重写请求路径',Cache:'处理缓存',ModifyResponse:'修改响应',
    GeneralContext:'构建请求上下文',ContextPath:'处理上下文路径',ParamMapping:'映射请求参数',Request:'处理请求参数',LoggingConsole:'输出控制台日志'
};
const ownerActions={
    ConfigsExportImport:{exportConfigsBySelectors:'按选择器导出配置',exportConfigsByNamespace:'按命名空间导出配置',exportConfigs:'导出配置',importConfigs:'导入配置'},
    AppAuth:{apply:'申请应用授权',updateSk:'更新应用密钥',syncData:'同步授权数据',detailPath:'查看授权路径',updateDetailPath:'更新授权路径'},
    Platform:{loginDashboardUser:'登录管理后台',queryEnums:'查询枚举',info:'查看平台信息'},
    AgentGatewayOpenApi:{preview:'预览接口配置',apply:'应用接口配置'},
    Plugin:{configurationContracts:'查看插件配置约定',activePluginSnapshot:'查看生效的插件快照'},
    ShenyuClientHttpRegistry:{registerMetadata:'注册元数据',registerURI:'注册服务地址',registerApiDoc:'注册接口文档',registerDiscoveryConfig:'注册服务发现配置',registerMcpTools:'注册 MCP 工具',offline:'下线服务'},
    DashboardUser:{modifyPassword:'修改密码',revokeTokens:'撤销登录令牌',checkUserPassword:'校验用户密码'}
};
function featureAction(row,owner,noun) {
    const name=node(row.id)[1], special=ownerActions[owner]?.[name];
    if(special)return special;
    if(row.title!==row.route && row.title!==row.owner)return row.title;
    const actions=[[/^createOrUpdate|^saveOrUpdate/,'新建或更新'],[/^batchEnabled/,'批量设置启用状态 · '],
        [/^batchDelete/,'批量删除'],[/^(create|add|insert)/,'新增'],[/^(edit|modify|update)/,'更新'],
        [/^(delete|remove)/,'删除'],[/^(detail|findById|get.*Detail)/,'查看详情 · '],[/^(query|list|findPage|selectAll|findAll)/,'查询'],
        [/^sync/,'同步'],[/^register/,'注册'],[/^enabled/,'设置启用状态 · ']];
    if(name==='main')return '启动'+noun;
    for(const [pattern,verb] of actions)if(pattern.test(name))return verb+noun;
    return row.title;
}
function featureRow(row) {
    const n=node(row.id), cls=n[2]>=0?node(n[2])[1]:'', owner=cls.replace(/Controller$/,'');
    const path=state.data.files[n[3]], module=row.module;
    let area,section;
    if(module==='shenyu-admin'){
        for(const [label,items] of Object.entries(adminAreas))if(items[owner]){area=label;section=items[owner];break}
        if(!area){area='后台管理';section=n[7]==='main'?'后台启动':'后台事件与初始化'}
    }else if(module==='shenyu-web'){
        area='网关请求处理';
        section=cls==='ShenyuWebHandler'?'请求入口与插件链':cls.startsWith('Local')?'本地配置管理':/Endpoint/.test(cls)?'诊断与管理端点':'回退与生命周期';
    }else if(module==='shenyu-examples'||module==='shenyu-integrated-test'){
        area=module==='shenyu-examples'?'接入示例':'集成验证';
        const sub=path.split('/src/')[0].split('/').pop();
        section=sub.replace(/^shenyu-(examples?|integrated-test)-?/,'').replaceAll('-',' ').toUpperCase();
    }else if(/client|sync-data|register-center|admin-listener/.test(module)){
        area='注册发现与同步';section=module.includes('sync-data')?'网关订阅配置':module.includes('admin-listener')?'发布配置变更':'客户端注册与心跳';
    }else if(module.startsWith('shenyu-bootstrap')){area='网关请求处理';section='启动网关'}
    else if(module==='.github'||module==='docs'){area='开发与验证';section=module==='docs'?'性能与问题复现':'持续集成'}
    else{area='启动与扩展';section=row.group}
    return {...row,area,section,label:featureAction(row,owner,section)};
}
const featureCache=new WeakMap();
function hasProjectScope(guide){
    const coverage=guide?.coverage;
    if(guide?.scope!==undefined && guide.scope!=='project')return false;
    if(coverage?.scope!==undefined && coverage.scope!=='project')return false;
    return !coverage?.exceptions?.some(item=>item.status!=='support' || item.entries?.length);
}
function projectGuide(){
    const graph=graphSide==='before'?catalog.baseGraphs?.[version.base]:version.graph;
    const primary=catalog.guide, reviewing=!!(catalog.review || catalog.reviewVersion || primary?.review);
    const tree=graphSide==='before'?catalog.versions.find(v=>v.graph===graph)?.tree:version.tree;
    if(!catalog.guidesByGraph){
        const boundTree=primary?.coverage?.tree;
        if(reviewing && !boundTree)return;
        return (!boundTree || boundTree===tree) && hasProjectScope(primary)?primary:undefined;
    }
    const guide=catalog.guidesByGraph[graph];
    if(!guide)return reviewing?undefined:catalog.draftGuidesByGraph?.[graph];
    if(!hasProjectScope(guide))return;
    if(guide.scope==='project')return guide;
    // Older catalogs kept coverage on the primary guide only.
    if(tree && primary?.coverage?.tree===tree && !hasProjectScope(primary))return;
    return guide;
}
function usesShenyuGuide(){
    return catalog.profile?catalog.profile==='shenyu':catalog.repo?.toLowerCase()==='shenyu';
}
// The file disambiguates duplicate class names in different modules. A field's
// indexed signature describes its type, so identify fields by declaring owner.
function guideAnchor(file,symbol){
    if(!file || !symbol)return null;
    const ids=state.byFile.get(pathsIndex.get(file))||[];
    let found=null;
    for(const id of ids){
        const n=node(id);
        if(n[0]==='var'||n[0]==='lambda')continue;
        const name=n[0]==='field' && n[2]>=0?node(n[2])[6]+'#'+n[1]:n[6];
        if(name!==symbol)continue;
        if(found!==null)return null;
        found=id;
    }
    return found;
}
function guideLocation(row){
    const file=pathsIndex.get(row.file);
    const id=row.symbol?guideAnchor(row.file,row.symbol):null;
    const declaration=id===null?null:node(id);
    const line=row.line??declaration?.[4]??1;
    const text=state.data.text[file];
    const found=typeof text==='string' && Number.isInteger(line) && line>0 &&
        (row.line==null || line===1 || line<=text.split('\n').length);
    if(row.symbol){
        if(!declaration || !found || line<declaration[4] || line>declaration[5])return {id:null,line:null};
        return {id,line};
    }
    return {id:null,file:found?file:null,line,wholeFile:row.line==null};
}
function hasGuideLocation(location){
    return Number.isInteger(location?.id) || Number.isInteger(location?.file);
}
function genericFeatures(){
    const entries=entryCatalog();
    if(entries.length)return entries.map(row=>({...row,area:row.group,section:row.module,label:row.title}));
    // A Java library can have no process or HTTP entry point.
    return state.symbolIds.filter(id=>node(id)[0]==='method' && !isTest(id)).map(id=>{
        const n=node(id), owner=n[2]>=0?node(n[2])[6]:state.data.files[n[3]];
        return {id,area:'库方法',section:owner,label:displayName(id),owner:n[6]};
    });
}
function projectFeatures(){
    if(featureCache.has(state.data))return featureCache.get(state.data);
    const rows=usesShenyuGuide()?shenyuFeatures():genericFeatures();
    const guide=projectGuide()?.features;
    if(guide?.length){
        // Keep the original clickable path. One declaration can implement more
        // than one operation, and two lines in the same method can be distinct stops.
        const indexed=new Map(rows.map(row=>[row.id,row]));
        function menuKey(row){
            const target=Number.isInteger(row.id)?['node',row.id]:['file',row.file??row.owner];
            const line=row.sourceLine??(Number.isInteger(row.id)?node(row.id)[4]:row.line);
            return JSON.stringify([row.area,row.section,row.label,target,line]);
        }
        const seen=new Set(rows.map(menuKey));
        for(const item of guide){
            const location=guideLocation(item), action=indexed.get(location.id);
            const row={...action,...location,area:item.area,section:item.section,label:item.label,guided:true,
                route:action?.route||action?.owner,owner:item.symbol||item.file,sourceLine:item.line};
            const key=menuKey(row);
            if(!seen.has(key)){seen.add(key);rows.push(row)}
        }
    }
    featureCache.set(state.data,rows);return rows;
}
function shenyuFeatures(){
    const rows=entryCatalog().map(featureRow);
    const gateway=rows.find(r=>node(r.id)[6].includes('.ShenyuWebHandler#handle('));
    if(gateway){
        const tree=downstreamIndex(gateway.id);
        for(const id of tree.ids){
            const n=node(id);
            if(n[0]!=='method'||n[1]!=='doExecute'||n[2]<0)continue;
            const owner=node(n[2])[1].replace(/Plugin$/,'');
            if(!pluginNames[owner])continue;
            const ai=/^(Ai|Mcp|Agent)/.test(owner);
            rows.push({id,entry:gateway.id,area:ai?'AI 网关':'网关请求处理',section:ai?'AI 与 MCP 插件':'请求处理插件',
                label:pluginNames[owner],title:pluginNames[owner],owner:entryLabel(id),route:'',module:'shenyu-plugin'});
        }
    }
    return rows;
}
let menuPath={reading:[],changes:[]};
const featureOrder=['网关请求处理','路由配置','AI 网关','后台管理','API 与应用管理','注册发现与同步','运维与监控'];
function menuBack(box,key){
    const path=menuPath[key];
    if(!path.length)return;
    box.append(action('‹ '+(path.length===1?'全部功能':path[0]),()=>{path.pop();left()},'chip'));
    box.append(make('strong',path.join(' › '),'menu-crumb'));
}
function featureMenu(box,rows,key,open){
    const path=menuPath[key];
    const matches=rows.filter(r=>(!path[0]||r.area===path[0])&&(!path[1]||r.section===path[1]));
    if(path.length<2){
        const field=path.length?'section':'area',counts=new Map();
        for(const row of matches)counts.set(row[field],(counts.get(row[field])||0)+1);
        const rank=name=>featureOrder.includes(name)?featureOrder.indexOf(name):100;
        const original=new Set(matches.filter(row=>!row.guided).map(row=>row[field]));
        const folders=[...counts].sort(([a],[b])=>{
            if(original.has(a)!==original.has(b))return original.has(a)?-1:1;
            return original.has(a)?rank(a)-rank(b)||a.localeCompare(b,'zh-CN'):0;
        });
        for(const [label,count] of folders){
            const btn=action('',()=>{path.push(label);left()},'feature-folder');
            btn.append(make('b',label),make('small',String(count)),make('span','›'));box.append(btn);
        }
    }else{
        paged(box,matches,r=>{
            const missing=r.guided && !hasGuideLocation(r);
            const button=item(box,r.label,missing?'本版本未定位源码 · '+r.owner:r.route||r.owner||'',()=>open(r));
            button.disabled=missing;
        },40);
    }
    if(!matches.length)hint(box,'当前版本在这里没有可读条目。');
}

// Surface edits with no callable entry as well, including docs, configuration and tests.
function editTopic(path){
    if(path.startsWith('docs/issues/'))return ['问题记录与设计','Issue #'+path.split('/')[2]];
    if(/(^|\/)src\/test\//.test(path))return ['测试与验证',usesShenyuGuide() && path.includes('ai-proxy')?'AI 代理测试':'模块测试'];
    if(path.startsWith('db/'))return ['数据库维护',path.includes('/upgrade/')?'版本升级':'初始化'];
    if(path.startsWith('docs/')||path.endsWith('.md'))return ['开发与验证','项目文档'];
    if(usesShenyuGuide() && path.includes('ai-proxy'))return ['AI 网关','代理配置与实现'];
    if(usesShenyuGuide() && path.startsWith('shenyu-admin/'))return ['后台管理','后台实现与资源'];
    return ['工程与资源',/\.(?:yml|yaml|properties|xml|toml)$/.test(path)?'构建与配置':'其他变更'];
}
function changeFeatures(model){
    if(model.features)return model.features;
    const rows=projectFeatures().filter(r=>model.reachable.has(r.id));
    const seen=new Set(),queue=model.entries.map(r=>r.id);
    for(const id of queue)seen.add(id);
    for(let j=0;j<queue.length;j++)for(const ei of adjacency(queue[j],false)){
        const edge=state.data.edges[ei],id=edge[1];
        if(edge[2].startsWith('Mapper 同表'))for(const statement of model.tableTargets.get(id)||[])seen.add(statement);
        if(!seen.has(id)&&!isTest(id)){seen.add(id);queue.push(id)}
    }
    const represented=new Set();
    for(const [id,index] of model.targets){
        represented.add(index);
        if(seen.has(id) && node(id)[0]!=='statement')continue;
        const path=state.data.files[node(id)[3]], [area,section]=editTopic(path);
        const dialect=path.match(/(?:db\/init\/|[-.])(mysql|oracle|pg|h2|ob|og)(?:\/|\.sql$)/i)?.[1];
        rows.push({area,section,id,direct:true,label:entryLabel(id),owner:(dialect?dialect.toUpperCase()+' · ':'')+'改动节点 · '+(labels[node(id)[0]]||node(id)[0])});
    }
    changes.forEach((ch,index)=>{
        if(represented.has(index))return;
        const path=ch[2]||ch[1], [area,section]=editTopic(path),name=path.split('/').pop();
        const names={'context.md':'问题背景','implementation.md':'实现说明','spec.md':'需求说明','plan.md':'实现计划','optimization.md':'优化记录','AGENTS.md':'项目协作说明'};
        rows.push({area,section,diffIndex:index,label:names[name]||name,owner:'查看变更 · '+ch[0]});
    });
    model.features=rows;return rows;
}

function showMenuCanvas(){
    clearReadingCanvas();
    state.points.clear();state.fileGraph=null;state.sqlView=null;state.active=-1;state.edge=null;
    fileId=null;changeId=null;relationInfo=null;focusLine=null;state.history=[];
    drawGraph();$('routes').hidden=true;$('insTabs').hidden=true;$('detail').replaceChildren();
    $('kind').textContent=tab==='changes'?'变更功能':'项目功能';
    $('title').textContent='选择要阅读的功能';$('path').textContent='';
    setSourceCanvas('overview');
    const prompt=make('p',tab==='changes'?'在左侧选择要审阅的变更。':'在左侧选择功能，查看它的调用链。','reading-prompt');
    $('sourceContext').replaceChildren(prompt);
}
