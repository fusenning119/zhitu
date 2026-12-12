# 导读格式与覆盖核对

## 文件和版本

正式项目导读为 UTF-8 JSON。用同一组 `--repo` 和 `--output` 查询 `--guide-path`，仓库已有 .zhitu/guide.json 时优先使用它。每次先把该目标版本最近核对过的导读复制为独立草稿再编辑。增量整理从正式导读旁的同名 .history 目录取 `<guideDelta.fromTree>.json` 作为草稿起点；切换分支也按这个树标识选择。首次整理时可参考已有未核对导读，再盘点全仓。当前选中的源码树见 `inventory.versions[].tree`，精确源码锚点见 `snapshots[version.graph].anchors`。

覆盖检查通过后，`guide_coverage.py --publish-to "$GUIDE"` 保存正式导读、以源码树标识的历史及该分支的核对清单。正式导读和它旁边的同名 .history 目录一起保留。生成失败或草稿仍有遗漏时可继续修改草稿；上次核对过的版本仍然可读。向读者交付最终页面时用 `--require-reviewed`。

预览正在编写的完整项目导读时，可单独将绑定当前源码树的草稿传给 `--guide`，省略 `--review` 和 `--require-reviewed`。草稿预览与正式导读分别保存。已有正式导读时优先加载该版本的归档。带 `--review` 的页面按源码树使用正式导读或源码入口生成项目菜单。

## 功能与场景

先为每个顶层场景写清谁发起、想完成什么、谁能观察到结果。独立目标可以由请求、命令、定时任务或事件触发。把共用入口和业务目标的各个结果画入同一张图。让读者在初始总图里就能从入口追到主要决策、分支和终点，再展开阶段读源码。外部系统可作为明确的边界，说明本系统向它交付了什么或收到了什么。

以下数据只示范字段，源码树标识、路径、声明和业务描述均须换成目标仓库的实际值。

```json
{
  "features": [
    {
      "id": "order-submit",
      "area": "订单管理",
      "section": "下单",
      "label": "提交订单",
      "file": "src/main/java/demo/OrderController.java",
      "symbol": "demo.OrderController#create(demo.OrderRequest)",
      "evidence": [{"file": "src/main/java/demo/OrderService.java", "symbol": "demo.OrderService#save(demo.OrderRequest)"}]
    }
  ],
  "scenarios": [
    {
      "id": "checkout",
      "title": "提交订单并收到处理结果",
      "category": "订单管理",
      "features": ["order-submit"],
      "description": "客户提交订单。库存充足时收到订单号，库存不足时收到拒绝结果。",
      "entryStages": ["request"],
      "outcomeStages": ["accepted", "rejected"],
      "mainPath": ["request", "stock", "save", "accepted"],
      "stages": [
        {"id":"request","title":"接收订单","lane":"订单接口","steps":[
          {"id":"accept","title":"读取下单请求","file":"src/main/java/demo/OrderController.java","symbol":"demo.OrderController#create(demo.OrderRequest)"}
        ]},
        {"id":"stock","title":"比较可用库存与订购数量","lane":"订单服务","description":"订单服务拿这次要买的数量和可用库存比较。库存足够就保存订单，不足就向客户返回缺货结果。","steps":[
          {"id":"check-stock","title":"比较订购数量和库存","file":"src/main/java/demo/OrderService.java","symbol":"demo.OrderService#save(demo.OrderRequest)","line":41}
        ]},
        {"id":"save","title":"保存订单","lane":"订单服务","steps":[
          {"id":"persist","title":"保存订单","file":"src/main/java/demo/OrderService.java","symbol":"demo.OrderService#save(demo.OrderRequest)","line":48}
        ]},
        {"id":"accepted","title":"向客户返回订单号","lane":"订单接口","steps":[
          {"id":"return-id","title":"将订单号写入响应","file":"src/main/java/demo/OrderController.java","symbol":"demo.OrderController#create(demo.OrderRequest)","line":27}
        ]},
        {"id":"rejected","title":"向客户返回库存不足","lane":"订单接口","steps":[
          {"id":"reject","title":"返回库存不足结果","file":"src/main/java/demo/OrderController.java","symbol":"demo.OrderController#create(demo.OrderRequest)","line":30}
        ],"evidence":[
          {"title":"验证拒绝响应和订单数量","file":"src/test/java/demo/CheckoutTest.java","symbol":"demo.CheckoutTest#rejectsUnavailableStock()","line":56,"note":"断言客户收到库存不足，且没有新增订单。"}
        ]}
      ],
      "relations": [
        {"from":"request","to":"stock","label":"提交订购数量"},
        {"from":"stock","to":"save","label":"可用库存 ≥ 订购数量"},
        {"from":"stock","to":"rejected","label":"可用库存 < 订购数量"},
        {"from":"save","to":"accepted","label":"保存成功，返回订单号"}
      ]
    }
  ],
  "coverage": {
    "tree": "替换为 inventory.versions 中的完整 tree",
    "exceptions": [
      {"status":"support","files":["pom.xml"],"reason":"根构建描述，声明订单项目的依赖与构建步骤。"}
    ]
  }
}
```

