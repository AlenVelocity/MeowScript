package main

import (
	"fmt"
	"go/ast"
	"go/token"
	"go/types"
	"strings"
)

// exit is a jump that leaves more than one loop of MeowScript.
type exit struct {
	flag   string
	goOn   bool
	target *loop
}

func (f *fe) body(ft *ast.FuncType, body *ast.BlockStmt) {
	if ft.Results != nil {
		for _, r := range ft.Results.List {
			for _, n := range r.Names {
				o, _ := f.info.Defs[n].(*types.Var)
				if n.Name == "_" || o == nil {
					o = types.NewVar(n.Pos(), nil, "unused", f.info.TypeOf(r.Type))
				}
				f.results = append(f.results, o)
				f.line("scratch %s = %s;", f.name(o), f.boxIf(o, f.g.zero(f.sub(o.Type()))))
			}
		}
	}
	if !hasDefer(body) {
		f.block(body.List)
		if len(f.results) > 0 && !ends(body.List) {
			f.ret(nil, body)
		}
		return
	}
	if simpleDefers(ft, body) {
		f.isSimple = true
		for _, s := range body.List {
			f.stmt(s, "")
		}
		if !ends(body.List) && f.sig.Results().Len() == 0 {
			f.runLast()
		}
		return
	}
	later, work := f.fresh("later"), f.fresh("work")
	f.line("scratch %s = [];", later)
	f.line("scratch %s = pawction() {", work)
	f.depth++
	f.defers = later
	f.block(body.List)
	f.depth--
	f.line("};")
	if f.sig.Results().Len() > 0 {
		result := f.fresh("result")
		f.line("scratch %s = %s();", result, work)
		f.line("run_backwards(%s);", later)
		f.line("tail %s;", result)
	} else {
		f.line("%s();", work)
		f.line("run_backwards(%s);", later)
	}
}

func hasDefer(body ast.Node) bool {
	found := false
	ast.Inspect(body, func(n ast.Node) bool {
		switch n.(type) {
		case *ast.FuncLit:
			return false
		case *ast.DeferStmt:
			found = true
		}
		return !found
	})
	return found
}

// simpleDefers says whether everything that's deferred can be written where the pawction returns:
// each is reached by every return after it, and none changes the result.
func simpleDefers(ft *ast.FuncType, body *ast.BlockStmt) bool {
	found, all := 0, 0
	simple := true
	named := ft.Results != nil && len(ft.Results.List) > 0 && len(ft.Results.List[0].Names) > 0
	var in func(list []ast.Stmt, isAll bool)
	in = func(list []ast.Stmt, isAll bool) {
		for _, s := range list {
			switch s := s.(type) {
			case *ast.DeferStmt:
				if isAll || ends(list) {
					found++
				}
				if lit, ok := s.Call.Fun.(*ast.FuncLit); ok {
					simple = simple && !named && len(s.Call.Args) == 0
					ast.Inspect(lit.Body, func(n ast.Node) bool {
						if _, ok := n.(*ast.ReturnStmt); ok {
							simple = false
						}
						return simple
					})
				}
			case *ast.IfStmt:
				in(s.Body.List, false)
				if b, ok := s.Else.(*ast.BlockStmt); ok {
					in(b.List, false)
				}
			}
		}
	}
	in(body.List, true)
	ast.Inspect(body, func(n ast.Node) bool {
		switch n.(type) {
		case *ast.FuncLit:
			return false
		case *ast.DeferStmt:
			all++
		}
		return true
	})
	return simple && found == all
}

// runLast writes what has been deferred so far.
func (f *fe) runLast() {
	for i := len(f.last) - 1; i >= 0; i-- {
		f.last[i]()
	}
}

func ends(list []ast.Stmt) bool {
	if len(list) == 0 {
		return false
	}
	_, ok := list[len(list)-1].(*ast.ReturnStmt)
	return ok
}

func (f *fe) boxIf(o types.Object, value string) string {
	if f.boxed[o] {
		return "{ v: " + value + " }"
	}
	return value
}

func (f *fe) block(list []ast.Stmt) {
	before := len(f.last)
	for _, s := range list {
		f.stmt(s, "")
	}
	f.last = f.last[:before]
}

func (f *fe) inner(list []ast.Stmt) {
	f.depth++
	f.block(list)
	f.depth--
}

func (f *fe) stmt(s ast.Stmt, label string) {
	switch s := s.(type) {
	case *ast.BlockStmt:
		f.block(s.List)
	case *ast.EmptyStmt:
	case *ast.LabeledStmt:
		f.stmt(s.Stmt, s.Label.Name)
	case *ast.ExprStmt:
		f.exprStmt(s)
	case *ast.AssignStmt:
		f.assign(s)
	case *ast.IncDecStmt:
		op := token.ADD
		if s.Tok == token.DEC {
			op = token.SUB
		}
		f.change(s.X, op, "1")
	case *ast.DeclStmt:
		f.decl(s.Decl.(*ast.GenDecl))
	case *ast.ReturnStmt:
		f.ret(s.Results, s)
	case *ast.IfStmt:
		if f.isTrace(s) {
			return
		}
		if s.Init != nil {
			f.stmt(s.Init, "")
		}
		f.ifStmt(s, "purrhaps")
	case *ast.ForStmt:
		f.forStmt(s, label)
	case *ast.RangeStmt:
		f.rangeStmt(s, label)
	case *ast.SwitchStmt:
		f.switchStmt(s, label)
	case *ast.TypeSwitchStmt:
		f.typeSwitch(s, label)
	case *ast.BranchStmt:
		f.branch(s)
	case *ast.DeferStmt:
		f.deferStmt(s)
	default:
		f.line("%s;", f.bad(s, fmt.Sprintf("statement %T", s)))
	}
}

