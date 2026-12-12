import com.sun.source.tree.*;
import com.sun.source.util.*;
import javax.lang.model.element.*;
import javax.lang.model.type.*;
import javax.lang.model.util.Elements;
import javax.lang.model.util.Types;
import javax.tools.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.stream.Collectors;

/** Index source positions and resolved declarations without executing annotation processors or application code. */
public class SourceGraph extends TreePathScanner<Void, String> {
    final Trees trees;
    final Types types;
    final Elements elements;
    final CompilationUnitTree unit;
    final Path root;
    final String file, source;
    final PrintWriter out;
    final Map<Element,String> ids;
    final Set<String> sourceErrors;
    String enclosingType = "";

    SourceGraph(Path root, JavacTask task, CompilationUnitTree unit, PrintWriter out,
                Map<Element,String> ids, Set<String> sourceErrors) throws IOException {
        this.root=root; this.unit=unit; this.out=out; this.ids=ids; this.sourceErrors=sourceErrors;
        trees=Trees.instance(task); types=task.getTypes(); elements=task.getElements();
        file=relative(unit); source=unit.getSourceFile().getCharContent(true).toString();
    }
    String relative(CompilationUnitTree u) {
        return root.relativize(Path.of(u.getSourceFile().toUri())).toString().replace(File.separatorChar, '/');
    }
    long start(Tree t) {return trees.getSourcePositions().getStartPosition(unit,t);}
    long end(Tree t) {return trees.getSourcePositions().getEndPosition(unit,t);}
    String key(Tree t) {return file+"@"+start(t)+":"+t.getKind();}
    int line(long offset) {return (int)unit.getLineMap().getLineNumber(offset);}
    String snippet(Tree t) {
        if(t==null || start(t)<0 || end(t)<start(t)) return "";
        return source.substring((int)start(t),(int)end(t));
    }
    void row(Object... values) {
        for(int i=0;i<values.length;i++) {
            if(i>0) out.print('\t');
            out.print(values[i].toString().replace("\\","\\\\").replace("\t","\\t").replace("\r","\\r").replace("\n","\\n"));
        }
        out.println();
    }
    String signatureKey(Element e) {
        if(e instanceof TypeElement t && t.getQualifiedName().length()>0) return "~T"+t.getQualifiedName();
        if(!(e.getEnclosingElement() instanceof TypeElement owner) || owner.getQualifiedName().length()==0) return "";
        if(e instanceof ExecutableElement m) {
            var args=new ArrayList<String>();
            for(var p:m.getParameters()) {
                var t=types.erasure(p.asType());
                if(t.getKind()==TypeKind.ERROR) return "";
                args.add(t.toString());
            }
            return "~M"+owner.getQualifiedName()+"#"+m.getSimpleName()+"("+String.join(",",args)+")";
        }
        return e.getKind().isField()?"~F"+owner.getQualifiedName()+"#"+e.getSimpleName():"";
    }
    String target(Element e) {
        if(e==null) return "";
        return ids.computeIfAbsent(e, x->{
            TreePath p=trees.getPath(x);
            if(p==null || !"file".equals(p.getCompilationUnit().getSourceFile().toUri().getScheme())) return signatureKey(x);
            var u=p.getCompilationUnit(); var t=p.getLeaf(); var pos=trees.getSourcePositions();
            long a=pos.getStartPosition(u,t);
            if(a<0 || pos.getEndPosition(u,t)<=a) return signatureKey(x);
            return relative(u)+"@"+a+":"+t.getKind();
        });
    }
    void node(Tree t,String kind,String name,String owner,String sig,String entry) {
        Element element=trees.getElement(getCurrentPath());
        if(element!=null && !(t instanceof LambdaExpressionTree)) {
            String alias=signatureKey(element);
            if(!alias.isEmpty()) row("A",alias,key(t));
        }
        row("N",key(t),kind,name,owner,file,line(start(t)),line(end(t)-1),sig,entry);
    }
    @Override public Void visitClass(ClassTree t,String parent) {
        if(end(t)<0) return null;
        Element e=trees.getElement(getCurrentPath());
        String q=e instanceof TypeElement ty?ty.getQualifiedName().toString():"";
        String name=t.getSimpleName().toString();
        node(t,"type",name.isEmpty()?"匿名类":name,enclosingType,q,"");
        String prev=enclosingType; enclosingType=key(t);
        super.visitClass(t,enclosingType); enclosingType=prev;
        return null;
    }
    static final Set<String> ENTRIES=Set.of("org.springframework.web.bind.annotation.RequestMapping","org.springframework.web.bind.annotation.GetMapping","org.springframework.web.bind.annotation.PostMapping","org.springframework.web.bind.annotation.PutMapping","org.springframework.web.bind.annotation.DeleteMapping","org.springframework.web.bind.annotation.PatchMapping","org.springframework.scheduling.annotation.Scheduled","org.springframework.context.event.EventListener","org.springframework.kafka.annotation.KafkaListener","org.springframework.amqp.rabbit.annotation.RabbitListener","jakarta.annotation.PostConstruct","javax.annotation.PostConstruct");
    void ancestors(TypeMirror type,Set<Element> seen,List<TypeElement> result) {
        for(TypeMirror s:types.directSupertypes(type)) {
            if(types.asElement(s) instanceof TypeElement t && seen.add(t)) {
                result.add(t); ancestors(s,seen,result);
            }
        }
    }
    @Override public Void visitMethod(MethodTree t,String parent) {
        if(start(t)<0 || end(t)<=start(t)) return null;
        Element e=trees.getElement(getCurrentPath());
        String name=t.getName().toString(), sig=name, entry="";
        if(e instanceof ExecutableElement method && method.getEnclosingElement() instanceof TypeElement owner) {
            sig=owner.getQualifiedName()+"#"+name+"("+method.getParameters().stream().map(p->p.asType().toString()).collect(Collectors.joining(", "))+")";
            if(name.equals("main") && method.getModifiers().containsAll(Set.of(Modifier.PUBLIC,Modifier.STATIC)) &&
                method.getReturnType().getKind()==TypeKind.VOID && method.getParameters().size()==1 && method.getParameters().get(0).asType().toString().equals("java.lang.String[]")) entry="main";
            for(var annotation:method.getAnnotationMirrors()) {
                String q=annotation.getAnnotationType().toString();
                if(ENTRIES.contains(q)) entry=q.substring(q.lastIndexOf('.')+1);
                if(q.equals("org.junit.jupiter.api.Test") || q.equals("org.junit.Test")) entry="测试";
            }
            if(!method.getModifiers().contains(Modifier.STATIC) && method.getKind()==ElementKind.METHOD) {
                var supers=new ArrayList<TypeElement>(); ancestors(owner.asType(),new HashSet<>(),supers);
                for(var sup:supers) for(Element m:sup.getEnclosedElements()) {
                    if(m instanceof ExecutableElement other && m.getSimpleName().contentEquals(name) && elements.overrides(method,other,owner)) {
                        String id=target(other);
                        if(!id.isEmpty()) row("E",id,key(t),"实现候选",file,line(start(t)),name,"","");
                        String callback=sup.getQualifiedName()+"#"+name;
                        if(Set.of("org.springframework.web.server.WebHandler#handle","org.springframework.context.ApplicationListener#onApplicationEvent","org.springframework.boot.CommandLineRunner#run","org.springframework.boot.ApplicationRunner#run","jakarta.servlet.Filter#doFilter","javax.servlet.Filter#doFilter").contains(callback)) entry="框架入口";
                    }
                }
            }
        }
        node(t,"method",name,enclosingType,sig,entry);
        return super.visitMethod(t,key(t));
    }
    @Override public Void visitVariable(VariableTree t,String parent) {
        if(start(t)<0 || end(t)<=start(t)) return null;
        Element e=trees.getElement(getCurrentPath());
        boolean field=e!=null && (e.getKind().isField() || e.getKind()==ElementKind.ENUM_CONSTANT);
        node(t,field?"field":"var",t.getName().toString(),field?enclosingType:(parent==null?"":parent),e==null?"":e.asType().toString(),"");
        return super.visitVariable(t,field?key(t):parent);
    }
    void link(Tree t,String word,Element e) {
        String id=target(e); long b=end(t), a=b-word.length();
        if(!id.isEmpty() && a>=0 && b<=source.length() && source.regionMatches((int)a,word,0,word.length()))
            row("L",file,line(a),a-unit.getLineMap().getStartPosition(line(a)),word.length(),id);
    }
    @Override public Void visitIdentifier(IdentifierTree t,String parent) {
        link(t,t.getName().toString(),trees.getElement(getCurrentPath()));return null;
    }
    @Override public Void visitMemberSelect(MemberSelectTree t,String parent) {
        link(t,t.getIdentifier().toString(),trees.getElement(getCurrentPath()));return super.visitMemberSelect(t,parent);
    }
    void call(Tree site,Tree token,String parent,String kind,List<? extends ExpressionTree> args,Tree receiver) {
        if(parent==null || parent.isEmpty() || start(site)<0 || end(site)<=start(site) || end(token)<0) return;
        Element e=trees.getElement(getCurrentPath());
        String dest=e instanceof ExecutableElement?target(e):"";
        String params=args.stream().map(a->{
            TypeMirror type=trees.getTypeMirror(new TreePath(getCurrentPath(),a));
            return snippet(a)+(type==null?"":" · "+type);
        }).collect(Collectors.joining(", "));
        int at=line(Math.max(start(site),end(token)-1));
        if(dest.isEmpty()) {
            boolean external=e instanceof ExecutableElement && !sourceErrors.contains(unit.getSourceFile().toUri()+":"+at);
            row("U",parent,file,at,snippet(token),external?"外部或合成声明":"未解析");return;
        }
        row("E",parent,dest,kind,file,at,snippet(receiver),params,String.valueOf(trees.getTypeMirror(getCurrentPath())));
    }
    @Override public Void visitMethodInvocation(MethodInvocationTree t,String parent) {
        Tree s=t.getMethodSelect();
        call(t,s,parent,"调用",t.getArguments(),s instanceof MemberSelectTree m?m.getExpression():null);
        return super.visitMethodInvocation(t,parent);
    }
    @Override public Void visitNewClass(NewClassTree t,String parent) {
        call(t,t.getIdentifier(),parent,"构造",t.getArguments(),null);return super.visitNewClass(t,parent);
    }
    @Override public Void visitMemberReference(MemberReferenceTree t,String parent) {
        call(t,t,parent,"方法引用",List.of(),t.getQualifierExpression());
        link(t,t.getName().toString(),trees.getElement(getCurrentPath()));return super.visitMemberReference(t,parent);
    }
    @Override public Void visitLambdaExpression(LambdaExpressionTree t,String parent) {
        if(end(t)<0 || parent==null) return super.visitLambdaExpression(t,parent);
        node(t,"lambda","λ 回调",enclosingType,"lambda · L"+line(start(t)),"");
        row("E",parent,key(t),"注册回调",file,line(start(t)),"","","");
        return super.visitLambdaExpression(t,key(t));
    }
    @Override public Void visitLiteral(LiteralTree t,String parent) {
        if(parent!=null && t.getValue() instanceof String s && s.toLowerCase(Locale.ROOT).contains(".sql"))
            row("R",parent,file,line(start(t)),s);
        return null;
    }
    static List<String> batchPaths(String field) {
        if (field.isEmpty()) return List.of();
        return Arrays.stream(field.split(",")).map(s ->
                new String(Base64.getDecoder().decode(s), StandardCharsets.UTF_8)).toList();
    }
    public static void main(String[] args) throws Exception {
        Path root=Path.of(args[0]); String cp=Files.readString(Path.of(args[2]));
        JavaCompiler compiler=ToolProvider.getSystemJavaCompiler();
        try(var out=new PrintWriter(Files.newBufferedWriter(Path.of(args[3])));
            var fm=compiler.getStandardFileManager(null,Locale.ROOT,StandardCharsets.UTF_8)) {
            for(String batch:Files.readAllLines(Path.of(args[1]))) {
                String[] parts=batch.split("\t",-1);
                var files=batchPaths(parts[1]).stream().map(root::resolve).toList();
                String sourcePath=String.join(File.pathSeparator,batchPaths(parts[0]));
                var errors=new HashSet<String>();
                DiagnosticListener<JavaFileObject> diagnostics=d->{
                    if(d.getKind()==Diagnostic.Kind.ERROR && d.getSource()!=null) errors.add(d.getSource().toUri()+":"+d.getLineNumber());
                };
                var opts=List.of("-proc:none","-implicit:none","-Xlint:none","-XDshould-stop.ifError=FLOW","-classpath",cp,"-sourcepath",sourcePath);
                JavacTask task=(JavacTask)compiler.getTask(null,fm,diagnostics,opts,null,fm.getJavaFileObjectsFromPaths(files));
                var units=new ArrayList<CompilationUnitTree>();
                for(var u:task.parse()) units.add(u);
                task.analyze();
                Map<Element,String> ids=new IdentityHashMap<>();
                for(var u:units) new SourceGraph(root,task,u,out,ids,errors).scan(u,"");
            }
            if(out.checkError()) throw new IOException("Cannot write graph index");
        }
    }
}