- 新编场景用 `category` 填写面向读者的业务分类，例如「订单管理」。同一业务领域的完整流程复用类别名，跨域流程按主要业务目标归入一处。读者先选类别，再选场景。失败、重试、不同阈值和测试用例留在相应流程里。旧导读缺少类别时，按 `features` 的声明顺序取首个可定位功能的 `area`，再尝试入口源码位置唯一对应的业务域。仍无法判定的归入「其他业务场景」，维护导读时可补上正式类别。
- 示例、演示模块（如 `examples/` 下的应用）按模块归并：每个模块用一个场景概括启动与主要调用路径，各端点作为该场景的阶段或步骤逐一引用。每个入口仍有去向，又避免几十个演示接口各占一个顶层场景。
- 每个顶层场景有唯一、跨版本稳定的 `id`，显式填写 `stages`、`relations`、`entryStages` 和 `outcomeStages`。后两者分别列出真实入口、可观察结果的阶段 ID。每个阶段须能从一个入口抵达，也须能走到一个结果。一个独立业务操作若确实只有一步，可将同一阶段同时列入入口和结果，并写 `"relations":[]`。
- 每个阶段填写场景内唯一的 `id`、业务动作 `title` 和可定位的运行时 `steps`。可选 `lane` 指定参与方、进程或共享状态区域。跨版本沿用阶段 ID，给需要跨版本继续阅读的步骤稳定的 `id`。测试断言、模拟调用及其他核对材料放在所验证阶段的 `evidence` 内。每条证据含 `file`，可附 `symbol`、`line`、`title`、`note` 说明具体证明了什么。
- 在 `relations` 中用 `from`、`to` 引用阶段，`label` 写明真实交接或生效条件。每个分支连回决策处，出口写明合流点或提前终止的结果。普通流程默认 `kind: "flow"`，共享状态读写分别用 `"read"`、`"write"`。从源码核对发布及接收的消息、写入及读取的同一个键，或实际调用位置。可用 `at: {"stage":"阶段ID","step":"步骤ID"}` 绑定端点上的源码步骤，并为对应读写语句填写精确行号。
- 对关系密集的流程，用可选的 `mainPath` 给出一条经源码核实、从入口到业务结果的阶段 ID 序列。相邻阶段之间要有原有方向的实际关系，每个阶段只写一次。把循环、重试、旁路和其他出口继续写入 `relations`。没有明确代表路径时可省略，阅读器根据已有连线排版。多个阶段占同一列不代表其间存在调用。
- `relations[].label` 保留完整条件或交接内容。需要较长说明时，可额外写 `shortLabel`，例如图上显示「库存不足」，展开详情查看「可用库存小于本次订购数量」。短标签同样要足以区分同一节点的不同分支。总览保留所有阶段，分支较多时优先显示串起入口、阶段与各结果的连线。展开节点查看该阶段的所有关系，或在原图切换查看全部连线。
- 两个步骤落在同一方法的不同分支时，同时给出 `symbol` 和声明范围内的 `line`。步骤打开该方法并定位到指定行；仅有符号时定位声明起点。
- 迁移既有项目时逐条检查旧目录。对旧的顶层 `steps` 和已经有 `stages` 的碎片同样处理。为每条记录找到独立业务目标，再把触发、决策、出口、功能关联和证据搬到父图。归并后核对所有原功能和有效源码依据都有去向。按实际独立目标确定最终数量。旧归档即使与当前源码树相同，也要经此核对后重新发布。旧的顶层 `steps` 格式只用于预览历史数据；发布和 `--require-reviewed` 审阅都要求每个场景显式包含 `stages`、`relations`、`entryStages` 和 `outcomeStages`。
- 功能或步骤优先使用文件及完整签名。路径从仓库根目录算起，使用正斜线。重载用清单中的精确签名区分，字段用 `包名.类型#字段名`。非 Java 源码没有方法级符号，用 `{"file":"src/orders.py","line":42}` 定位；文件级追踪照样要读源码并整理业务语义。
- 每个功能应能从至少一个场景找到。多个功能共用一个入口或场景的实际起点不同时，用稳定的功能 `id` 和场景的 `features` 明确归属。`evidence` 可补充入口、消费方、配置、SQL 和测试。索引可验证引用；场景之间是否涵盖全部独立行为还需对照源码、文档和测试核实。
- 解析器未将某段逻辑识别为入口时，从所在文件及真实调用处补入对应功能和场景。每个已识别的生产入口都要能在功能和场景中找到。辅助文件可用有依据的 `support.files` 归组。列在同一文件中的入口仍须关联相应功能。普通测试、文档、二进制文件会在清单中单列，关键行为测试或契约仍要作为场景依据。纯资料仓库如果确实没有业务操作，在 `coverage.noBusinessReason` 说明依据。
- 局部草稿可以记录 `out-of-scope`、`pending` 和理由。覆盖报告将指出尚缺的入口和文件。项目发布要求清除这些例外，将 `support` 用于辅助文件，并通过其余检查。目标版本存在旧的局部导读时，按全项目重新盘点。已发布且符合这些条件的旧项目导读可以继续使用。