func (f *fe) exprStmt(s *ast.ExprStmt) {
	if c, ok := s.X.(*ast.CallExpr); ok {
		if f.info.Types[c.Fun].IsBuiltin() {
			if id, ok := c.Fun.(*ast.Ident); ok && id.Name == "panic" {
				f.line("yowl %s;", f.panicText(c.Args[0]))
				return
			}
		}
		if sel, ok := c.Fun.(*ast.SelectorExpr); ok {
			if m, ok := f.info.Uses[sel.Sel].(*types.Func); ok && m.Pkg() != nil {
				switch {
				case m.Pkg().Path() == "sync/atomic" && m.Name() == "Store":
					f.set(sel.X, f.expr(c.Args[0]))
					return
				case m.Pkg().Name() == "debug":
					return
				case m.Pkg().Path() == "sync":
					return
				}
			}
		}
	}
	f.line("%s;", f.expr(s.X))
}

func (f *fe) panicText(e ast.Expr) string {
	if v := f.info.Types[e].Value; v != nil {
		return f.expr(e)
	}
	text := "it broke"
	ast.Inspect(e, func(n ast.Node) bool {
		if l, ok := n.(*ast.BasicLit); ok && l.Kind == token.STRING && text == "it broke" {
			text = strings.Trim(l.Value, "\"`")
		}
		return true
	})
	return quote(text)
}

func (f *fe) ret(results []ast.Expr, at ast.Node) {
	want := f.sig.Results()
	if len(results) == 0 {
		switch len(f.results) {
		case 0:
			f.giveBack("")
		case 1:
			f.giveBack(f.read(f.results[0]))
		default:
			var parts []string
			for i, r := range f.results {
				parts = append(parts, fmt.Sprintf("r%d: %s", i, f.read(r)))
			}
			f.giveBack("{ " + strings.Join(parts, ", ") + " }")
		}
		return
	}
	if len(results) == 1 {
		if want.Len() > 1 {
			f.giveBack(f.expr(results[0]))
			return
		}
		f.giveBack(f.value(results[0], f.sub(want.At(0).Type())))
		return
	}
	var parts []string
	for i, r := range results {
		parts = append(parts, fmt.Sprintf("r%d: %s", i, f.value(r, f.sub(want.At(i).Type()))))
	}
	f.giveBack("{ " + strings.Join(parts, ", ") + " }")
}

// giveBack returns from the pawction that the Go has here, which can take more than one step.
func (f *fe) giveBack(value string) {
	for i := len(f.loops) - 1; i >= 0; i-- {
		l := f.loops[i]
		if !l.given {
			continue
		}
		if l.out == "" {
			l.out = f.fresh("out")
		}
		if value != "" {
			f.line("amew %s = %s;", l.out, value)
		}
		f.line("amew %s_left = purrfect;", l.out)
		f.line("tail clawful;")
		return
	}
	if value != "" && len(f.last) > 0 {
		result := f.fresh("result")
		f.line("scratch %s = %s;", result, value)
		value = result
	}
	f.runLast()
	if value == "" {
		f.line("tail;")
		return
	}
	f.line("tail %s;", value)
}

// again starts the next round of a loop from right inside of it, and leave ends the loop.
func (f *fe) again(l *loop) {
	if l.post != nil {
		l.post()
	}
	if l.given {
		f.line("tail purrfect;")
		return
	}
	f.line("continue;")
}

func (f *fe) leave(l *loop) {
	if l.given {
		f.line("tail clawful;")
		return
	}
	f.line("hiss;")
}

func (f *fe) read(o types.Object) string {
	if f.boxed[o] {
		return f.name(o) + "'s v"
	}
	return f.name(o)
}

func (f *fe) decl(d *ast.GenDecl) {
	if d.Tok != token.VAR {
		return
	}
	for _, s := range d.Specs {
		v := s.(*ast.ValueSpec)
		if len(v.Values) == 1 && len(v.Names) > 1 {
			f.several(identExprs(v.Names), v.Values[0], true)
			continue
		}
		for i, n := range v.Names {
			if n.Name == "_" {
				continue
			}
			o := f.info.Defs[n]
			t := f.sub(o.Type())
			value := f.g.zero(t)
			if i < len(v.Values) {
				value = f.owned(o, v.Values[i], t)
			}
			f.line("scratch %s = %s;", f.name(o), f.boxIf(o, value))
		}
	}
}

func identExprs(ids []*ast.Ident) []ast.Expr {
	var out []ast.Expr
	for _, id := range ids {
		out = append(out, id)
	}
	return out
}

// owned is a value for a variable. If the variable grows in place later, it needs its own furrball.
func (f *fe) owned(o types.Object, e ast.Expr, t types.Type) string {
	v := f.value(e, t)
	if o != nil && f.g.grows[o] && f.g.rep(t) == repSlice && !f.isFresh(e) {
		return f.g.sliceHelper("clone", f.g.elem(t)) + "(" + v + ")"
	}
	return v
}

func (f *fe) objOf(e ast.Expr) types.Object {
	if id, ok := ast.Unparen(e).(*ast.Ident); ok {
		if o := f.info.Defs[id]; o != nil {
			return o
		}
		return f.info.Uses[id]
	}
	return nil
}

