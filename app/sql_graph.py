"""Attach SQL statement, shared-table and source-backed script runner relationships."""
import ast
import bisect
import re
from collections import defaultdict
from pathlib import PurePosixPath

# Preserve offsets while hiding strings and comments (including Oracle optimizer hints).
IGNORED = re.compile(r"""--[^\n]*|/\*[\s\S]*?\*/|'(?:''|\\.|[^'\\])*'|(?P<dollar>\$[a-zA-Z_]*\$)[\s\S]*?(?P=dollar)""")
IDENT = r'(?:`[^`]+`|"[^"]+"|\[[^\]]+\]|[A-Za-z_][\w$#]*)'
NAME = IDENT + r'(?:\s*\.\s*' + IDENT + r')*'
OP = (r'CREATE\s+(?:GLOBAL\s+TEMPORARY\s+)?TABLE|ALTER\s+TABLE|DROP\s+TABLE|TRUNCATE\s+TABLE|'
      r'COMMENT\s+ON\s+TABLE|INSERT\s+(?:IGNORE\s+)?INTO|MERGE\s+INTO|DELETE\s+FROM|UPDATE|FROM|JOIN')
ACCESS = re.compile(r'\b('+OP+r')\s+(?:(?:IF\s+(?:NOT\s+)?EXISTS|ONLY)\s+)?('+NAME+r')',re.I)
INDEX = re.compile(r'^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+'+NAME+r'\s+ON\s+('+NAME+r')',re.I)
TAGS = re.compile(r'<!--.*?-->|</?[A-Za-z][^>]*>|<!\[CDATA\[|\]\]>',re.S)

def blank(match):
    return re.sub(r'[^\n]', ' ', match[0])

def accesses(text):
    for m in ACCESS.finditer(text):
        op=' '.join(m[1].upper().split())
        # A dynamic table expression or a table-valued function cannot be bound by name.
        if text[m.end():].lstrip().startswith('(') and op in ('FROM','JOIN'): continue
        name='.'.join(s.strip('`"[]').lower() for s in re.findall(IDENT,m[2]))
        yield op,name,m.start()
    m=INDEX.match(text)
    if m:
        yield 'CREATE INDEX','.'.join(s.strip('`"[]').lower() for s in re.findall(IDENT,m[1])),m.start(1)

def add_sql_graph(data):
    files,texts,nodes,edges=(data[k] for k in ('files','text','nodes','edges'))
    sql_files={n[3]:i for i,n in enumerate(nodes) if n[0]=='sql'}
    tables=defaultdict(list)
    mapper_nodes=[(i,n) for i,n in enumerate(nodes) if n[0]=='xml']
    def add(kind,name,f,first,last,signature,entry=''):
        nodes.append([kind,name,-1,f,first,last,signature,entry])
        return len(nodes)-1
    def edge(a,b,kind,f,line,detail=''):
        edges.append([a,b,kind,f,line,'',detail,''])

    for f,root in sql_files.items():
        src=texts[f]; clean=IGNORED.sub(blank,src)
        starts=[0,*[m.end() for m in re.finditer('\n',src)]]
        line=lambda pos:bisect.bisect_right(starts,pos)
        local={}
        for stmt in re.finditer(r'[^;]+(?:;|$)',clean):
            raw=stmt[0]; refs=list(accesses(raw))
            if not refs: continue
            offset=stmt.start(); first=line(offset+len(raw)-len(raw.lstrip()))
            last=line(offset+len(raw.rstrip())-1)
            label=refs[0][0].split()[0]
            if label in ('FROM','JOIN'): label='SELECT'
            id_=add('statement',label+' '+refs[0][1],f,first,last,files[f]+' · L'+str(first))
            edge(root,id_,'脚本包含语句',f,first)
            seen=set()
            for op,name,pos in refs:
                if (op,name) in seen: continue
                seen.add((op,name));at=line(offset+pos)
                if name not in local:
                    local[name]=add('table',name,f,first,last,'数据库表 · '+name+' · '+files[f])
                    tables[name.split('.')[-1]].append((name,local[name],files[f]))
                edge(id_,local[name],'语句涉及表',f,at,op+' '+name)
    xml_lines={}
    for id_,n in mapper_nodes:
        f,first,last=n[3:6]
        if f not in xml_lines: xml_lines[f]=texts[f].splitlines()
        xml='\n'.join(xml_lines[f][first-1:last])
        masked=IGNORED.sub(blank,TAGS.sub(blank,xml))
        dialect=re.search(r'\bdatabaseId\s*=\s*"([^"]+)"',xml.split('>',1)[0])
        seen=set()
        for op,name,pos in accesses(masked):
            if (name,op) in seen: continue
            seen.add((name,op));at=first+masked.count('\n',0,pos)
            kind='Mapper 同表读取' if op in ('FROM','JOIN') else 'Mapper 同表写入'
            for target,table,path in tables.get(name.split('.')[-1],[]):
                if '.' in name and '.' in target and name!=target: continue
                if dialect:
                    d=re.search(r'(?:/init/|/sql-script/)(\w+)/|-([a-z0-9]+)\.sql$',path)
                    if d and dialect[1].lower() not in d.groups(): continue
                edge(id_,table,kind,f,at,op+' '+name)
    native_runner(files,texts,sql_files,add,edge)
    h2_loader(files,texts,nodes,sql_files,edge)