## 图上文字的质量标尺

下面的标准供写作和复核时自检，不是校验器强制项：

- 阶段 `title` 用「动作 + 对象」，例如「比较可用库存与订购数量」，不写「处理请求」「校验」。
- 首阶段写清「谁调用哪个入口」，不要从功能名套出「接收需要 X 的请求」这类句子；确实只有一步的接口合并成一个阶段，写明触发者和可观察结果。
- 关系 `label` 不能与目标阶段标题同义或重复。目标已是「订阅注册中心的实例地址」时，标签应写触发这一跳的条件或交接内容，让读者能判断为什么走这条边。
- 关系 `label` 写能区分去向的条件或交接内容，例如「可用库存 ≥ 订购数量」「库存不足，返回拒绝结果」；不写「通过」「失败」「按策略处理」这类离开上下文就失效的词。判定条件里的值或状态要出现在图上。
- 每条分支之间有可辨认的差异：同一节点的两个出口不能用同义条件。
- `shortLabel` 建议不超过 12 个字，`label` 控制在一行内（约 30 字）；更长的解释放进阶段 `description`。
- 一个场景建议 4–9 个阶段。超过 10 个时先判断是否应拆成两个独立业务目标。
- 泳道对应真实参与方（进程、服务或共享状态），建议不超过 5 条；同一参与方只用一个泳道。
- 测试证据的 `note` 写它证明了哪个结果，例如「断言客户收到库存不足，且没有新增订单」，而不是「测试通过」。

常见问题是只描述代码做了什么，没有说明谁在什么条件下拿到什么。写完一条路径后，按读者视角复述一遍：谁发起、拿什么作判断、为什么走这一支、谁收到什么。