func (f *fe) assign(s *ast.AssignStmt) {
	if s.Tok != token.ASSIGN && s.Tok != token.DEFINE {
		op := map[token.Token]token.Token{token.ADD_ASSIGN: token.ADD, token.SUB_ASSIGN: token.SUB, token.MUL_ASSIGN: token.MUL,
			token.QUO_ASSIGN: token.QUO, token.REM_ASSIGN: token.REM, token.AND_ASSIGN: token.AND, token.OR_ASSIGN: token.OR,
			token.XOR_ASSIGN: token.XOR, token.SHL_ASSIGN: token.SHL, token.SHR_ASSIGN: token.SHR, token.AND_NOT_ASSIGN: token.AND_NOT}[s.Tok]
		rhs := s.Rhs[0]
		if u, ok := ast.Unparen(rhs).(*ast.UnaryExpr); ok && op == token.AND && u.Op == token.XOR && f.info.Types[rhs].Value == nil {
			f.change(s.Lhs[0], token.AND_NOT, f.expr(u.X))
			return
		}
		f.change(s.Lhs[0], op, f.expr(rhs))
		return
	}
	if len(s.Lhs) > 1 && len(s.Rhs) == 1 {
		f.several(s.Lhs, s.Rhs[0], s.Tok == token.DEFINE)
		return
	}
	if len(s.Lhs) == 1 {
		f.one(s.Lhs[0], s.Rhs[0], s.Tok == token.DEFINE)
		return
	}
	// All of the right side comes before any of the left.
	var temps []string
	for i, r := range s.Rhs {
		t := f.fresh("next")
		temps = append(temps, t)
		f.line("scratch %s = %s;", t, f.owned(f.objOf(s.Lhs[i]), r, f.lhsType(s.Lhs[i], r)))
	}
	for i, l := range s.Lhs {
		f.store(l, temps[i], s.Tok == token.DEFINE)
	}
}

func (f *fe) lhsType(l, r ast.Expr) types.Type {
	if t := f.info.TypeOf(l); t != nil {
		return f.sub(t)
	}
	return f.typeOf(r)
}

func (f *fe) one(l, r ast.Expr, define bool) {
	t := f.lhsType(l, r)
	if c, ok := ast.Unparen(r).(*ast.CallExpr); ok && !define {
		if id, ok := ast.Unparen(c.Fun).(*ast.Ident); ok && id.Name == "append" && f.info.Types[c.Fun].IsBuiltin() {
			if same(f, l, c.Args[0]) {
				f.set(l, f.appended(c, true))
				return
			}
		}
	}
	if x, ok := ast.Unparen(r).(*ast.SliceExpr); ok && !define && x.Low == nil && x.High != nil && f.g.rep(t) == repSlice && same(f, l, x.X) {
		f.set(l, f.g.sliceHelper("shrink", f.g.elem(t))+"("+f.expr(x.X)+", "+f.expr(x.High)+")")
		return
	}
	f.store(l, f.owned(f.objOf(l), r, t), define)
}

func same(f *fe, a, b ast.Expr) bool {
	return types.ExprString(a) == types.ExprString(b)
}

func (f *fe) store(l ast.Expr, value string, define bool) {
	if id, ok := l.(*ast.Ident); ok && define {
		if id.Name == "_" {
			f.line("%s;", value)
			return
		}
		if o := f.info.Defs[id]; o != nil {
			f.line("scratch %s = %s;", f.name(o), f.boxIf(o, value))
			return
		}
	}
	f.set(l, value)
}

// set writes to a place that exists.
func (f *fe) set(l ast.Expr, value string) {
	l = ast.Unparen(l)
	switch e := l.(type) {
	case *ast.Ident:
		if e.Name == "_" {
			f.line("%s;", value)
			return
		}
		f.line("amew %s = %s;", f.ident(e), value)
		return
	case *ast.SelectorExpr:
		if sel := f.info.Selections[e]; sel != nil && sel.Kind() == types.FieldVal {
			if owner := f.nodeOwner(e, sel); owner != "" {
				f.line("%s;", f.setNode(e, owner, sel.Obj().(*types.Var), value))
				return
			}
			if v := sel.Obj().(*types.Var); v.Embedded() && f.g.rep(f.typeOf(e)) == repValue {
				f.line("%s(%s, %s);", f.g.assigner(f.typeOf(e)), f.expr(e), value)
				return
			}
		}
		f.line("amew %s = %s;", place(f.expr(e)), value)
		return
	case *ast.IndexExpr:
		t := f.typeOf(e.X)
		if m, ok := t.Underlying().(*types.Map); ok {
			f.line("%s(%s, %s, %s);", f.g.mapHelper("map_set", m), f.expr(e.X), f.g.mapKey(m.Key(), f.expr(e.Index)), value)
			return
		}
		f.line("amew %s[%s] = %s;", wrap(f.expr(e.X), 12), f.expr(e.Index), value)
		return
	case *ast.StarExpr:
		if f.repOf(e.X) == repBox {
			f.line("amew %s's v = %s;", wrap(f.expr(e.X), 12), value)
			return
		}
		f.line("%s(%s, %s);", f.g.assigner(f.typeOf(e)), f.expr(e.X), value)
		return
	}
	f.bad(l, fmt.Sprintf("assignment to %T", l))
}

// nodeOwner gives the node that a field is of, if it's of one.
func (f *fe) nodeOwner(e *ast.SelectorExpr, sel *types.Selection) string {
	x, t := f.expr(e.X), f.typeOf(e.X)
	index := sel.Index()
	for i := range index {
		if r := f.g.rep(t); r == repNode || r == repList {
			return x
		}
		x, t = f.path(x, t, index[i:i+1])
	}
	return ""
}

