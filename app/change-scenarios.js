'use strict';

// One file belongs to one main review section. The index into the original Git
// comparison is preserved for every file (including renames and binary patches).
function reviewFileSection(path) {
    if (/(^|\/)(src\/test|tests?|__tests__)(\/|$)|(?:Test|Spec)\.[^.]+$/.test(path)) return ['tests','验证与测试'];
    if (/\.sql$/i.test(path)) return ['database','数据库变更'];
    if (/\.(md|rst|adoc)$/i.test(path)) return ['docs','说明与设计'];
    if (/\.(yaml|yml|toml|properties|ini)$/i.test(path)) return ['configuration','配置变更'];
    return ['implementation','实现与资源'];
}

function reviewForVersion(catalog, version) {
    const scope=catalog.reviewVersion;
    if (scope && (scope.tree!==version?.tree || scope.base!==version?.base))return catalog.flowReviews?.[version?.diff]??null;
    return catalog.review ?? catalog.flowReviews?.[version?.diff] ?? catalog.guide?.review;
}

function buildChangeScenarios(changes, catalog = {}, version) {
    const groups = new Map();
    function add(key,title,summary,section,label,index) {
        if(!groups.has(key))groups.set(key,{key,title,summary,sections:new Map()});
        const sections=groups.get(key).sections;
        if(!sections.has(section))sections.set(section,{key:section,title:label,files:[]});
        sections.get(section).files.push(index);
    }
    const paths=changes.map(row=>row[2]||row[1]);
    const shenyu=(catalog.profile ?? catalog.repo) === 'shenyu';
    const review=reviewForVersion(catalog,version);
    const guides=Array.isArray(review?.groups) ? review.groups : [];
    const issueTitles={
        '8126':'保留可用的 AI 代理配置',
        '8284':'核对 Swagger 导入 MCP 工具的操作映射',
        '8417':'审阅凭证失败后的备用目标切换',
        '8419':'明确 Java 客户端的贡献与迁移要求',
        '8455':'评估按规则设置响应体空闲超时'
    };
    const nativeKey='ai-vendor-passthrough';
    const nativeSections=[
        ['spec','理解需求与协议边界'],['schema','安装或升级透传配置字段'],
        ['guard','保存选择器并校验配置冲突'],['settings','解析当前匹配的代理配置'],
        ['governance','识别请求体处理与透传的冲突'],['request','选择透传路径与上游地址'],
        ['transport','流式上传与上游 HTTP 交换'],['usage','读取响应模式与用量'],
        ['tests','核对透传、授权与传输行为']
    ];
    const nativeTitle='AI 网关转发厂商原生请求';
    function addNative(section,index){
        const label=nativeSections.find(([key])=>key===section)[1];
        add(nativeKey,nativeTitle,'沿选择器配置、请求转发和上游传输阅读相关改动。','native-'+section,label,index);
    }
    // For shared classes which serve several features, only bind changes with a
    // matching diff hunk in a comparison that also touches native passthrough.
    const hasNative=shenyu && paths.some(path=>/\/AiPassthrough(Request|SelectorGuard|Policy)\.java$|ai-proxy-vendor-passthrough\/spec\.md$/.test(path));
    function nativeSection(path,patch) {
        if(!shenyu)return null;
        if(/^docs\/issues\/8454\/|^issue-spec\/specs\/ai-proxy-vendor-passthrough\//.test(path))return 'spec';
        if(/\.sql$/i.test(path) && /vendor-native requests|1898454000000000001/.test(patch) && /plugin_handle/i.test(patch))return 'schema';
        if(!/^shenyu-[^/]+\//.test(path))return null;
        const name=path.split('/').pop();
        const explicitNative=/passthrough|forwardNative|nativeDisconnect|useNativeSelector|nativeClientCredentials/i.test(name+'\n'+patch);
        if(path.includes('/src/test/')){
            if((explicitNative && (path.includes('/shenyu-plugin-ai')||path.includes('starter-plugin-ai-proxy')||/AiPassthrough|AiProxyHandle|useNativeSelector/.test(patch))) || (hasNative && (
                (name==='AiProxyFallbackAuthorizationTest.java' && patch.includes('+            StepVerifier.create(plugin.doExecute(')) ||
                (name==='AiProxySelectorValidationTest.java' && /selector/i.test(patch)) ||
                (name==='AiProxyPluginHandlerTest.java' && /testSelectorResolutionUsesTheMatchedUpdate/.test(patch)) ||
                (/^WebClientAiProxyTransport/.test(name) && /prepareStreaming|firstChunkReceived/.test(patch))
            )))return 'tests';
            return null;
        }
        if(name==='README.md' && explicitNative && path.includes('shenyu-plugin-ai-proxy/'))return 'spec';
        if(path.startsWith('shenyu-admin/') && (explicitNative || (hasNative &&
            /selectBySelectorIdsForUpdate|findByPluginIdsAndNamespaceIdForUpdate|AiProxyHandle\.fromSelectorHandle/.test(patch))))return 'guard';
        if(/AiPassthroughPolicy|PiiDetectionPlugin|AiPromptPlugin|AiRequestTransformerPlugin|AiResponseTransformerPlugin|SensitiveWordPlugin/.test(name) && explicitNative)return 'governance';
        if(name==='AiProxyHandle.java' && explicitNative)return 'settings';
        if(hasNative && name==='AiProxyPluginHandler.java' && /resolveSelectorHandle|fromSelectorHandle/.test(patch))return 'settings';
        if(hasNative && ['AiRequestObservation.java','AiUpstreamUsageTap.java'].includes(name) && /eventStream|input_tokens/.test(patch))return 'usage';
        if(hasNative && ['UriUtils.java','AiProxyConfigValidator.java'].includes(name) && /parseHttpEndpoint/.test(patch))return 'request';
        if(['AiProxyTransport.java','WebClientAiProxyTransport.java','AiProxyPluginConfiguration.java'].includes(name) &&
            (explicitNative || (hasNative && /streamingClient|prepareStreaming/.test(patch))))return 'transport';
        if(['AiProxyEngine.java','AiProxyPlugin.java','AiPassthroughRequest.java'].includes(name) && explicitNative)return 'request';
        return null;
    }
    function issueSection(rest) {
        if(rest.startsWith('local-repro/')){
            if(/\.java$|\.py$|compose\.yml$/.test(rest))return ['reproduce','运行 CI 超时复现与诊断'];
            if(/\.log\.gz$|results?\./.test(rest))return ['evidence','读取复现日志与结果'];
            return ['environment','核对复现环境'];
        }
        if(/^(publication|submission)|^pr-|commit-message|issuespec-publication/.test(rest))return ['review','审阅草案、验收与提交记录'];
        if(rest==='provider-credential-errors.md')return ['providers','对照供应商凭证错误'];
        if(/implementation|optimization/.test(rest))return ['implementation','实现与验证记录'];
        return ['scope','问题背景、需求与计划'];
    }
    function staticSection(name){
        if(/^(Login|AppAuth|ApiKeys|AuthButton|Permission|Resource|Role|User)-/.test(name))return ['access','登录、用户与权限'];
        if(/^(Plugin|Namespace|Selector|Rule|Metadata|Discovery|Instance|Mcp|ApiDoc|Dict)/.test(name))return ['settings','网关配置页面'];
        if(/^(Home|BasicLayout|403|404|500)-|^index\.html$/.test(name))return ['navigation','控制台入口、布局与错误页'];
        return ['components','页面组件与构建资源'];
    }
    changes.forEach((row,index)=>{
        const path=paths[index], name=path.split('/').pop(), patch=row[3]||'';
        const native=nativeSection(path,patch);
        if(native){addNative(native,index);return}
        const issue=/^docs\/issues\/(\d+)\/(.+)$/.exec(path);
        if(issue){
            const [section,label]=shenyu ? issueSection(issue[2]) : reviewFileSection(path);
            const title=(shenyu && issueTitles[issue[1]])||'问题记录';
            add('issue-'+issue[1],title+' · #'+issue[1],'此项收录本次比较中该 Issue 目录下的改动。',section,label,index);
            return;
        }
        if(shenyu && path.startsWith('shenyu-admin/src/main/resources/static/')){
            const [section,label]=staticSection(name);
            add('admin-console','更新管理控制台资源','对照控制台发布包中新增、替换、删除或重命名的资源。',section,label,index);
            return;
        }
        if(shenyu && path.startsWith('shenyu-admin/') && /\/MetaDataService(?:Impl|Test)\.java$/.test(path) &&
            /system:meta:|checkPermission|Subject/.test(patch)){
            const test=path.includes('/src/test/');
            add('metadata-permission','校验元数据创建和编辑权限','查看管理端对创建、编辑权限的检查及对应测试。',
                test?'tests':'checks',test?'验证授权分支':'区分创建与修改',index);
            return;
        }
        if(name==='AGENTS.md'){
            add('project-workflow','维护项目协作约定','查看本次比较中项目对开发与审阅流程的说明。','instructions','协作说明',index);
            return;
        }
        // Unknown business intent is grouped by the visible project component.
        const parts=path.split('/'), area=parts.length>1?parts[0]:'';
        const [section,label]=reviewFileSection(path);
        add('component:'+area,area?area+' 的变更':'项目根目录变更','按当前比较中的范围整理，可打开对应的代码或原始差异。',section,label,index);
    });
    const ordered=[...groups.values()];
    ordered.sort((a,b)=>Number(b.key===nativeKey)-Number(a.key===nativeKey));
    const baseline=ordered.map(group=>{
        let sections=[...group.sections.values()];
        if(group.key===nativeKey){
            const ranks=new Map(nativeSections.map(([key],i)=>['native-'+key,i]));
            sections.sort((a,b)=>ranks.get(a.key)-ranks.get(b.key));
        }
        return {...group,sections,shenyu};
    });
    const flowReview=Array.isArray(review?.supportFiles) || guides.some(group=>group.scenarioId);
    if (!guides.length) return flowReview?[]:baseline;

    const ownersByPath=new Map();
    for(const [index,guide] of guides.entries()){
        if(typeof guide?.title!=='string' || !guide.title.trim() || !Array.isArray(guide.files))continue;
        for(const path of guide.files){
            if(!ownersByPath.has(path))ownersByPath.set(path,new Set());
            ownersByPath.get(path).add(index);
        }
    }
    const filesByGuide=new Map(), ownerByIndex=new Map();
    for(const [index,row] of changes.entries()){
        const owners=new Set([...(ownersByPath.get(row[1])??[]),...(ownersByPath.get(row[2])??[])]);
        const owner=Math.min(...owners);
        if(!Number.isFinite(owner))continue;
        ownerByIndex.set(index,owner);
        // An unchanged caller may participate in several independent flows that
        // share one edited file. Legacy file groups retain first-owner selection.
        for(const claimant of owners){
            if(claimant!==owner && !guides[claimant].scenarioId)continue;
            if(!filesByGuide.has(claimant))filesByGuide.set(claimant,[]);
            filesByGuide.get(claimant).push(index);
        }
    }
    // Relabelling an existing scene preserves its phases, landmarks and semantic edges.
    const matches=new Map(), remaining=[];
    for(const group of baseline){
        const files=group.sections.flatMap(section=>section.files);
        const owner=ownerByIndex.get(files[0]);
        if(owner!==undefined && filesByGuide.get(owner).length===files.length &&
            files.every(file=>ownerByIndex.get(file)===owner))matches.set(owner,group);
        const sections=group.sections.map(section=>({...section,files:section.files.filter(f=>!ownerByIndex.has(f))}))
            .filter(section=>section.files.length);
        if(sections.length)remaining.push({...group,sections});
    }
    const authored=[];
    for(const [index,guide] of guides.entries()){
        const files=filesByGuide.get(index);
        if(!files)continue;
        const original=matches.get(index);
        let sections=original?.sections;
        if(!sections){
            const byType=new Map();
            for(const file of files){
                const [key,title]=reviewFileSection(paths[file]);
                if(!byType.has(key))byType.set(key,{key,title,files:[]});
                byType.get(key).files.push(file);
            }
            sections=[...byType.values()];
        }
        const flowIds=guide.scenarioId?{
            before:'beforeScenarioId' in guide?guide.beforeScenarioId:guide.scenarioId,
            after:'afterScenarioId' in guide?guide.afterScenarioId:guide.scenarioId,
        }:null;
        authored.push({key:'guide:'+index,guideIndex:index,presetKey:original?.key,shenyu,flowIds,reviewPath:guide.reviewPath,
            title:guide.title,summary:guide.description??original?.summary??'',sections,steps:guide.steps??[]});
    }
    return flowReview?authored:[...authored,...remaining];
}
