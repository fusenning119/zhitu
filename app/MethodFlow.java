import com.sun.source.tree.*;
import com.sun.source.util.JavacTask;
import com.sun.source.util.SourcePositions;
import com.sun.source.util.TreeScanner;
import com.sun.source.util.Trees;
import javax.tools.ToolProvider;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.regex.Pattern;

/** Parse method bodies without resolving dependencies, executing code or running annotation processors. */
public final class MethodFlow {
    record Call(String name, int line, int col, String kind) {}
    record Branch(String label, List<Step> body) {}
    record Step(String kind, String label, int line, int end, List<Call> calls, List<Branch> branches) {}
    record Method(String name, int start, int end, int col, List<Step> body) {}

    private final CompilationUnitTree unit;
    private final SourcePositions positions;
    private final String source;
    private static final Pattern SPACE = Pattern.compile("\\s+");

    MethodFlow(CompilationUnitTree unit, SourcePositions positions) throws IOException {
        this.unit = unit;
        this.positions = positions;
        this.source = unit.getSourceFile().getCharContent(true).toString();
    }

    private long start(Tree t) { return positions.getStartPosition(unit, t); }
    private long end(Tree t) { return positions.getEndPosition(unit, t); }
    private int line(long offset) { return offset < 0 ? -1 : (int) unit.getLineMap().getLineNumber(offset); }
    private int col(long offset) {
        return offset < 0 ? -1 : (int) (offset - unit.getLineMap().getStartPosition(line(offset)));
    }
    private boolean located(Tree t) { return t != null && start(t) >= 0 && end(t) > start(t); }

    private static String compact(String value) {
        String label = SPACE.matcher(value.strip()).replaceAll(" ");
        if (label.length() <= 120) return label;
        int cut = Character.isHighSurrogate(label.charAt(118)) ? 118 : 119;
        return label.substring(0, cut) + "…";
    }

    private String code(Tree t) {
        if (!located(t)) return t == null ? "" : compact(t.toString());
        return compact(source.substring((int) start(t), (int) end(t)));
    }

    private Step step(String kind, String label, Tree t, List<Call> calls, List<Branch> branches) {
        return new Step(kind, compact(label), line(start(t)), line(end(t)-1), calls, branches);
    }

    private List<Step> statements(List<? extends StatementTree> trees) {
        var result = new ArrayList<Step>();
        for (StatementTree tree : trees) result.addAll(body(tree));
        return result;
    }

    private List<Step> body(Tree t) {
        if (!located(t)) return List.of();
        if (t instanceof BlockTree block) return statements(block.getStatements());
        if (t instanceof EmptyStatementTree || t instanceof ClassTree) return List.of();
        if (t instanceof IfTree i) {
            var branches = new ArrayList<Branch>();
            branches.add(new Branch("条件成立", body(i.getThenStatement())));
            if (i.getElseStatement() != null) branches.add(new Branch("否则", body(i.getElseStatement())));
            return evaluate(t, "if", "if " + code(i.getCondition()), i.getCondition(), branches);
        }
        if (t instanceof ReturnTree r) return evaluate(t, "return", code(t), r.getExpression(), List.of());
        if (t instanceof ThrowTree r) return evaluate(t, "throw", code(t), r.getExpression(), List.of());
        if (t instanceof YieldTree y) return evaluate(t, "yield", code(t), y.getValue(), List.of());
        if (t instanceof BreakTree || t instanceof ContinueTree)
            return List.of(step(t instanceof BreakTree ? "break" : "continue", code(t), t, List.of(), List.of()));
        if (t instanceof ForLoopTree f) {
            var phases = new ArrayList<Branch>();
            if (!f.getInitializer().isEmpty()) phases.add(new Branch("进入前初始化一次", statements(f.getInitializer())));
            if (f.getCondition() != null) phases.add(new Branch("每轮先判断，条件为假时退出", body(f.getCondition())));
            phases.add(new Branch("循环体", body(f.getStatement())));
            if (!f.getUpdate().isEmpty())
                phases.add(new Branch("本轮正常结束或 continue 后更新", statements(f.getUpdate())));
            return List.of(step("loop", f.getCondition() == null ? "for · 无条件循环" : "for · " + code(f.getCondition()), t, List.of(), phases));
        }
        if (t instanceof EnhancedForLoopTree f) {
            return evaluate(t, "loop", "for · " + code(f.getVariable()) + " : " + code(f.getExpression()),
                    f.getExpression(), List.of(new Branch("对每个元素执行", body(f.getStatement()))));
        }
        if (t instanceof WhileLoopTree w) {
            return List.of(step("loop", "while " + code(w.getCondition()), t, List.of(), List.of(
                    new Branch("每轮先判断，条件为假时退出", body(w.getCondition())),
                    new Branch("条件成立时执行", body(w.getStatement())))));
        }
        if (t instanceof DoWhileLoopTree d) {
            return List.of(step("loop", "do … while " + code(d.getCondition()), t, List.of(), List.of(
                    new Branch("先执行循环体", body(d.getStatement())),
                    new Branch("每轮结束时判断，条件成立则重复", body(d.getCondition())))));
        }
        if (t instanceof TryTree tr) return tryBody(tr);
        if (t instanceof SwitchTree s) return switchBody(t, s.getExpression(), s.getCases());
        if (t instanceof SynchronizedTree s) {
            return evaluate(t, "synchronized", "synchronized " + code(s.getExpression()), s.getExpression(),
                    List.of(new Branch("持有锁时执行", body(s.getBlock()))));
        }
        if (t instanceof LabeledStatementTree l)
            return List.of(step("label", l.getLabel().toString(), t, List.of(), List.of(new Branch("带标签的语句", body(l.getStatement())))));
        if (t instanceof AssertTree a) {
            var enabled = new ArrayList<>(body(a.getCondition()));
            if (a.getDetail() != null)
                enabled.add(step("if", "断言条件为假", t, List.of(), List.of(new Branch("生成异常详情", body(a.getDetail())))));
            return List.of(step("assert", "assert " + code(a.getCondition()), t, List.of(),
                    List.of(new Branch("启用断言时检查", enabled))));
        }
        if (t instanceof VariableTree v) return evaluate(t, "statement", code(t), v.getInitializer(), List.of());
        if (t instanceof ExpressionStatementTree e) return evaluate(t, "statement", code(t), e.getExpression(), List.of());
        return evaluate(t, t instanceof ExpressionTree ? "eval" : "statement", code(t), t, List.of());
    }

