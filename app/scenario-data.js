'use strict';

// Resolve each landmark in the selected snapshot, including overloads and nested classes.
// The stage order describes a scenario across two processes and two requests.
function selectorScenario(data) {
    const admin = 'org.apache.shenyu.admin.';
    const web = 'org.apache.shenyu.plugin.sync.data.websocket.';
    const base = 'org.apache.shenyu.plugin.base.';
    const owner = {
        controller: admin+'controller.SelectorController',
        service: admin+'service.SelectorService',
        impl: admin+'service.impl.SelectorServiceImpl',
        mapper: admin+'mapper.SelectorMapper',
        dispatcher: admin+'listener.DataChangedEventDispatcher',
        listener: admin+'listener.websocket.WebsocketDataChangedListener',
        collector: admin+'listener.websocket.WebsocketCollector',
        queue: admin+'listener.websocket.WebsocketCollector.SessionSendQueue',
        client: web+'client.ShenyuWebsocketClient',
        handlers: web+'handler.WebsocketDataHandler',
        handler: web+'handler.AbstractDataHandler',
        selectorHandler: web+'handler.SelectorDataHandler',
        subscriber: base+'cache.CommonPluginDataSubscriber',
        cache: base+'cache.BaseDataCache',
        gateway: 'org.apache.shenyu.web.handler.ShenyuWebHandler',
        chain: 'org.apache.shenyu.web.handler.ShenyuWebHandler.DefaultShenyuPluginChain',
        plugin: base+'AbstractShenyuPlugin'
    };
    const owners = new Set(Object.values(owner));
    const symbols = new Map(), files = new Map();
    data.nodes.forEach((n,id)=>{
        let key;
        if(n[0]==='method') {
            const signature=n[6].split('(')[0];
            if(owners.has(signature.split('#')[0]))key=signature;
        } else if(n[0]==='field' && n[2]>=0 && n[1]==='selectorMap' && data.nodes[n[2]][6]===owner.cache) {
            key=owner.cache+'#selectorMap';
        } else if(n[0]==='xml' && n[6]===owner.mapper+'.updateSelective') {
            key=owner.mapper+'#updateSelectiveSql';
        }
        if(key){if(!symbols.has(key))symbols.set(key,[]);symbols.get(key).push(id)}
    });
    if(!symbols.has(owner.controller+'#updateSelector') && !symbols.has(owner.plugin+'#execute'))return null;

    function stop(alias, method, fragment, title, note, cacheAccess) {
        const signature=owner[alias]+'#'+method;
        for(const id of symbols.get(signature)||[]) {
            const n=data.nodes[id];
            if(!files.has(n[3]))files.set(n[3],data.text[n[3]].split(/\r?\n/));
            const lines=files.get(n[3]);
            for(let line=n[4];line<=n[5];line++){
                if(lines[line-1]?.includes(fragment))return {id,line,title,note,cacheAccess};
            }
        }
        return {id:null,line:null,title,note:'当前版本未定位到这一步的源码依据：'+owner[alias].split('.').pop()+'.'+method+' · '+fragment};
    }
    return {stages:[
        {key:'save',lane:'config',title:'保存选择器',description:'管理端收到带 id 的更新请求，将选择器配置与匹配条件写入数据库。',stops:[
            stop('controller','updateSelector','selectorService.createOrUpdate(selectorDTO)','接收更新请求','控制器把路径 id 写入 SelectorDTO，交给选择器服务。'),
            stop('service','createOrUpdate','update(selectorDTO)','根据 id 进入更新分支','有 id 时调用 update。'),
            stop('impl','update','selectorMapper.updateSelective(selectorDO)','更新选择器记录','检查已有配置并执行 Mapper 更新，受影响行数决定是否继续。'),
            stop('mapper','updateSelectiveSql','UPDATE selector','查看实际 UPDATE 语句','SQL 的 SET 与 WHERE 决定这次更新哪些字段、匹配哪条记录。'),
            stop('impl','update','publishEvent(selectorDO,','保存条件并准备通知','在更新方法中，写入条件后，把选择器和条件交给 publishEvent。'),
            stop('impl','publishEvent','new DataChangedEvent(ConfigGroupEnum.SELECTOR, DataEventTypeEnum.UPDATE','发布选择器更新事件','事件携带 SelectorData，组为 SELECTOR，类型为 UPDATE。')
        ]},
        {key:'sync',lane:'config',title:'通过 WebSocket 同步',description:'沿 WebSocket 增量同步这条路径，追踪一条选择器事件如何从 Admin 到达网关。',stops:[
            stop('dispatcher','onApplicationEvent','public void afterCommit()','等待发布事务提交','活动事务且同步已启用时注册 afterCommit 回调；其他情况直接分发。'),
            stop('dispatcher','dispatch','listener.onSelectorChanged(','分发 SELECTOR 事件','按事件组选择监听回调。主节点或单机上的推送监听器负责此路径。'),
            stop('listener','onSelectorChanged','sendByNamespace(selectorDataList','按命名空间组织更新','启用 WebSocket 同步时，监听器使用选择器的 namespaceId 分组。'),
            stop('listener','sendByNamespace','WebsocketCollector.send(entry.getKey()','序列化增量消息','消息载荷包含配置组、事件类型以及该命名空间中变动的数据。'),
            stop('collector','send','NAMESPACE_SESSION_MAP.get(namespaceId)','选择当前连接的网关','向该命名空间中打开的会话发送增量消息。无接收会话时这里返回。'),
            stop('queue','sendNext','getAsyncRemote().sendText','跨进程发送','会话队列异步发送文本消息。网关接收回调由网络消息触发。'),
            stop('client','onMessage','handleResult(result)','网关收到消息','WebSocket 客户端处理收到的增量消息，已有初始化同步状态时按客户端逻辑协调应用顺序。'),
            stop('client','handleResult','websocketDataHandler.executor(','分派消息载荷','把解析后的 group、JSON 数据和 eventType 传入网关的 WebSocket 分发器。')
        ]},
        {key:'write',lane:'config',title:'网关应用更新',description:'网关把 SELECTOR / UPDATE 消息还原成 SelectorData，并交给配置订阅者。',stops:[
            stop('handlers','<init>','handlers.put(ConfigGroupEnum.SELECTOR','找到选择器处理器','构造分发器时，SELECTOR 分组被绑定到 SelectorDataHandler。'),
            stop('handlers','executor','handlers.get(type).handle','按分组分派','索引中的接口调用通过分组映射选择实际处理器。'),
            stop('handler','handle','doUpdate(dataList)','进入增量更新分支','消息解码得到数据列表，UPDATE 分支交给具体处理器。'),
            stop('selectorHandler','doUpdate','pluginDataSubscriber::onSelectorSubscribe','逐条通知订阅者','对每条 SelectorData 触发 onSelectorSubscribe。'),
            stop('subscriber','onSelectorSubscribe','subscribeDataHandler(selectorData,','订阅者接收选择器','以 UPDATE 进入公共配置处理逻辑。'),
            stop('subscriber','updateCacheData','cacheSelectData(selectorData)','更新配置缓存','SelectorData 分支先写入 BaseDataCache，然后执行选择器后续处理。','write')
        ]},
        {key:'cache',lane:'state',title:'配置缓存与匹配缓存',description:'网关内存把配置同步与后续业务请求连接起来。配置列表和按路径缓存的匹配结果各有用途。',stops:[
            stop('cache','selectorMap','selectorMap','配置状态：插件名 → 选择器列表','BaseDataCache 中的 selectorMap 保存本进程的配置。数据库和网关内存之间通过同步消息衔接。'),
            stop('cache','selectorAccept','selectorMap.compute(data.getPluginName()','写入该插件的选择器列表','以插件名为键更新 selectorMap。','write'),
            stop('subscriber','handleSelectorData','invalidateSelectorMatchCache(selectorData)','处理选择器更新后的旧匹配','处理选择器后，进入匹配缓存失效逻辑。'),
            stop('subscriber','invalidateSelectorMatchCache','MatchDataCache.getInstance().removeSelectorData(','按开关清理匹配结果','启用相应缓存时，分别清除该选择器的命中项、空命中项，以及关联规则的匹配项。')
        ]},
        {key:'request',lane:'request',title:'另一次请求进入网关',description:'客户端业务请求独立进入网关，订阅响应式处理链后开始遍历插件。',stops:[
            stop('gateway','handle','new DefaultShenyuPluginChain(plugins).execute(exchange)','创建这次请求的插件链','在 handle 返回的 Mono.defer 被订阅时创建链，把本次 ServerWebExchange 传给 execute。'),
            stop('chain','execute','plugin.execute(exchange, this)','执行轮到的插件','链找到当前轮次的插件后调用其 execute；具体实现取决于此网关的插件列表。'),
            stop('plugin','execute','BaseDataCache.getInstance().obtainSelectorData(pluginName)','读取这个插件的选择器','采用 AbstractShenyuPlugin 执行逻辑的插件会检查启用状态，再按插件名读取当前配置列表。','read'),
            stop('cache','obtainSelectorData','selectorMap.get(pluginName)','读到网关内存中的列表','这个 get 与同步侧的写入使用同一个 selectorMap。请求看到哪个版本，取决于读取时本节点已经应用的更新。','read')
        ]},
        {key:'match',lane:'request',title:'匹配选择器并继续执行',description:'先利用已有路径匹配结果。需要重新匹配时，使用刚读取的配置列表和这次请求进行比较。',stops:[
            stop('plugin','execute','obtainSelectorDataCacheIfEnabled(path)','检查路径匹配缓存','选择器列表非空时检查匹配缓存。有效命中复用选择器；空 id 命中按未匹配处理。'),
            stop('plugin','execute','defaultMatchSelector(exchange, selectors, path)','未命中时重新匹配','缓存未提供结果时，把已读出的 selectors 和本次 exchange 传给匹配方法。'),
            stop('plugin','matchSelector','filterSelector(selector, exchange)','按请求条件筛选','遍历候选选择器，检查启用状态并根据请求评估匹配条件。'),
            stop('plugin','filterSelector','MatchStrategyFactory.match(','评估自定义流量的条件','对于有条件的自定义流量，按 matchMode、conditionList 和 exchange 判断。'),
            stop('plugin','execute','if (!selectorData.getContinued())','决定是否继续匹配规则','匹配到选择器后，continued 为 false 时使用默认规则执行；为 true 时继续规则匹配。')
        ]}
    ]};
}