func (f *fe) setNode(e *ast.SelectorExpr, x string, v *types.Var, value string) string {
	switch v.Name() {
	case "Symbol", "LocalSymbol", "Locals", "NextContainer", "FlowNode", "EndFlowNode", "FallthroughFlowNode", "ReturnFlowNode":
		return "set_node_" + snake(v.Name()) + "(" + x + ", " + value + ")"
	case "Flags":
		return "set_node_flags(" + x + ", " + value + ")"
	case "Parent":
		return "set_parent(" + x + ", " + value + ")"
	case "Loc":
		return "set_node_range(" + x + ", " + value + ")"
	}
	read := f.expr(e)
	if strings.HasPrefix(read, "file_of(") {
		return "amew " + read + " = " + value
	}
	return f.bad(e, "write to node field "+v.Name())
}

// change is an assignment with an operator.
func (f *fe) change(l ast.Expr, op token.Token, by string) {
	l = ast.Unparen(l)
	if op == token.QUO && f.repOf(l) == repInt {
		f.set(l, "trunc("+wrap(f.expr(l), 10)+" / "+wrap(by, 11)+")")
		return
	}
	plain := func() string {
		x := f.expr(l)
		if op == token.AND_NOT {
			return wrap(x, 9) + " - (" + wrap(x, 7) + " & " + wrap(by, 8) + ")"
		}
		return wrap(x, binding[op]) + " " + op.String() + " " + wrap(by, binding[op]+1)
	}
	special := op == token.AND_NOT
	switch e := l.(type) {
	case *ast.IndexExpr:
		if f.repOf(e.X) == repMap {
			special = true
		}
	case *ast.SelectorExpr:
		if sel := f.info.Selections[e]; sel != nil && f.nodeOwner(e, sel) != "" {
			special = true
		}
	}
	if special {
		f.set(l, plain())
		return
	}
	f.line("amew %s %s= %s;", place(f.expr(l)), op.String(), by)
}

// several is `a, b := f()` and the ways to ask whether something is there.
func (f *fe) several(ls []ast.Expr, r ast.Expr, define bool) {
	r = ast.Unparen(r)
	blank := func(i int) bool {
		id, ok := ls[i].(*ast.Ident)
		return ok && id.Name == "_"
	}
	switch e := r.(type) {
	case *ast.IndexExpr:
		m := f.typeOf(e.X).Underlying().(*types.Map)
		table, at := f.fresh("table"), f.fresh("place")
		f.line("scratch %s = %s;", table, f.expr(e.X))
		f.line("scratch %s = %s(%s, %s);", at, f.g.mapHelper("map_place", m), table, f.g.mapKey(m.Key(), f.expr(e.Index)))
		if !blank(0) {
			f.store(ls[0], fmt.Sprintf("purrhaps %s < 0 { %s } meowtually { %s's items[%s] }", at, f.g.zero(m.Elem()), table, at), define)
		}
		if !blank(1) {
			f.store(ls[1], at+" >= 0", define)
		}
		return
	case *ast.TypeAssertExpr:
		v := f.fresh("value")
		f.line("scratch %s = %s;", v, f.expr(e.X))
		t := f.typeOf(e.Type)
		test := f.isOf(v, t, e)
		if !blank(0) {
			f.store(ls[0], fmt.Sprintf("purrhaps %s { %s } meowtually { %s }", test, f.g.fromAny(v, t), f.g.zero(t)), define)
		}
		if !blank(1) {
			f.store(ls[1], test, define)
		}
		return
	}
	if len(ls) == 0 {
		return
	}
	result := f.fresh("both")
	f.line("scratch %s = %s;", result, f.expr(r))
	for i, l := range ls {
		if !blank(i) {
			f.store(l, fmt.Sprintf("%s's r%d", result, i), define)
		}
	}
}

func (g *gen) fromAny(v string, t types.Type) string {
	if isBig(t) {
		return "text_as_big(" + v + ")"
	}
	switch g.rep(t) {
	case repString:
		return "as_text(" + v + ")"
	case repBool:
		return "as_boolean(" + v + ")"
	case repFloat, repInt:
		return "as_number(" + v + ")"
	}
	return v
}

// isOf tests which kind of value something is.
func (f *fe) isOf(v string, t types.Type, at ast.Node) string {
	if isBig(t) {
		return "is_big(" + v + ")"
	}
	if f.g.rep(t) == repString {
		return "is_plain_text(" + v + ")"
	}
	kind := map[rep]string{repString: "whiskers", repFloat: "number", repInt: "number", repBool: "boolean", repValue: "object",
		repPtr: "object", repSlice: "furrball", repNode: "number"}[f.g.rep(t)]
	if kind == "" {
		return f.bad(at, "type test for "+t.String())
	}
	return "furreal " + wrap(v, 12) + " == \"" + kind + "\""
}

func (f *fe) typeSwitch(s *ast.TypeSwitchStmt, label string) {
	if s.Init != nil {
		f.stmt(s.Init, "")
	}
	var x ast.Expr
	if a, ok := s.Assign.(*ast.AssignStmt); ok {
		x = a.Rhs[0].(*ast.TypeAssertExpr).X
	} else {
		x = s.Assign.(*ast.ExprStmt).X.(*ast.TypeAssertExpr).X
	}
	v := f.fresh("value")
	f.line("scratch %s = %s;", v, f.expr(x))
	word := "purrhaps"
	var other *ast.CaseClause
	l := &loop{stmt: s, label: label}
	f.loops = append(f.loops, l)
	bind := func(c *ast.CaseClause) {
		if o := f.info.Implicits[c]; o != nil {
			f.names[o] = v
			if len(c.List) == 1 {
				f.names[o] = f.g.fromAny(v, o.Type())
			}
		}
	}
	for _, c := range s.Body.List {
		c := c.(*ast.CaseClause)
		if c.List == nil {
			other = c
			continue
		}
		var tests []string
		for _, t := range c.List {
			if f.isNil(t) {
				tests = append(tests, v+" == mew")
				continue
			}
			tests = append(tests, f.isOf(v, f.typeOf(t), t))
		}
		bind(c)
		f.line("%s %s {", word, strings.Join(tests, " || "))
		f.inner(c.Body)
		word = "} meowtually purrhaps"
	}
	if other != nil {
		bind(other)
		if word == "purrhaps" {
			f.block(other.Body)
			f.loops = f.loops[:len(f.loops)-1]
			return
		}
		f.line("} meowtually {")
		f.inner(other.Body)
	}
	f.line("}")
	f.loops = f.loops[:len(f.loops)-1]
}