    private List<Step> tryBody(TryTree t) {
        var branches = new ArrayList<Branch>();
        if (!t.getResources().isEmpty()) {
            var init = new ArrayList<Step>();
            for (Tree r : t.getResources()) init.addAll(body(r));
            branches.add(new Branch("按声明顺序打开资源", init));
        }
        branches.add(new Branch("执行 try 块", body(t.getBlock())));
        if (!t.getResources().isEmpty()) {
            var close = new ArrayList<Step>();
            for (int i = t.getResources().size()-1; i >= 0; i--) {
                Tree resource = t.getResources().get(i);
                String name = resource instanceof VariableTree v ? v.getName().toString() : code(resource);
                close.add(step("statement", "自动关闭已打开的资源 " + name, resource, List.of(), List.of()));
            }
            branches.add(new Branch("离开 try 块时逆序关闭已打开的资源", close));
        }
        for (CatchTree c : t.getCatches())
            branches.add(new Branch("catch (" + code(c.getParameter()) + ")", body(c.getBlock())));
        if (t.getFinallyBlock() != null)
            branches.add(new Branch("finally · 离开时执行", body(t.getFinallyBlock())));
        return List.of(step("try", "try", t, List.of(), branches));
    }

    private List<Step> switchBody(Tree t, ExpressionTree selector, List<? extends CaseTree> cases) {
        var branches = new ArrayList<Branch>();
        for (int i = 0; i < cases.size(); i++) {
            CaseTree c = cases.get(i);
            String labels = String.join(", ", c.getLabels().stream().map(this::code).toList());
            boolean rule = c.getCaseKind() == CaseTree.CaseKind.RULE;
            String label = (labels.equals("default") ? labels : "case " + labels)
                    + (c.getGuard() == null ? "" : " when " + code(c.getGuard()))
                    + (rule ? " →" : i+1 < cases.size() ? " :（走到段尾则贯穿）" : " :");
            List<Step> content = rule ? body(c.getBody()) : statements(c.getStatements());
            if (c.getGuard() != null)
                content = evaluate(c.getGuard(), "if", "候选模式守卫 " + code(c.getGuard()),
                        c.getGuard(), List.of(new Branch("守卫成立", content)));
            branches.add(new Branch(compact(label), content));
        }
        return evaluate(t, "switch", "switch " + code(selector), selector, branches);
    }