def native_runner(files,texts,sql_files,add,edge):
    """Index the ShenYu native SQL matrix only where its AST proves the file flow."""
    by_path={files[f]:id_ for f,id_ in sql_files.items()}
    for f,path in enumerate(files):
        if not path.endswith('/native-sql-matrix.py'): continue
        try: module=ast.parse(texts[f])
        except SyntaxError: continue
        functions={n.name:n for n in module.body if isinstance(n,ast.FunctionDef)}
        engine=next((n for n in module.body if isinstance(n,ast.ClassDef) and n.name=='Engine'),None)
        execute=functions.get('execute_matrix'); choose=functions.get('schema_source')
        if not engine or not execute or not choose: continue
        sql=next((n for n in engine.body if isinstance(n,ast.FunctionDef) and n.name=='sql'),None)
        if not sql: continue
        def calls(tree,name):
            return [n for n in ast.walk(tree) if isinstance(n,ast.Call) and ast.unparse(n.func)==name]
        def expr(call,index=0):
            return ast.unparse(call.args[index]) if len(call.args)>index else ''
        def symbol(n,name,entry=''):
            return add('runner',name,f,n.lineno,n.end_lineno,path+' · '+name,entry)
        const={}
        for n in module.body:
            if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name):
                try: const[n.targets[0].id]=ast.literal_eval(n.value)
                except (ValueError,TypeError): pass
        mapping=const.get('DIALECTS',{})
        if not isinstance(mapping,dict): continue
        main=next((n for n in module.body if isinstance(n,ast.If) and ast.unparse(n.test)=="__name__ == '__main__'" and calls(n,'execute_matrix')),None)
        if not main: continue
        assign={n.targets[0].id:n.value for n in ast.walk(execute) if isinstance(n,ast.Assign)
                and len(n.targets)==1 and isinstance(n.targets[0],ast.Name)}
        def rendered(var):
            return ast.unparse(assign[var]) if var in assign else ''
        if not rendered('engine').startswith('Engine('): continue
        main_id=symbol(main,'__main__','脚本入口'); run_id=symbol(execute,'execute_matrix')
        sql_id=symbol(sql,'Engine.sql')
        edge(main_id,run_id,'调用',f,calls(main,'execute_matrix')[0].lineno)
        helper=functions.get('run')
        send=next((c for c in calls(sql,'run') if expr(c)=='command' and expr(c,1)=='sql'),None)
        launch=next((c for c in calls(helper,'subprocess.run') if expr(c)=='command' and
                     any(k.arg=='input' and ast.unparse(k.value)=='data' for k in c.keywords)),None) if helper else None
        if send and launch:
            helper_id=symbol(helper,'run')
            client=add('runner','subprocess.run',f,launch.lineno,launch.end_lineno,path+' · 数据库客户端进程')
            edge(sql_id,helper_id,'传递执行命令',f,send.lineno,'command, sql, timeout')
            edge(helper_id,client,'客户端标准输入',f,launch.lineno,'command · input=data')
        for wf,yaml in enumerate(files):
            if not yaml.startswith('.github/workflows/') or not yaml.endswith(('.yml','.yaml')): continue
            for line,body in enumerate(texts[wf].splitlines(),1):
                if re.match(r'\s*(?:-\s*)?run:\s*python3?\s+'+re.escape(path)+r'(?:\s|$)',body):
                    entry=add('runner',PurePosixPath(yaml).stem,wf,line,line,yaml,'CI 入口')
                    edge(entry,main_id,'启动脚本',wf,line)
        # The fresh branch reads this checkout. Upgrade loads the historical schema via git show.
        fresh=(rendered('schema_path')=='schema_source(dialect, flow)' and
               isinstance(assign.get('schema'),ast.IfExp) and
               ast.unparse(assign['schema'].test)=="flow == 'upgrade'" and
               '(root / schema_path).read_text(' in ast.unparse(assign['schema'].orelse) and
               any(isinstance(n,ast.Return) and ast.unparse(n.value)=='DIALECTS[dialect][1]' for n in ast.walk(choose)))
        for call in calls(execute,'engine.sql'):
            arg=expr(call); resources=[]
            if arg=='schema' and fresh:
                resources=[(pair[1],'fresh · '+d) for d,pair in mapping.items() if isinstance(pair,(tuple,list)) and len(pair)>1]
            elif arg.startswith('migration.read_text(') and rendered('migration')=="root / f'db/upgrade/{step}-{dialect}.sql'":
                steps=const.get('MIGRATIONS_FROM_BASELINE',())
                if any(isinstance(n,ast.For) and ast.unparse(n.target)=='step' and ast.unparse(n.iter)=='MIGRATIONS_FROM_BASELINE' for n in ast.walk(execute)):
                    resources=[(f'db/upgrade/{step}-{d}.sql','upgrade · '+d) for step in steps for d in mapping]
            if resources:
                edge(run_id,sql_id,'传入 SQL',f,call.lineno,arg)
                for resource,context in resources:
                    if resource in by_path:
                        # Anchor the execution at the particular callsite. Other calls to Engine.sql
                        # execute other strings; they must never inherit this resource relationship.
                        edge(run_id,by_path[resource],'执行脚本内容',f,call.lineno,context+' · Engine.sql('+arg+')')