覆盖报告的 `warnings` 会列出两类文字问题：关系标签与目标阶段标题相同的边（`repeatedLabel`），以及「接收…请求」形式的入口阶段标题（`templatedEntryTitle`）。这些提示不阻止发布，但交付前应逐条改写；确属纯交接、无需额外条件的边，也要让标签说明交接的是什么。

## 更新已有导读

复核图的文字时，选一条正常路径和容易混淆的分支，先只读图，再回源码逐点核对。节点 `title` 写具体动作及对象，分支 `label` 写能区分去向的条件。读到「按策略处理」「符合规则」时，查出实际比较的对象、值或状态。若关键判断、术语或同一结果的不同来源仍需解释，在对应的 `stage.description` 写清收到什么、怎样判断、各自交给谁。简单阶段用标题已能讲明就足够。方法名、枚举值和测试断言可在步骤 `note` 或证据中与源码对照。技术术语影响分支时，在它第一次出现处用本项目的行为解释它，例如请求「允许重放」意味着网关可以再次发送这次请求。

在 `scenarios[].description` 交代所选版本的完整行为，在 `review.groups[].description` 回答同样输入在这次比较前后分别会怎样。用源码或测试核实这些结果。检查导出所用两个源码树的正式归档及独立审阅 JSON。文字修订保留已有稳定 ID、引用和源码位置，并按上述发布流程更新涉及的归档。单独运行导出命令会继续读取已有文案。

`versions[].changes` 对应用户所选 Git 比较。`versions[].guideDelta` 对应项目导读上次已核对版本到当前版本的全部变化，含中间已提交的修改和上次工作区状态。新分支没有可信基线时会要求全量盘点。

在 `guideDelta.mode=incremental` 且源码树变化时，检查修改前后两侧的声明、上游入口、功能、场景和所有变化路径。静态调用未解析到跨进程关系时，结合发布和订阅的消息类型、缓存读写键、数据库读写、配置名等证据核对。测试期望或配置改动同样可能改变业务结果，已有流程出现新结果时更新它的分支。新增独立业务目标才增加顶层场景。退役目标从当前目录移除。

记录本次核对结果，例如：

```json
{
  "fromTree": "替换为 guideDelta.fromTree",
  "files": [
    {"files":["src/main/java/demo/OrderService.java","src/test/java/demo/CheckoutTest.java"],"scenarios":["提交订单并收到处理结果"],"reason":"下单新增库存不足分支，测试覆盖拒绝结果。"}
  ],
  "features": [
    {"area":"订单管理","section":"下单","label":"提交订单","action":"unchanged","reason":"入口、对外操作与原功能相同，新增拒绝结果已记入对应场景。"}
  ],
  "scenarios": [
    {"title":"提交订单并收到处理结果","action":"updated","reason":"保存前新增库存校验，已添加通向库存不足响应的出口和断言证据。"}
  ]
}
```

将上面的对象放到 `coverage.refresh`。为每个受影响的旧功能和旧场景记录 `updated`、`removed` 或 `unchanged` 及具体依据。改名时 `current` 引用新场景标题或新功能的 `{area,section,label}`。旧条目并入父图时记录父图及接收该分支或证据的阶段。新增项目直接写入 `features` 或 `scenarios`，并在关联文件的核对结果中说明。检查所有变更文件，相关路径可以成组说明，重命名可用任一侧路径。相同源码树上的导读符合完整流程规则时可以复用。

覆盖报告中的 `missingEntries`、`unaccountedFiles`、`featuresWithoutScenario`、`issues`、`pending`、`refreshGaps` 说明仍需处理的内容。按原因补充、修正或说明边界。避免用一个笼统的场景或“辅助代码”填平清单。

## 本次 Git 比较的变更分组

审阅分组独立存为 JSON，用 `--review "$REVIEW"` 传入。第一个 `--ref` 及对应基线决定比较范围。按受影响的完整业务流程归组，每组用 `scenarioId` 绑定项目导读里的稳定场景 ID。首次打开「变更」即展示所选侧的完整业务主图，保留未改的入口、前置条件、处理与最终输出，突出有依据的改动。各阶段可继续读文件、行和 diff。