    private List<Step> evaluate(Tree location, String kind, String label, Tree expr, List<Branch> branches) {
        var evaluation = new Evaluation();
        evaluation.scan(expr, null);
        return evaluation.finish(location, kind, label, branches);
    }

    /** Pending calls belong to one unconditional run. Flush at a conditional or deferred expression. */
    private final class Evaluation extends TreeScanner<Void,Void> {
        final List<Step> steps = new ArrayList<>();
        final List<Call> calls = new ArrayList<>();

        List<Step> finish(Tree location, String kind, String label, List<Branch> branches) {
            steps.add(step(kind, label, location, List.copyOf(calls), branches));
            return steps;
        }

        private void flushCalls() {
            if (calls.isEmpty()) return;
            int first = calls.stream().mapToInt(Call::line).min().orElseThrow();
            int last = calls.stream().mapToInt(Call::line).max().orElseThrow();
            steps.add(new Step("eval", "按顺序求值", first, last, List.copyOf(calls), List.of()));
            calls.clear();
        }

        private void record(Tree token, String name, String kind) {
            if (!located(token)) return;
            long offset = end(token) - name.length();
            if (offset < start(token) || !source.startsWith(name, (int) offset)) {
                // An escaped identifier still has a known line but no literal token suitable for link lookup.
                calls.add(new Call(name, line(end(token)-1), -1, kind));
            } else {
                calls.add(new Call(name, line(offset), col(offset), kind));
            }
        }

        @Override public Void visitMethodInvocation(MethodInvocationTree i, Void p) {
            Tree select = i.getMethodSelect();
            if (select instanceof MemberSelectTree m) scan(m.getExpression(), p);
            scan(i.getArguments(), p);
            String name = select instanceof MemberSelectTree m ? m.getIdentifier().toString()
                    : select instanceof IdentifierTree n ? n.getName().toString() : code(select);
            record(select, name, name.equals("this") || name.equals("super") ? "construct" : "call");
            return null;
        }

        @Override public Void visitNewClass(NewClassTree n, Void p) {
            scan(n.getEnclosingExpression(), p);
            scan(n.getArguments(), p);
            Tree type = n.getIdentifier();
            while (true) {
                if (type instanceof ParameterizedTypeTree generic) type = generic.getType();
                else if (type instanceof AnnotatedTypeTree annotated) type = annotated.getUnderlyingType();
                else break;
            }
            String name = type instanceof MemberSelectTree m ? m.getIdentifier().toString()
                    : type instanceof IdentifierTree i ? i.getName().toString() : code(type);
            record(type, name, "construct");
            // Anonymous class method declarations are indexed separately.
            return null;
        }

        @Override public Void visitLambdaExpression(LambdaExpressionTree l, Void p) {
            flushCalls();
            steps.add(step("deferred", "λ 回调", l, List.of(),
                    List.of(new Branch("回调被调用时执行", body(l.getBody())))));
            return null;
        }

        @Override public Void visitMemberReference(MemberReferenceTree r, Void p) {
            scan(r.getQualifierExpression(), p);
            flushCalls();
            String name = r.getMode() == MemberReferenceTree.ReferenceMode.NEW ? "new" : r.getName().toString();
            record(r, name, "reference");
            Step target = step("eval", code(r), r, List.copyOf(calls), List.of());
            calls.clear();
            steps.add(step("deferred", "方法引用 " + code(r), r, List.of(),
                    List.of(new Branch("引用被调用时执行", List.of(target)))));
            return null;
        }

        @Override public Void visitBinary(BinaryTree b, Void p) {
            boolean and = b.getKind() == Tree.Kind.CONDITIONAL_AND;
            if (!and && b.getKind() != Tree.Kind.CONDITIONAL_OR) return super.visitBinary(b,p);
            flushCalls();
            scan(b.getLeftOperand(), p);
            steps.add(step("shortCircuit", code(b.getLeftOperand()) + (and ? " && …" : " || …"), b,
                    List.copyOf(calls), List.of(new Branch(and ? "左侧为真，求值右侧" : "左侧为假，求值右侧",
                            body(b.getRightOperand())))));
            calls.clear();
            return null;
        }

        @Override public Void visitConditionalExpression(ConditionalExpressionTree c, Void p) {
            flushCalls();
            scan(c.getCondition(), p);
            steps.add(step("conditional", code(c.getCondition()) + " ? … : …", c, List.copyOf(calls), List.of(
                    new Branch("条件成立", body(c.getTrueExpression())),
                    new Branch("否则", body(c.getFalseExpression())))));
            calls.clear();
            return null;
        }