func (f *fe) ifStmt(s *ast.IfStmt, word string) {
	if v := f.info.Types[s.Cond].Value; v != nil && v.ExactString() == "false" && s.Else == nil && word == "purrhaps" {
		return
	}
	f.ifWith(s, word, f.expr(s.Cond))
}

func (f *fe) ifWith(s *ast.IfStmt, word, cond string) {
	f.line("%s %s {", word, cond)
	f.inner(s.Body.List)
	switch e := s.Else.(type) {
	case nil:
		f.line("}")
	case *ast.BlockStmt:
		f.line("} meowtually {")
		f.inner(e.List)
		f.line("}")
	case *ast.IfStmt:
		if e.Init == nil {
			// What comes before the condition can't be between the two.
			outer := f.buf
			f.buf = &strings.Builder{}
			cond := f.expr(e.Cond)
			before := f.buf.String()
			f.buf = outer
			if before == "" {
				f.ifWith(e, "} meowtually purrhaps", cond)
				return
			}
		}
		f.line("} meowtually {")
		f.inner([]ast.Stmt{e})
		f.line("}")
	}
}

// ---- Loops and jumps ------------------------------------------------------------------------

// looped writes a loop, with the flags that jumps out of several loops need.
func (f *fe) looped(l *loop, write func()) {
	outer := f.buf
	f.buf = &strings.Builder{}
	f.loops = append(f.loops, l)
	write()
	f.loops = f.loops[:len(f.loops)-1]
	text := f.buf.String()
	f.buf = outer
	var next *loop
	for i := len(f.loops) - 1; i >= 0 && next == nil; i-- {
		if f.loops[i].isLoop {
			next = f.loops[i]
		}
	}
	for _, e := range l.exits {
		if e.target == next {
			f.line("scratch %s = clawful;", e.flag)
		}
	}
	f.buf.WriteString(text)
	for _, e := range l.exits {
		f.line("purrhaps %s {", e.flag)
		f.depth++
		switch {
		case e.target != next:
			if next == nil {
				panic("a jump to nowhere in " + f.where)
			}
			next.exits = append(next.exits, e)
			f.leave(next)
		case e.goOn:
			f.again(next)
		default:
			f.leave(next)
		}
		f.depth--
		f.line("}")
	}
}

func (f *fe) branch(s *ast.BranchStmt) {
	if s.Tok == token.FALLTHROUGH {
		return
	}
	goOn := s.Tok == token.CONTINUE
	var target *loop
	var crossed []*loop
	for i := len(f.loops) - 1; i >= 0; i-- {
		l := f.loops[i]
		_, isFor := l.stmt.(*ast.ForStmt)
		_, isRange := l.stmt.(*ast.RangeStmt)
		if s.Label != nil && l.label == s.Label.Name || s.Label == nil && (!goOn || isFor || isRange) {
			target = l
			break
		}
		if l.isLoop {
			crossed = append(crossed, l)
		}
	}
	if target == nil || !target.isLoop {
		f.bad(s, "jump")
		return
	}
	if len(crossed) == 0 {
		if goOn {
			f.again(target)
		} else {
			f.leave(target)
		}
		return
	}
	flag := f.fresh("leave")
	f.line("amew %s = purrfect;", flag)
	f.leave(crossed[0])
	crossed[0].exits = append(crossed[0].exits, exit{flag, goOn, target})
}

func (f *fe) forStmt(s *ast.ForStmt, label string) {
	if s.Init != nil {
		f.stmt(s.Init, "")
	}
	l := &loop{stmt: s, label: label, isLoop: true}
	if s.Post != nil {
		l.post = func() { f.stmt(s.Post, "") }
	}
	f.looped(l, func() {
		if s.Cond != nil {
			f.line("furrever %s {", f.expr(s.Cond))
		} else {
			f.line("furrever {")
		}
		f.inner(s.Body.List)
		if s.Post != nil && !leaves(s.Body.List) {
			f.depth++
			f.stmt(s.Post, "")
			f.depth--
		}
		f.line("}")
	})
}

// deletes says whether something is taken out of a map or a set in some statements.
func deletes(body ast.Node) bool {
	found := false
	ast.Inspect(body, func(n ast.Node) bool {
		if c, ok := n.(*ast.CallExpr); ok {
			switch x := c.Fun.(type) {
			case *ast.Ident:
				found = found || x.Name == "delete"
			case *ast.SelectorExpr:
				found = found || x.Sel.Name == "Delete"
			}
		}
		return !found
	})
	return found
}

// leaves says whether what comes after some statements can't be reached.
func leaves(list []ast.Stmt) bool {
	if len(list) == 0 {
		return false
	}
	switch s := list[len(list)-1].(type) {
	case *ast.ReturnStmt:
		return true
	case *ast.BranchStmt:
		return s.Tok != token.FALLTHROUGH
	}
	return false
}

