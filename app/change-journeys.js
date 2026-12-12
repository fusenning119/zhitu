'use strict';

// The overview is resolved against the snapshot being read. A missing source
// anchor also removes its incident edges; file membership alone never proves a call.
const changeJourneyIndexes = new WeakMap();
function changeJourney(group, data, changes, side='after') {
    if (!group || !data) return null;
    let index = changeJourneyIndexes.get(data);
    if (!index) {
        const names = new Map(), symbols = new Map();
        data.files.forEach((name, id) => {
            const basename = name.split('/').pop();
            if (!names.has(basename)) names.set(basename, []);
            names.get(basename).push(id);
        });
        data.nodes.forEach((node, id) => {
            if (!['method','statement','xml'].includes(node[0])) return;
            const file = node[3];
            if (!symbols.has(file)) symbols.set(file, []);
            symbols.get(file).push(id);
        });
        index = {names,symbols,comparisons:new WeakMap()};
        changeJourneyIndexes.set(data,index);
    }
    let cached = index.comparisons.get(changes);
    if (!cached) {
        cached = {before:new WeakMap(),after:new WeakMap()};
        index.comparisons.set(changes,cached);
    }
    const journeys=cached[side];
    if (journeys.has(group)) return journeys.get(group);

    const nodes = [], edges = [], locations = new Map();
    for (const section of group.sections) for (const fileIndex of section.files) {
        for (const path of changes[fileIndex].slice(1,3)) locations.set(path,{fileIndex,sectionKey:section.key});
    }
    function anchor(key,title,note,path,fragment,method) {
        const basename = path.split('/').pop();
        const files = (index.names.get(basename)||[]).filter(id =>
            data.files[id]===path || data.files[id].endsWith('/'+path));
        if (files.length!==1) return;
        const file=files[0], source=data.text[file];
        if (typeof source!=='string') return;
        const lines=source.split(/\r?\n/);
        let line, id;
        const symbols=index.symbols.get(file)||[];
        if (method) {
            for (const candidate of symbols) {
                const n=data.nodes[candidate];
                if (n[0]!=='method' || n[1]!==method) continue;
                for (let i=n[4];i<=n[5];i++) if (lines[i-1]?.includes(fragment)) {
                    line=i;id=candidate;break;
                }
                if (line) break;
            }
        } else {
            line=lines.findIndex(s=>s.includes(fragment))+1;
            if (line) id=symbols.find(candidate=>{
                const n=data.nodes[candidate];return n[4]<=line && line<=n[5];
            });
        }
        const location=locations.get(data.files[file]);
        if (!line || (id===undefined && !location)) return;
        nodes.push({key,title,note,...location,id,line});
    }
    function edge(from,to,label) {
        if (nodes.some(n=>n.key===from) && nodes.some(n=>n.key===to)) edges.push({from,to,label});
    }
    function doc(key,title,note,filename,fragment) {
        anchor(key,title,note,'docs/issues/'+preset.slice(6)+'/'+filename,fragment);
    }

    const baseKey=group.presetKey??group.key;
    const preset=group.shenyu || baseKey==='project-workflow' ? baseKey : '';
    if (preset==='ai-vendor-passthrough') {
        anchor('schema','安装选择器表单字段','以 MySQL 升级脚本为例，mode 默认为 converted，管理员可显式选择 passthrough。','db/upgrade/2.7.2-upgrade-2.7.3-mysql.sql','1898454000000000001');
        anchor('save','管理端保存选择器','在同一命名空间进行冲突校验，再更新记录、处理条件并发布变更。','SelectorServiceImpl.java','aiPassthroughSelectorGuard.validate','update');
        anchor('settings','网关接收选择器配置','同步回调解析 selector 的 handle，按选择器标识缓存结果。','AiProxyPluginHandler.java','selectorCachedHandle.cachedHandle','handlerSelector');
        anchor('gateway','业务请求进入网关','订阅当前请求的处理链，插件按网关配置参与执行。','ShenyuWebHandler.java','new DefaultShenyuPluginChain(plugins).execute(exchange)','handle');
        anchor('mode','用匹配的选择器决定模式','读取当前 SelectorData 对应的配置，显式启用 passthrough 才转入原生分支。','AiProxyPlugin.java','handle.isPassthrough()','executeRequest');
        anchor('converted','按代理配置处理普通请求','常规分支解析代理的主配置，再按现有协议处理请求体。','AiProxyPlugin.java','aiProxyConfigService.resolvePrimaryConfig(','executeRequest');
        anchor('prior','内容插件留下处理标记','以 Prompt 为例，在重写正文前将不兼容标记写入这次请求的 exchange。','AiPromptPlugin.java','AiPassthroughPolicy.markIncompatible(exchange)','doExecute');
        anchor('validate','检查同一次请求的冲突','原生分支读取 exchange 标记。通过检查后才构造上游请求。','AiProxyPlugin.java','AiPassthroughPolicy.isIncompatible(exchange)','forwardNative');
        anchor('address','构造厂商原生请求','根据配置的基地址、原始路径与 query 构造目的地址，复制端到端请求头。','AiPassthroughRequest.java','request.setUri(','from');
        anchor('engine','转交目的地址与上传流','将 AiUpstreamRequest 和原始数据流交给 transport；上游响应到达后交给 writer。','AiProxyEngine.java','aiProxyTransport.prepareStreaming(request, upload)','forwardNative');
        anchor('upload','按块上传并接收上游响应','内置 WebClient 发出一次流式上传，返回带响应头和数据流的上游响应。','WebClientAiProxyTransport.java','return exchange(spec.body(','prepareStreaming');
        anchor('response','向调用方写回响应','设置上游状态、复制响应头，再把响应体按块写回客户端。','AiProxyPlugin.java','response.writeAndFlushWith','writeResponse');
        edge('schema','save','表单配置');
        edge('save','settings','选择器更新经配置同步');
        edge('gateway','mode','匹配到 AI Proxy 插件与规则');
        edge('settings','mode','读取匹配选择器的 handle');
        edge('gateway','prior','启用且匹配 Prompt 时');
        edge('mode','validate','passthrough 分支');
        if (nodes.some(n=>n.key==='mode')) edge('mode','converted','常规分支');
        else edge('gateway','converted','匹配到 AI Proxy 插件与规则');
        edge('prior','validate','同一 exchange 的标记');
        edge('validate','address','检查通过');
        edge('address','engine','AiUpstreamRequest 与上传流');
        edge('engine','upload','内置 transport 实现');
        edge('upload','response','响应经 Engine 的 writer 回调');
    } else if (preset==='issue-8126') {
        doc('spec','默认配置的更新约定','查看该 Issue 对坏配置、禁用及恢复的约定。','spec.md','#');
        anchor('validate','先校验候选配置','解析结果保存在局部变量中，校验失败时记录原因并返回。','AiProxyPluginHandler.java','validateConfig(candidate)','handlerPlugin');
        anchor('publish','发布有效配置','只有通过校验的候选值才会执行这次赋值。','AiProxyPluginHandler.java','globalConfig = candidate','handlerPlugin');
        anchor('read','业务请求取得配置副本','读取已发布的 globalConfig，为请求创建局部副本。','AiProxyPluginHandler.java','snapshot = globalConfig','getGlobalConfig');
        edge('spec','validate','规范对应的源码');edge('validate','publish','校验通过');edge('publish','read','globalConfig');
    } else if (preset==='issue-8284') {
        doc('spec','核对操作与工具是否一一对应','Issue 记录了含多个 path 或 method 的 Swagger 输入以及验收范围。','spec.md','当前源码证据');
        anchor('import','管理端接收 Swagger 导入','控制器把导入请求交给服务。','SwaggerImportController.java','importMcpConfig(request)','importMcpConfig');
        anchor('tool','按 operation 组装工具','服务遍历各工具，传入 URL 和完整的 OpenAPI 文档。','SwaggerImportServiceImpl.java','McpToolsRegisterDTOGenerator.generateRegisterDTO','buildMcpToolRegisterDTO');
        anchor('config','为工具生成请求配置','DTO 生成器将 OpenAPI 文档和请求配置交给下一层。','shenyu/register/mcp/generator/McpToolsRegisterDTOGenerator.java','McpRequestConfigGenerator.generateRequestConfig','generateRegisterDTO');
        anchor('path','检查 path 的选择方式','观察循环选择 path 时的 break，再看随后的 method 选择。','shenyu/register/mcp/generator/McpRequestConfigGenerator.java','break;','generateRequestConfig');
        edge('spec','import','文档指向的入口');edge('import','tool','导入服务生成工具');edge('tool','config','传递 OpenAPI 文档');edge('config','path','调用请求配置生成器');
    } else if (preset==='issue-8417') {
        doc('spec','凭证错误的备用目标策略','查看哪些上游错误可以进入备用目标及其验收条件。','spec.md','fallback');
        doc('implementation','查看对错误分类与备用切换的修改','实施记录列出配置、错误分类、决策与测试的改动。','implementation.md','## 实际改动');
        doc('verify','核对受影响模块的结果','检查对应提交在记录中执行的模块验证。','implementation.md','### 受影响模块完整 verify');
        doc('ci','定位 CI 中的超时','这些诊断记录来自该 Issue 的验证过程。','context.md','最新 CI 阻塞');
        doc('local','本机重复 CI 前置序列','重复设置测试环境、调用原加解密用例并清理。','local-repro/TimeoutReproductionTest.java','test.testWhenDecryptionOrEncryptionIsFailed(');
        doc('linux','在 Linux 客户端重复测试','Linux 入口按命令参数指定轮数，连接测试网关并执行原断言。','local-repro/LinuxReproduction.java','test.testWhenDecryptionOrEncryptionIsFailed(');
        doc('result','对照实验结果','记录区分了已执行的本地样本、CI 环境差异与仍待验证的原因。','local-repro/result.md','本地未复现');
        edge('spec','implementation','需求与实施记录');edge('implementation','verify','模块验证');edge('implementation','ci','后续 CI 诊断');edge('ci','local','本机诊断');edge('ci','linux','容器诊断');edge('local','result','实验结果');edge('linux','result','实验结果');
    } else if (preset==='issue-8419') {
        doc('spec','区分三种客户端基线','贡献指南需要区分历史版本、当前主仓库与外部迁移候选。','spec.md','外部迁移候选');
        doc('candidate','核对外部迁移候选','查阅计划中迁移候选的固定版本与构建命令。','plan.md','### 外部迁移候选');
        doc('main','核对主仓库 MCP 示例','读当前主仓库示例的 JDK、模块范围与验证命令。','plan.md','### 当前主仓库 MCP 示例');
        doc('verify','查看实际构建记录','实施记录列出执行过的构建与验证结果。','implementation.md','## 构建验证');
        edge('spec','candidate','迁移候选');edge('spec','main','主仓库');edge('candidate','verify','对照实际验证');edge('main','verify','对照实际验证');
    } else if (preset==='issue-8455') {
        doc('spec','响应体空闲超时的需求','规范记录如何单独约束一条规则的响应体空闲时间。','spec.md','## Intended behavior');
        anchor('read','连接上的读取超时','当前实现可在连接上安装独立的 ReadTimeoutHandler。','HttpClientFactory.java','new ReadTimeoutHandler(','configureClient');
        anchor('response','HTTP 客户端响应超时','同一个客户端工厂还设置 responseTimeout。','HttpClientFactory.java','httpClient.responseTimeout(','configureClient');
        doc('plan','查看按规则区分的设计','对照计划中提出的作用范围、资源所有权与验收。','plan.md','streamIdleTimeout');
        edge('spec','read','规范引用的现有行为');edge('spec','response','规范引用的现有行为');edge('spec','plan','实施计划');
    } else if (preset==='metadata-permission') {
        anchor('dispatch','根据元数据 id 区分操作','空白 id 进入创建分支，已有 id 进入修改分支。','MetaDataServiceImpl.java','StringUtils.isBlank(metaDataDTO.getId())','createOrUpdate');
        anchor('permission','检查本次写权限','创建和修改分别检查当前主体的 add 或 edit 权限。','MetaDataServiceImpl.java','getSubject().checkPermission','createOrUpdate');
        anchor('create','新增元数据记录','检查路径后插入新的元数据记录。','MetaDataServiceImpl.java','metaDataMapper.insert(metaDataDO)','create');
        anchor('edit','修改元数据记录','检查同一命名空间中的路径，再更新对应记录。','MetaDataServiceImpl.java','metaDataMapper.update(metaDataDO)','update');
        anchor('denied','测试权限不足的分支','测试构造不具备写权限的主体，验证拒绝创建与修改。','MetaDataServiceTest.java','doThrow(new UnauthorizedException())','testNoPermissionRejectsCreateAndUpdate');
        if (nodes.some(n=>n.key==='permission')) {
            edge('dispatch','permission','操作决定权限');edge('permission','create','具有创建权限');
            edge('permission','edit','具有编辑权限');edge('denied','permission','测试模拟拒绝');
        } else {edge('dispatch','create','id 为空');edge('dispatch','edit','id 已设置');}
    } else if (preset==='admin-console') {
        const page='shenyu-admin/src/main/resources/static/index.html', html=data.text[data.files.indexOf(page)]||'';
        anchor('page','加载控制台页面','查看模板从哪些资源启动这个版本的前端。',page,'type="module"');
        for (const [key,regex,title,relation] of [
            ['entry',/<script\b[^>]*src="(\.\/[^"]+\.js)"/,'执行前端入口','script src'],
            ['style',/<link\b[^>]*href="(\.\/[^"]+\.css)"/,'加载控制台样式','link href']
        ]) {
            const ref=html.match(regex)?.[1];
            if (!ref) continue;
            const path=page.slice(0,page.lastIndexOf('/')+1)+ref.slice(2);
            anchor(key,title,'HTML 在此快照中直接引用 '+ref.slice(2)+'。',path,'');
            edge('page',key,relation);
            if (key==='entry') {
                const script=data.text[data.files.indexOf(path)]||'';
                const pages={Login:'登录页',Home:'首页',McpServer:'MCP 服务管理页'};
                for (const hit of script.matchAll(/import\(\s*["'](\.\/(Login|Home|McpServer)-[\w-]+\.js)["']\s*\)/g)) {
                    const pageKey='chunk-'+hit[2];
                    if (nodes.some(n=>n.key===pageKey)) continue;
                    const chunk=path.slice(0,path.lastIndexOf('/')+1)+hit[1].slice(2);
                    anchor(pageKey,pages[hit[2]],'入口代码通过动态 import 加载该页面的构建产物。',chunk,'');
                    edge('entry',pageKey,'动态 import');
                }
            }
        }
    } else if (preset==='project-workflow') {
        anchor('scope','确定修改范围','对照本次变更中的修改边界。','AGENTS.md','### 修改边界');
        anchor('review','按 Issue 阶段审阅','该节列出计划、实现和复查各阶段的约定。','AGENTS.md','### 每个 issue 独立执行四个阶段');
        edge('scope','review','同一份协作说明');
    }
    if(group.steps?.length)addReviewLandmarks(group.steps,data,changes,side,locations,nodes,edges);
    // Generic comparisons can identify a component or a file without proving
    // a relationship between different sections. Leave these nodes unconnected.
    if (!nodes.length) for (const section of group.sections) {
        nodes.push({key:section.key,title:section.title,note:section.files.length+' 个变更文件',
            sectionKey:section.key});
    }
    const result = {nodes,edges};
    journeys.set(group,result);
    return result;
}

function addReviewLandmarks(steps,data,changes,side,locations,nodes,edges){
    const presetNodes=nodes.slice(),selected=new Map();
    for(const [position,step] of steps.entries()){
        const location=locations.get(step.file),change=location && changes[location.fileIndex];
        const presence=change?.[0]==='D'?'before':change?.[0]==='A'?'after':null;
        if(presence && side!==presence)continue;
        // Line numbers belong to one source version. Symbols resolve afresh on each side.
        const stepSide=step.side??(step.line!=null ? presence??'after' : null);
        if(stepSide && stepSide!==side)continue;
        const path=change ? change[side==='before'?1:2] : step.file;
        const file=data.files.indexOf(path);
        if(file<0 || typeof data.text[file]!=='string')continue;
        const id=step.symbol ? guideAnchor(path,step.symbol) : null;
        if(step.symbol && !Number.isInteger(id))continue;
        const symbol=Number.isInteger(id)?data.nodes[id]:null;
        const line=step.line??symbol?.[4]??1;
        if(step.line!=null && (line<1 || (symbol ? line<symbol[4] || line>symbol[5] :
                line>data.text[file].split('\n').length)))continue;
        // Preserve the old semantic card when it already opens the same declaration or line.
        const original=presetNodes.find(n=>symbol ? n.id===id && (step.line==null || n.line===line) :
            location && n.fileIndex===location.fileIndex && n.line===line);
        const mark=original??{key:'step:'+position,title:step.title,note:step.note??'',
            ...location,file,id,line,wholeSymbol:!!symbol && step.line==null,wholeFile:!symbol && step.line==null};
        if(!original)nodes.push(mark);
        if(symbol){
            if(!selected.has(id))selected.set(id,new Set());
            selected.get(id).add(mark);
        }
    }
    // Several stops can share a method. Draw a call only when each endpoint is identifiable.
    function endpoint(id,line){
        const candidates=selected.get(id);
        if(!candidates)return;
        if(candidates.size===1)return candidates.values().next().value;
        const precise=[...candidates].filter(mark=>mark.line===line);
        return precise.length===1?precise[0]:undefined;
    }
    const drawn=new Set(edges.map(e=>JSON.stringify([e.from,e.to,e.label])));
    if(selected.size)for(const [source,target,label,,callLine] of data.edges){
        const from=endpoint(source,callLine),to=endpoint(target,data.nodes[target][4]);
        if(!from || !to || from.key===to.key)continue;
        const key=JSON.stringify([from.key,to.key,label]);
        if(!drawn.has(key)){edges.push({from:from.key,to:to.key,label});drawn.add(key)}
    }
}