        @Override public Void visitSwitchExpression(SwitchExpressionTree s, Void p) {
            flushCalls();
            steps.addAll(switchBody(s, s.getExpression(), s.getCases()));
            return null;
        }

        @Override public Void visitClass(ClassTree t, Void p) { return null; }
        @Override public Void visitAnnotation(AnnotationTree t, Void p) { return null; }
    }

    List<Method> methods() {
        var methods = new ArrayList<Method>();
        new TreeScanner<Void,Void>() {
            void add(Tree t, String name, Tree root) {
                // Keep source order when a bodyless declaration shares a line and name with an implementation.
                if (located(t))
                    methods.add(new Method(name, line(start(t)), line(end(t)-1), col(start(t)), root == null ? null : body(root)));
            }
            @Override public Void visitMethod(MethodTree t, Void p) {
                add(t, t.getName().toString(), t.getBody());
                return super.visitMethod(t,p);
            }
            @Override public Void visitLambdaExpression(LambdaExpressionTree t, Void p) {
                add(t, "λ 回调", t.getBody());
                return super.visitLambdaExpression(t,p);
            }
        }.scan(unit, null);
        return methods;
    }

    private static void string(Writer out, String value) throws IOException {
        out.write('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"' -> out.write("\\\"");
                case '\\' -> out.write("\\\\");
                case '\n' -> out.write("\\n");
                case '\t' -> out.write("\\t");
                case '\r' -> out.write("\\r");
                default -> {
                    if (c < 32) out.write(String.format("\\u%04x", (int)c));
                    else out.write(c);
                }
            }
        }
        out.write('"');
    }

    private static void fields(Writer out, Object... fields) throws IOException {
        out.write('{');
        boolean comma = false;
        for (int i = 0; i < fields.length; i += 2) {
            if (fields[i+1] == null) continue;
            if (comma) out.write(',');
            string(out, (String)fields[i]);
            out.write(':');
            json(out, fields[i+1]);
            comma = true;
        }
        out.write('}');
    }

    private static void json(Writer out, Object value) throws IOException {
        if (value instanceof List<?> items) {
            out.write('[');
            for (int i = 0; i < items.size(); i++) {
                if (i != 0) out.write(',');
                json(out, items.get(i));
            }
            out.write(']');
        } else if (value instanceof Method m) {
            fields(out, "name",m.name(), "start",m.start(), "end",m.end(), "col",m.col(), "body",m.body());
        } else if (value instanceof Step s) {
            fields(out, "kind",s.kind(), "label",s.label(), "line",s.line(), "end",s.end(),
                    "calls",s.calls().isEmpty() ? null : s.calls(), "branches",s.branches().isEmpty() ? null : s.branches());
        } else if (value instanceof Branch b) {
            fields(out, "label",b.label(), "body",b.body());
        } else if (value instanceof Call c) {
            fields(out, "name",c.name(), "line",c.line(), "col",c.col(), "kind",c.kind());
        } else if (value instanceof Number n) out.write(n.toString());
        else string(out, (String)value);
    }

    public static void main(String[] args) throws IOException {
        if (args.length != 2) throw new IllegalArgumentException("MethodFlow <numbered Java source directory> <output.json>");
        List<Path> files;
        try (var paths = Files.list(Path.of(args[0]))) {
            files = paths.filter(p -> p.getFileName().toString().matches("[0-9]+\\.java")).sorted().toList();
        }
        var compiler = ToolProvider.getSystemJavaCompiler();
        try (var manager = compiler.getStandardFileManager(null, Locale.ROOT, StandardCharsets.UTF_8);
             var out = Files.newBufferedWriter(Path.of(args[1]), StandardCharsets.UTF_8)) {
            out.write('{');
            boolean comma = false;
            for (int begin = 0; begin < files.size(); begin += 64) {
                var batch = files.subList(begin, Math.min(begin+64, files.size()));
                var task = (JavacTask) compiler.getTask(null, manager, diagnostic -> {}, List.of("-proc:none"),
                        null, manager.getJavaFileObjectsFromPaths(batch));
                SourcePositions positions = Trees.instance(task).getSourcePositions();
                for (var unit : task.parse()) {
                    if (comma) out.write(',');
                    String filename = Path.of(unit.getSourceFile().toUri()).getFileName().toString();
                    string(out, filename.substring(0, filename.length()-5));
                    out.write(':');
                    json(out, new MethodFlow(unit, positions).methods());
                    comma = true;
                }
            }
            out.write('}');
        }
    }
}