// overOrdered walks the maps and sets that keep their order, items added on the way included.
func (f *fe) overOrdered(s *ast.RangeStmt, l *loop, bind func(ast.Expr, string), key, value bool) bool {
	c, ok := ast.Unparen(s.X).(*ast.CallExpr)
	if !ok || len(c.Args) != 0 {
		return false
	}
	sel, ok := c.Fun.(*ast.SelectorExpr)
	if !ok || f.info.Selections[sel] == nil {
		return false
	}
	t := f.typeOf(sel.X)
	if p, ok := t.Underlying().(*types.Pointer); ok {
		t = p.Elem()
	}
	named, ok := t.(*types.Named)
	if !ok || named.Obj().Pkg() == nil || named.Obj().Pkg().Name() != "collections" {
		return false
	}
	isSet, what := named.Obj().Name() == "OrderedSet", sel.Sel.Name
	if !isSet && named.Obj().Name() != "OrderedMap" || what != "Keys" && what != "Values" && what != "Entries" {
		return false
	}
	x, keys, i := f.fresh("ordered"), f.fresh("keys"), f.fresh("i")
	f.line("scratch %s = %s;", x, f.expr(sel.X))
	inside := x
	if isSet {
		inside = x + "'s m"
	}
	f.line("scratch %s = purrhaps %s == mew { mew } meowtually { %s's keys };", keys, x, inside)
	f.looped(l, func() {
		f.line("scratch %s = 0;", i)
		f.line("furrever %s != mew && %s < length(%s) {", keys, i, keys)
		f.depth++
		at := fmt.Sprintf("%s[%s]", keys, i)
		item := func() string {
			m := types.NewMap(named.TypeArgs().At(0), named.TypeArgs().At(1))
			return f.g.mapHelper("map_get", m) + "(" + x + "'s mp, " + f.g.mapKey(m.Key(), at) + ")"
		}
		if key {
			if what == "Values" && !isSet {
				bind(s.Key, item())
			} else {
				bind(s.Key, at)
			}
		}
		if value {
			bind(s.Value, item())
		}
		f.line("amew %s += 1;", i)
		f.block(s.Body.List)
		f.depth--
		f.line("}")
	})
	return true
}

func (f *fe) rangeStmt(s *ast.RangeStmt, label string) {
	t := f.typeOf(s.X)
	l := &loop{stmt: s, label: label, isLoop: true}
	has := func(e ast.Expr) bool {
		id, ok := e.(*ast.Ident)
		return e != nil && !(ok && id.Name == "_")
	}
	key, value := has(s.Key), s.Value != nil && has(s.Value)
	bind := func(e ast.Expr, c string) {
		if s.Tok == token.DEFINE {
			o := f.info.Defs[e.(*ast.Ident)]
			f.line("scratch %s = %s;", f.name(o), f.boxIf(o, c))
		} else {
			f.set(e, c)
		}
	}
	walk := func(count, index string, item func(string) string) {
		f.line("fur %s ~ %s {", index, count)
		f.depth++
		if key {
			bind(s.Key, index)
		}
		if value {
			bind(s.Value, item(index))
		}
		f.block(s.Body.List)
		f.depth--
		f.line("}")
	}
	// The index can be the variable of the loop itself if nothing changes it.
	indexName := func() string {
		if key && s.Tok == token.DEFINE {
			o := f.info.Defs[s.Key.(*ast.Ident)]
			if !f.boxed[o] && !f.g.assigned[o] {
				key = false
				return f.name(o)
			}
		}
		return f.fresh("i")
	}
	if f.overTable(s, l, bind, key, value) {
		return
	}
	if f.overOrdered(s, l, bind, key, value) {
		return
	}
	if _, ok := t.Underlying().(*types.Signature); ok {
		sig := t.Underlying().(*types.Signature)
		yield := sig.Params().At(0).Type().Underlying().(*types.Signature)
		seq := f.fresh("walk")
		f.line("scratch %s = %s;", seq, f.expr(s.X))
		outer := f.buf
		f.buf = &strings.Builder{}
		l.given = true
		f.looped(l, func() {
			names := []string{f.fresh("k"), f.fresh("v")}[:yield.Params().Len()]
			f.line("%s(pawction(%s) {", seq, strings.Join(names, ", "))
			f.depth++
			if key {
				bind(s.Key, names[0])
			}
			if value {
				bind(s.Value, names[1])
			}
			f.block(s.Body.List)
			f.line("purrfect")
			f.depth--
			f.line("});")
		})
		text := f.buf.String()
		f.buf = outer
		if l.out == "" {
			f.buf.WriteString(text)
			return
		}
		f.line("scratch %s = mew;", l.out)
		f.line("scratch %s_left = clawful;", l.out)
		f.buf.WriteString(text)
		f.line("purrhaps %s_left {", l.out)
		f.depth++
		if f.sig.Results().Len() == 0 {
			f.giveBack("")
		} else {
			f.giveBack(l.out)
		}
		f.depth--
		f.line("}")
		return
	}
	switch f.g.rep(t) {
	case repInt:
		f.looped(l, func() {
			count := f.expr(s.X)
			c, isCall := ast.Unparen(s.X).(*ast.CallExpr)
			if f.info.Types[s.X].Value == nil && !(isCall && f.info.Types[c.Fun].IsBuiltin()) {
				count = "max(0, " + count + ")"
			}
			walk(count, indexName(), nil)
		})
	case repString:
		x := f.fresh("text")
		f.line("scratch %s = %s;", x, f.expr(s.X))
		f.looped(l, func() {
			walk("length("+x+")", indexName(), func(i string) string { return "byte_at(" + x + ", " + i + ")" })
		})
	case repMap:
		m := t.Underlying().(*types.Map)
		x := f.fresh("table")
		f.line("scratch %s = %s;", x, f.expr(s.X))
		if key && f.g.rep(m.Key()) != repString && f.g.rep(m.Key()) != repInt && f.g.rep(m.Key()) != repNode {
			f.bad(s, "keys of a map by "+m.Key().String())
		}
		size := f.g.mapHelper("map_size", m)
		if deletes(s.Body) {
			f.line("amew %s = %s(%s);", x, f.g.mapHelper("map_list", m), x)
		}
		f.looped(l, func() {
			i := f.fresh("i")
			f.line("fur %s ~ %s(%s) {", i, size, x)
			f.depth++
			if key {
				bind(s.Key, fmt.Sprintf("%s's keys[%s]", x, i))
			}
			if value {
				bind(s.Value, fmt.Sprintf("%s's items[%s]", x, i))
			}
			f.block(s.Body.List)
			f.depth--
			f.line("}")
		})
	case repSlice:
		elem := f.g.elem(t)
		if list := f.listOf(s.X); list != "" {
			x := f.fresh("list")
			f.line("scratch %s = %s;", x, list)
			f.looped(l, func() {
				walk("list_count("+x+")", indexName(), func(i string) string { return "list_at(" + x + ", " + i + ")" })
			})
			return
		}
		x := f.fresh("items")
		size, from := f.g.sliceHelper("size", elem)+"("+x+")", ""
		if part, ok := ast.Unparen(s.X).(*ast.SliceExpr); ok && f.repOf(part.X) == repSlice && f.listOf(part.X) == "" {
			f.line("scratch %s = %s;", x, f.expr(part.X))
			if part.High != nil {
				size = f.expr(part.High)
			}
			if part.Low != nil {
				from = f.fresh("from")
				f.line("scratch %s = %s;", from, f.expr(part.Low))
				size += " - " + from
				from += " + "
			}
		} else {
			f.line("scratch %s = %s;", x, f.expr(s.X))
		}
		f.looped(l, func() {
			walk(size, indexName(), func(i string) string {
				c := x + "[" + from + i + "]"
				if f.g.rep(elem) == repValue && f.g.isMutated(elem) {
					if o := f.objOf(s.Value); o == nil || f.g.touched[o] {
						return f.g.copier(elem) + "(" + c + ")"
					}
				}
				return c
			})
		})
	default:
		f.bad(s, "range over "+t.String())
	}
}