省略 `--review` 时，`--require-reviewed` 导出会按变更行与场景步骤的锚点自动归组，未归属的文件列入 `supportFiles` 并从文件 diff 阅读。自动结果只保证每个改动文件有去向；交付前仍要按业务语义检查分组是否对应完整流程。多个 `--ref` 时，`--review` 绑定第一个 ref 的比较，其余版本自动归组。

```json
{
  "groups": [{
    "scenarioId": "checkout",
    "title": "提交订单并收到处理结果",
    "description": "客户订购的数量超过可用库存时，旧版仍保存订单并返回订单号。新版在保存前返回库存不足。库存足够时仍可下单。",
    "files": ["src/main/java/demo/OrderService.java", "src/test/java/demo/CheckoutTest.java"],
    "steps": [{"title": "检查库存","file":"src/main/java/demo/OrderService.java","symbol":"demo.OrderService#save(demo.OrderRequest)"}]
  }]
}
```

默认用同一 `scenarioId` 读取前后两侧各自的项目场景。通常只改标题并保留 ID。确有历史 ID 变化时可用 `beforeScenarioId` 或 `afterScenarioId` 显式指向对应版本。整条流程真正新增或删除时，把缺失侧显式设为 `null`，保留存在侧的完整流程。已有流程只增加或删除一个分支时，两侧都应有主图。正式导出前核对并发布两侧项目目录，根提交的空基线除外。

核对某项行为变更时，可以在分组中填写 `reviewPath`。例如订单服务新增库存校验后，`"reviewPath":{"after":["request","stock","rejected"]}` 可将缺货请求的实际走法标在修改后图上。也可填写 `before`，使用修改前版本的阶段 ID。每一侧从该侧的真实入口写到结果。缺少依据的一侧沿用本身的项目导读。变更组的阅读路径仅用于该次比较，黄颜色仍表示有源码改动的阶段或关系。

使用 Git 差异中的精确路径，重命名可匹配旧路径或新路径。同一改动文件涉及多个独立业务目标时，可归入多个流程。确实只涉及辅助资料、与具体业务行为无关的文件，在审阅 JSON 顶层的 `supportFiles` 数组填写 `{"file":"实际变更路径","reason":"具体依据"}`，从文件 diff 阅读；同类文件较多时合并为一组，填写 `{"files":["路径1","路径2"],"reason":"这组文件的共同依据"}`。会改变运行行为的配置、SQL、协议和资源文件归入受影响流程。组内可选的 `steps` 用于定位改动声明、文件或行，行号有版本含义时填写 `side: "before"` 或 `"after"`。

用以下两条 ShenYu 流程检查实际归并效果，生成时从本次快照核实源码。

- **修改选择器后，请求怎样命中新配置。** 从管理端提交、保存、同步画到网关写缓存，再画另一请求如何读缓存、匹配并继续处理。「更新其他命名空间的选择器」挂在保存时的判断上。更新 0 行时标出提前返回、保留原有条件和本次更新未触发同步，验证副作用的断言挂在该出口。
- **AI 网关代理请求并向客户端返回响应。** 在 #8417 的「变更」中，从客户端请求进入网关、主请求发出、网关收到主响应画起。凭证匹配与重放资格放回各自判断处，有依据的主要出口分别追到备用服务应答或交付原响应，一直画到客户端收到结果。状态码、正文边界和测试里的两次 Authorization 归入相应分支或阶段证据。修改前单独核对同一入口的既有处理，修改后突出新增的备用路径。

  例如，把「按照实际端点选择可信声明」写成「网关按主服务地址、协议和状态码查找凭证错误规则」。变更概览可以沿测试中的一次请求说明。主服务返回 401，JSON 正文的 `error.code` 是 `credential_revoked`。旧版把该响应转给客户端。新版若命中为这个端点配置的规则，就跳过剩余的主服务重试。有获准的备用服务、允许重新发送请求且还有时间时，网关向备用服务发送一次请求。策略禁止重新发送时，客户端仍收到主服务的原响应。这些值来自具体用例，换项目或版本时用相应代码中的条件。