def h2_loader(files,texts,nodes,sql_files,edge):
    """Connect the checked-in H2 profile only at the actual ScriptRunner invocation."""
    methods={n[6].split('(')[0]:i for i,n in enumerate(nodes) if n[0]=='method'}
    owner='org.apache.shenyu.admin.spring.LocalDataSourceLoader#'
    keys=[owner+k for k in ('postProcessAfterInitialization','init','execute')]
    if not all(k in methods for k in keys): return
    start,init,execute=(methods[k] for k in keys)
    f=nodes[execute][3]; java=texts[f].splitlines()
    body=lambda i:'\n'.join(java[nodes[i][4]-1:nodes[i][5]])
    if 'this.execute(connection, dataBaseProperties.getInitScript())' not in body(init): return
    if 'Resources.getResourceAsReader(sqlScript)' not in body(execute) or 'splitToList(script)' not in body(execute): return
    if 'this.init(' not in body(start) or 'InstantiationAwareBeanPostProcessor' not in texts[f]: return
    for cfg,path in enumerate(files):
        if not path.endswith('/src/main/resources/application-h2.yml'): continue
        match=re.search(r'(?m)^    init_script:\s*["\']?([\w./-]+\.sql)["\']?\s*$',texts[cfg])
        if not match: continue
        resource=path.rsplit('/',1)[0]+'/'+match[1]
        target=next((id_ for fid,id_ in sql_files.items() if files[fid]==resource),None)
        if target is None: continue
        open_line=next((i for i in range(nodes[execute][4],nodes[execute][5]+1) if 'Resources.getResourceAsReader(sqlScript)' in java[i-1]),None)
        run_line=next((i for i in range(open_line+1,nodes[execute][5]+1) if 'runner.runScript(fileReader)' in java[i-1]),None) if open_line else None
        if run_line:
            nodes[start][7]='Spring Bean 初始化'
            edge(execute,target,'执行脚本内容',f,run_line,'H2 · init_enable=true · '+path+' L'+str(texts[cfg].count('\n',0,match.start())+1))