// overTable goes over a table of symbols without a pawction for each round.
func (f *fe) overTable(s *ast.RangeStmt, l *loop, bind func(ast.Expr, string), key, value bool) bool {
	c, ok := ast.Unparen(s.X).(*ast.CallExpr)
	if !ok || len(c.Args) != 0 {
		return false
	}
	sel, ok := c.Fun.(*ast.SelectorExpr)
	if !ok || f.info.Selections[sel] == nil || !is(f.g.named(f.g.deref(f.typeOf(sel.X))), "ast", "SymbolMap") {
		return false
	}
	m := f.info.Uses[sel.Sel].(*types.Func)
	at := func(name string) string { return f.g.use(f.g.method(m, name), nil) }
	x, i := f.fresh("table"), f.fresh("i")
	f.line("scratch %s = %s;", x, f.expr(sel.X))
	f.looped(l, func() {
		f.line("fur %s ~ %s(%s) {", i, at("Len"), x)
		f.depth++
		k, v := at("KeyAt")+"("+x+", "+i+")", at("SymbolAt")+"("+x+", "+i+")"
		switch sel.Sel.Name {
		case "Values":
			k = v
		case "All", "Keys":
		default:
			f.bad(s, "range over a table by "+sel.Sel.Name)
		}
		if key {
			bind(s.Key, k)
		}
		if value {
			bind(s.Value, v)
		}
		f.block(s.Body.List)
		f.depth--
		f.line("}")
	})
	return true
}

func (f *fe) deferStmt(s *ast.DeferStmt) {
	if lit, ok := s.Call.Fun.(*ast.FuncLit); ok && len(s.Call.Args) == 0 {
		if f.isSimple {
			f.last = append(f.last, func() { f.block(lit.Body.List) })
			return
		}
		f.line("push(%s, %s);", f.defers, f.closure(lit))
		return
	}
	// What the call is given is worked out now.
	sig := f.typeOf(s.Call.Fun).Underlying().(*types.Signature)
	if sel, ok := s.Call.Fun.(*ast.SelectorExpr); ok {
		if m, ok := f.info.Uses[sel.Sel].(*types.Func); ok && m.Pkg() != nil && m.Pkg().Path() == "sync" {
			return
		}
	}
	var temps []string
	for _, a := range f.args(s.Call, sig) {
		t := f.fresh("given")
		f.line("scratch %s = %s;", t, a)
		temps = append(temps, t)
	}
	saved := s.Call.Args
	var c string
	if sel, ok := s.Call.Fun.(*ast.SelectorExpr); ok && f.info.Selections[sel] != nil && f.info.Selections[sel].Kind() == types.MethodVal {
		x := f.fresh("on")
		f.line("scratch %s = %s;", x, f.expr(sel.X))
		c = f.method(s.Call, x, f.typeOf(sel.X), f.info.Selections[sel], temps, f.typeArgs(sel.Sel))
	} else {
		c = wrap(f.expr(s.Call.Fun), 12) + "(" + strings.Join(temps, ", ") + ")"
	}
	s.Call.Args = saved
	if f.isSimple {
		f.last = append(f.last, func() { f.line("%s;", c) })
		return
	}
	f.line("push(%s, pawction() { %s; });", f.defers, c)
}

func (f *fe) switchStmt(s *ast.SwitchStmt, label string) {
	if s.Init != nil {
		f.stmt(s.Init, "")
	}
	l := &loop{stmt: s, label: label, isLoop: hasBreak(s, label)}
	write := func() {
		if l.isLoop {
			f.line("furrever {")
			f.depth++
		}
		f.cases(s)
		if l.isLoop {
			f.line("hiss;")
			f.depth--
			f.line("}")
		}
	}
	f.looped(l, write)
}

// hasBreak looks for a break that leaves a switch, and not something inside of it.
func hasBreak(s *ast.SwitchStmt, label string) bool {
	found := false
	var look func(n ast.Node, deep bool)
	look = func(n ast.Node, deep bool) {
		ast.Inspect(n, func(m ast.Node) bool {
			switch m := m.(type) {
			case *ast.FuncLit:
				return false
			case *ast.ForStmt, *ast.RangeStmt, *ast.SwitchStmt, *ast.TypeSwitchStmt, *ast.SelectStmt:
				if m != n && !deep {
					look(m, true)
					return false
				}
			case *ast.BranchStmt:
				if m.Tok == token.BREAK && (m.Label == nil && !deep || m.Label != nil && m.Label.Name == label) {
					found = true
				}
			}
			return true
		})
	}
	look(s.Body, false)
	return found
}

func (f *fe) cases(s *ast.SwitchStmt) {
	var clauses []*ast.CaseClause
	for _, c := range s.Body.List {
		clauses = append(clauses, c.(*ast.CaseClause))
	}
	body := func(i int) {
		for j := i; j < len(clauses); j++ {
			list := clauses[j].Body
			f.inner(list)
			if len(list) == 0 {
				return
			}
			if b, ok := list[len(list)-1].(*ast.BranchStmt); !ok || b.Tok != token.FALLTHROUGH {
				return
			}
			// The names in there are declared once more.
			f.forget(clauses[j+1])
		}
	}
	simple := s.Tag != nil
	for _, c := range clauses {
		for _, e := range c.List {
			v := f.info.Types[e].Value
			if v == nil || strings.Contains(f.expr(e), " ") || strings.HasPrefix(f.expr(e), "-") {
				simple = false
			}
		}
	}
	if simple {
		if len(clauses) == 0 {
			f.line("%s;", f.expr(s.Tag))
			return
		}
		f.line("sniff %s {", f.expr(s.Tag))
		f.depth++
		other := -1
		for i, c := range clauses {
			if c.List == nil {
				other = i
				continue
			}
			var labels []string
			for _, e := range c.List {
				labels = append(labels, f.expr(e))
			}
			f.line("%s {", strings.Join(labels, ", "))
			body(i)
			f.line("}")
		}
		if other >= 0 {
			f.line("meowtually {")
			body(other)
			f.line("}")
		}
		f.depth--
		f.line("}")
		return
	}
	tag := ""
	var tagType types.Type
	if s.Tag != nil {
		tag = f.fresh("tag")
		tagType = f.typeOf(s.Tag)
		f.line("scratch %s = %s;", tag, f.expr(s.Tag))
	}
	word := "purrhaps"
	other := -1
	deeper := 0
	for i, c := range clauses {
		if c.List == nil {
			other = i
			continue
		}
		// What comes before a condition can't be between two cases.
		outer := f.buf
		f.buf = &strings.Builder{}
		var tests []string
		for _, e := range c.List {
			if tag == "" && len(c.List) == 1 {
				tests = append(tests, f.expr(e))
			} else if tag == "" {
				tests = append(tests, wrap(f.expr(e), 2))
			} else if f.g.rep(tagType) == repAny {
				tests = append(tests, tag+" == "+wrap(f.expr(e), 4))
			} else {
				tests = append(tests, f.g.equalText(tagType, tag, f.exprTo(e, tagType)))
			}
		}
		before := f.buf.String()
		f.buf = outer
		if before != "" && word != "purrhaps" {
			f.line("} meowtually {")
			f.depth++
			deeper++
			word = "purrhaps"
		}
		f.buf.WriteString(before)
		f.line("%s %s {", word, strings.Join(tests, " || "))
		body(i)
		word = "} meowtually purrhaps"
	}
	if other >= 0 {
		if word == "purrhaps" && deeper == 0 {
			f.depth--
			body(other)
			f.depth++
			return
		}
		f.line("} meowtually {")
		body(other)
	}
	if word != "purrhaps" {
		f.line("}")
	}
	for ; deeper > 0; deeper-- {
		f.depth--
		f.line("}")
	}
}

// forget lets the variables of some code have other names when it's written another time.
func (f *fe) forget(n ast.Node) {
	ast.Inspect(n, func(m ast.Node) bool {
		if id, ok := m.(*ast.Ident); ok {
			if o := f.info.Defs[id]; o != nil {
				delete(f.names, o)
			}
		}
		return true
	})
}

// isTrace says whether something only happens for a trace of what the checker does.
func (f *fe) isTrace(s *ast.IfStmt) bool {
	b, ok := s.Cond.(*ast.BinaryExpr)
	if !ok || s.Else != nil || b.Op != token.NEQ || !f.isNil(b.Y) {
		return false
	}
	p, ok := f.typeOf(b.X).(*types.Pointer)
	if !ok {
		return false
	}
	n, ok := p.Elem().(*types.Named)
	return ok && n.Obj().Name() == "Tracer"
}

// place is what can be assigned to in the code that reads it.
func place(read string) string {
	if inner, ok := strings.CutPrefix(read, "sure("); ok {
		return strings.TrimSuffix(inner, ")")
	}
	return read
}
