package main

import (
	"fmt"
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"strconv"
	"strings"
)

// How tightly an operator holds on to its sides in MeowScript. 12 is a name or a call.
var binding = map[token.Token]int{
	token.LOR: 1, token.LAND: 2, token.EQL: 3, token.NEQ: 3, token.LSS: 4, token.GTR: 4, token.LEQ: 4, token.GEQ: 4,
	token.OR: 5, token.XOR: 6, token.AND: 7, token.SHL: 8, token.SHR: 8, token.ADD: 9, token.SUB: 9, token.MUL: 10,
	token.QUO: 10, token.REM: 10,
}

// wrap puts an expression in parentheses if something in it holds less tightly than `least`.
func wrap(c string, least int) string {
	if tightness(c) >= least {
		return c
	}
	return "(" + c + ")"
}

// tightness finds the loosest operator that isn't inside of brackets.
func tightness(c string) int {
	depth, most := 0, 12
	low := func(n int) {
		if depth == 0 && n < most {
			most = n
		}
	}
	for i := 0; i < len(c); i++ {
		switch c[i] {
		case '"':
			for i++; i < len(c) && c[i] != '"'; i++ {
				if c[i] == '\\' {
					i++
				}
			}
		case '(', '[', '{':
			depth++
		case ')', ']', '}':
			depth--
		case ' ':
			rest := c[i:]
			for _, op := range []struct {
				text string
				at   int
			}{{" || ", 1}, {" && ", 2}, {" == ", 3}, {" != ", 3}, {" < ", 4}, {" > ", 4}, {" <= ", 4}, {" >= ", 4}, {" ~ ", 4},
				{" | ", 5}, {" ^ ", 6}, {" & ", 7}, {" << ", 8}, {" >> ", 8}, {" + ", 9}, {" - ", 9}, {" * ", 10}, {" / ", 10}, {" % ", 10}} {
				if strings.HasPrefix(rest, op.text) {
					low(op.at)
				}
			}
		case '-', '!':
			if i == 0 {
				low(11)
			}
		}
	}
	if strings.HasPrefix(c, "purrhaps ") || strings.HasPrefix(c, "pawction(") || strings.HasPrefix(c, "sniff ") {
		return 0
	}
	return most
}

type loop struct {
	stmt    ast.Stmt // what a branch names
	label   string
	isLoop  bool   // a loop in MeowScript too, so that hiss leaves it
	isRange bool   // continue in Go is continue here
	post    func() // what has to happen before the next round
	exits   []exit
	given   bool   // what it does each round is a pawction that something else calls
	out     string // where its pawction puts what the one around it is to give back
}

// fe writes one pawction.
type fe struct {
	g       *gen
	info    *types.Info
	pkg     string
	subst   map[*types.TypeParam]types.Type
	names   map[types.Object]string
	used    map[string]bool
	boxed   map[types.Object]bool
	ours    bool // it's not TypeScript's
	buf     *strings.Builder
	depth   int
	loops   []*loop
	results []*types.Var // the ones with names
	sig     *types.Signature
	defers  string
	// What's deferred and written at each return, for pawctions where that's enough.
	last     []func()
	isSimple bool
	where    string
}

func (f *fe) typeOf(e ast.Expr) types.Type { return f.g.subst(f.info.TypeOf(e), f.subst) }
func (f *fe) sub(t types.Type) types.Type  { return f.g.subst(t, f.subst) }
func (f *fe) repOf(e ast.Expr) rep         { return f.g.rep(f.typeOf(e)) }

func (f *fe) line(format string, args ...any) {
	text := format
	if len(args) > 0 {
		text = fmt.Sprintf(format, args...)
	}
	f.buf.WriteString(strings.Repeat("    ", f.depth))
	f.buf.WriteString(text)
	f.buf.WriteByte('\n')
}

func (f *fe) bad(n ast.Node, what string) string {
	pos := f.g.fset.Position(n.Pos())
	file := pos.Filename[strings.LastIndex(pos.Filename, "internal/")+9:]
	f.g.problem(what, fmt.Sprintf("%s:%d", file, pos.Line))
	return "not_ported(" + quote(what) + ")"
}

func (f *fe) fresh(base string) string {
	name := snake(base)
	if name == "_" || name == "" {
		name = "unused"
	}
	isTaken := func() bool { return taken[name] || f.g.globals[name] || f.g.runtime[name] }
	if isTaken() {
		name += "1"
	}
	for i := 2; f.used[name] || isTaken(); i++ {
		name = strings.TrimRight(name, "0123456789") + strconv.Itoa(i)
	}
	f.used[name] = true
	return name
}

func (f *fe) name(o types.Object) string {
	if n, ok := f.names[o]; ok {
		return n
	}
	n := f.fresh(o.Name())
	f.names[o] = n
	return n
}

// ---- Expressions ----------------------------------------------------------------------------

func (f *fe) constant(e ast.Expr, v constant.Value) string {
	t := f.typeOf(e)
	switch v.Kind() {
	case constant.String:
		return quote(constant.StringVal(v))
	case constant.Bool:
		if constant.BoolVal(v) {
			return "purrfect"
		}
		return "clawful"
	}
	// A name says more than a number.
	switch x := ast.Unparen(e).(type) {
	case *ast.BasicLit:
		if strings.EqualFold(x.Value, `'\xfe'`) {
			return "64976" // what quote writes for it
		}
	case *ast.Ident:
		if c, ok := f.info.Uses[x].(*types.Const); ok {
			return f.g.constName(c)
		}
	case *ast.SelectorExpr:
		if c, ok := f.info.Uses[x.Sel].(*types.Const); ok {
			return f.g.constName(c)
		}
	case *ast.BinaryExpr:
		if x.Op == token.OR && f.g.rep(t) == repInt {
			return f.expr(x.X) + " | " + f.expr(x.Y)
		}
	}
	return number(v, f.g.rep(t) == repFloat)
}

func number(v constant.Value, float bool) string {
	if i := constant.ToInt(v); i.Kind() == constant.Int {
		return i.ExactString()
	}
	x, _ := constant.Float64Val(v)
	return strconv.FormatFloat(x, 'g', -1, 64)
}

func (f *fe) isNil(e ast.Expr) bool {
	tv := f.info.Types[ast.Unparen(e)]
	return tv.IsNil()
}

func (f *fe) nilOf(t types.Type) string {
	switch f.g.rep(t) {
	case repNode, repList:
		return "0"
	}
	return "mew"
}

func (f *fe) expr(e ast.Expr) string {
	tv := f.info.Types[e]
	if tv.Value != nil {
		return f.constant(e, tv.Value)
	}
	if tv.IsNil() {
		return f.nilOf(f.typeOf(e))
	}
	switch e := e.(type) {
	case *ast.ParenExpr:
		return f.expr(e.X)
	case *ast.Ident:
		return f.ident(e)
	case *ast.SelectorExpr:
		return f.selector(e)
	case *ast.CallExpr:
		return f.call(e)
	case *ast.BinaryExpr:
		return f.binary(e)
	case *ast.UnaryExpr:
		return f.unary(e)
	case *ast.StarExpr:
		x := f.expr(e.X)
		if f.repOf(e.X) == repBox {
			return wrap(x, 12) + "'s v"
		}
		return x
	case *ast.IndexExpr:
		return f.index(e)
	case *ast.IndexListExpr:
		return f.function(e, e.X)
	case *ast.SliceExpr:
		return f.slice(e)
	case *ast.CompositeLit:
		return f.composite(e)
	case *ast.FuncLit:
		return f.closure(e)
	case *ast.TypeAssertExpr:
		return f.g.fromAny(f.expr(e.X), f.typeOf(e))
	}
	return f.bad(e, fmt.Sprintf("expression %T", e))
}

func (f *fe) ident(e *ast.Ident) string {
	switch o := f.info.Uses[e].(type) {
	case *types.Var:
		if o.Parent() == o.Pkg().Scope() {
			return f.g.global(o)
		}
		if f.boxed[o] {
			return f.name(o) + "'s v"
		}
		return f.name(o)
	case *types.Func:
		return f.function(e, e)
	case nil:
		if o := f.info.Defs[e]; o != nil {
			return f.name(o)
		}
	}
	return f.bad(e, "name "+e.Name)
}

// function gives the name of a pawction that is used as a value or called.
func (f *fe) function(at ast.Expr, name ast.Expr) string {
	var id *ast.Ident
	switch n := ast.Unparen(name).(type) {
	case *ast.Ident:
		id = n
	case *ast.SelectorExpr:
		id = n.Sel
	}
	o, ok := f.info.Uses[id].(*types.Func)
	if !ok {
		return f.bad(at, "function "+id.Name)
	}
	var args []types.Type
	if inst, ok := f.info.Instances[id]; ok {
		for i := range inst.TypeArgs.Len() {
			args = append(args, f.sub(inst.TypeArgs.At(i)))
		}
	}
	return f.g.use(o, args)
}

// path follows a selection to the object that holds the last field, past what is embedded.
func (f *fe) path(x string, t types.Type, index []int) (string, types.Type) {
	for _, i := range index {
		s := f.g.deref(t).Underlying().(*types.Struct)
		field := s.Field(i)
		if field.Embedded() {
			if _, ok := field.Type().Underlying().(*types.Struct); ok && f.g.rep(f.sub(field.Type())) != repInt {
				t = field.Type()
				continue
			}
		}
		x = wrap(x, 12) + "'s " + snake(field.Name())
		t = field.Type()
	}
	return x, t
}

func (f *fe) selector(e *ast.SelectorExpr) string {
	sel, ok := f.info.Selections[e]
	if !ok {
		// Something of another package.
		switch o := f.info.Uses[e.Sel].(type) {
		case *types.Var:
			return f.g.global(o)
		case *types.Func:
			return f.function(e, e)
		}
		return f.bad(e, "selector")
	}
	recv := f.typeOf(e.X)
	switch sel.Kind() {
	case types.FieldVal:
		field := sel.Obj().(*types.Var)
		if f.g.rep(f.sub(field.Type())) == repNone {
			return "mew"
		}
		index := sel.Index()
		// Where the path gets to a node, the rest is in the tree.
		x, t := f.expr(e.X), recv
		for i := range index {
			if r := f.g.rep(t); r == repNode || r == repList {
				return f.nodeField(e, x, t, field)
			}
			x, t = f.path(x, t, index[i:i+1])
			if s, ok := f.g.deref(t).Underlying().(*types.Struct); ok && i+1 < len(index) {
				_ = s
			}
		}
		if r := f.g.rep(f.sub(field.Type())); (r == repNode || r == repInt || r == repList) && isTypeData(f.g.deref(recv)) {
			return "sure(" + x + ")"
		}
		return x
	case types.MethodVal:
		// The method of a value, to be called later.
		m := sel.Obj().(*types.Func)
		sig := f.sub(m.Type()).(*types.Signature)
		var params []string
		for i := range sig.Params().Len() {
			params = append(params, f.fresh("arg"+strconv.Itoa(i)))
		}
		x := f.expr(e.X)
		if _, ok := ast.Unparen(e.X).(*ast.Ident); !ok {
			on := f.fresh("on")
			f.line("scratch %s = %s;", on, x)
			x = on
		}
		return "pawction(" + strings.Join(params, ", ") + ") { " + f.method(e, x, recv, sel, params, f.typeArgs(e.Sel)) + " }"
	}
	// The method of a type, which gets the value first.
	sig := f.typeOf(e).(*types.Signature)
	var params []string
	for i := range sig.Params().Len() {
		params = append(params, f.fresh("arg"+strconv.Itoa(i)))
	}
	return "pawction(" + strings.Join(params, ", ") + ") { " + f.method(e, params[0], recv, sel, params[1:], f.typeArgs(e.Sel)) + " }"
}

// nodeField reads something of a node or a list.
func (f *fe) nodeField(e ast.Expr, x string, t types.Type, field *types.Var) string {
	name := field.Name()
	if f.g.rep(t) == repList {
		switch name {
		case "Nodes":
			return "list_nodes(" + x + ")"
		case "Loc":
			return "list_range(" + x + ")"
		case "ModifierFlags":
			return "list_modifier_flags(" + x + ")"
		}
		return f.bad(e, "list field "+name)
	}
	owner := recvName(f.g.deref(t))
	if field.Embedded() && f.g.rep(field.Type()) == repNode {
		return x
	}
	if owner == "SyntheticExpression" && name == "Type" {
		return "synthetic_type(" + x + ")"
	}
	switch name {
	case "FullSignature":
		return "0"
	case "JSDocPropertyTags":
		return "mew"
	case "text":
		if owner != "SourceFile" {
			return "text_of(" + x + ")"
		}
	case "ReturnFlowNode":
		return "node_return_flow_node(" + x + ")"
	case "Kind":
		return "kind(" + x + ")"
	case "Flags":
		return "node_flags(" + x + ")"
	case "Parent":
		return "parent(" + x + ")"
	case "Loc":
		return "node_range(" + x + ")"
	case "id":
		return x
	case "Symbol", "LocalSymbol", "Locals", "NextContainer", "FlowNode", "EndFlowNode", "FallthroughFlowNode":
		return "node_" + snake(name) + "(" + x + ")"
	case "facts":
		return "node_facts(" + x + ")"
	case "Text":
		if owner != "SourceFile" {
			return "text_of(" + x + ")"
		}
	case "RawText", "TokenFlags", "TemplateFlags", "ContainsOnlyTriviaWhiteSpaces":
		return snake(name) + "_of(" + x + ")"
	}
	if owner == "SourceFile" && name != "Statements" && name != "EndOfFileToken" {
		f.g.fileFields[snake(name)] = f.sub(field.Type())
		return "file_of(" + x + ")'s " + snake(name)
	}
	if at, ok := f.g.childAt[owner][name]; ok {
		return f.g.childRead(f.g.rep(f.sub(field.Type())), x, strconv.Itoa(at))
	}
	if f.g.childAt[owner] != nil {
		f.g.notes["never there"] = append(f.g.notes["never there"], owner+"."+name+" in "+f.g.current)
		return f.g.zero(f.sub(field.Type()))
	}
	kinds := f.g.fieldOfKind[name]
	if kinds == nil {
		return f.bad(e, "node field "+owner+"."+name)
	}
	table := f.g.placeTable(name)
	switch f.g.rep(f.sub(field.Type())) {
	case repList:
		return "child_list_by(" + x + ", " + table + ")"
	case repNode:
		return "child_by(" + x + ", " + table + ")"
	case repBool:
		return "extra_by(" + x + ", " + table + ") != 0"
	}
	return "extra_by(" + x + ", " + table + ")"
}

func (g *gen) childRead(r rep, x, at string) string {
	switch r {
	case repList:
		return "child_list(" + x + ", " + at + ")"
	case repNode:
		return "child(" + x + ", " + at + ")"
	case repBool:
		return "extra(" + x + ", " + at + ") != 0"
	}
	return "extra(" + x + ", " + at + ")"
}

// placeTable is where each kind of node has a child that several kinds have.
func (g *gen) placeTable(field string) string {
	name := strings.ToUpper(snake(field)) + "_AT"
	if !g.tables[name] {
		g.tables[name] = true
		var b strings.Builder
		fmt.Fprintf(&b, "scratch %s = place_table([", name)
		for i, k := range sortedKeys(g.fieldOfKind[field]) {
			if i > 0 {
				b.WriteString(", ")
			}
			fmt.Fprintf(&b, "%s, %d", g.kindName(k), g.fieldOfKind[field][k])
		}
		b.WriteString("]);\n")
		g.tableText = append(g.tableText, b.String())
	}
	return name
}

func (f *fe) unary(e *ast.UnaryExpr) string {
	switch e.Op {
	case token.NOT:
		x := f.expr(e.X)
		return "!" + wrap(x, 11)
	case token.SUB:
		x := f.expr(e.X)
		return "-" + wrap(x, 11)
	case token.ADD:
		return f.expr(e.X)
	case token.XOR:
		if b, ok := f.typeOf(e).Underlying().(*types.Basic); ok && b.Info()&types.IsUnsigned != 0 {
			return "4294967295 ^ " + wrap(f.expr(e.X), 7)
		}
		return "-1 - " + wrap(f.expr(e.X), 10)
	case token.AND:
		x := ast.Unparen(e.X)
		if c, ok := x.(*ast.CompositeLit); ok {
			v := f.composite(c)
			if f.repOf(e) == repBox {
				return "{ v: " + v + " }"
			}
			return v
		}
		if f.repOf(e) == repBox {
			if id, ok := x.(*ast.Ident); ok {
				if o := f.info.Uses[id]; f.boxed[o] {
					return f.name(o)
				}
			}
			return f.bad(e, "address of "+f.typeOf(x).String())
		}
		return f.expr(x)
	}
	return f.bad(e, "operator "+e.Op.String())
}

func (f *fe) binary(e *ast.BinaryExpr) string {
	switch e.Op {
	case token.EQL, token.NEQ:
		return f.equal(e.X, e.Y, e.Op == token.NEQ)
	case token.AND_NOT:
		a, b := f.expr(e.X), f.expr(e.Y)
		return wrap(a, 9) + " - (" + wrap(a, 7) + " & " + wrap(b, 8) + ")"
	case token.AND:
		if u, ok := ast.Unparen(e.Y).(*ast.UnaryExpr); ok && u.Op == token.XOR && f.info.Types[u].Value == nil {
			a, b := f.expr(e.X), f.expr(u.X)
			return wrap(a, 9) + " - (" + wrap(a, 7) + " & " + wrap(b, 8) + ")"
		}
	case token.QUO:
		if f.repOf(e) == repInt {
			return "trunc(" + wrap(f.expr(e.X), 10) + " / " + wrap(f.expr(e.Y), 11) + ")"
		}
		return "divide(" + f.expr(e.X) + ", " + f.expr(e.Y) + ")"
	case token.REM:
		if f.repOf(e) == repFloat {
			return f.bad(e, "float %")
		}
	}
	if b, ok := f.typeOf(e).Underlying().(*types.Basic); ok && b.Info()&types.IsUnsigned != 0 && (e.Op == token.MUL || e.Op == token.SHL && f.info.Types[e.X].Value == nil || e.Op == token.SUB) {
		f.g.notes["unsigned "+e.Op.String()] = append(f.g.notes["unsigned "+e.Op.String()], f.g.current)
	}
	at := binding[e.Op]
	return wrap(f.expr(e.X), at) + " " + e.Op.String() + " " + wrap(f.expr(e.Y), at+1)
}

func (f *fe) equal(x, y ast.Expr, not bool) string {
	op := " == "
	if not {
		op = " != "
	}
	if f.isNil(x) {
		x, y = y, x
	}
	if f.isNil(y) {
		return wrap(f.expr(x), 4) + op + f.nilOf(f.typeOf(x))
	}
	tx, ty := f.typeOf(x), f.typeOf(y)
	a, b := f.expr(x), f.expr(y)
	rx, ry := f.g.rep(tx), f.g.rep(ty)
	if rx == repAny || ry == repAny {
		c := wrap(a, 4) + " == " + wrap(b, 4)
		if not {
			return "!" + wrap(c, 11)
		}
		return c
	}
	c := f.g.equalText(tx, a, b)
	if strings.Contains(c, " == ") && tightness(c) == 3 {
		return wrap(a, 4) + op + wrap(b, 4)
	}
	if not {
		return "!" + wrap(c, 11)
	}
	return c
}

func (f *fe) index(e *ast.IndexExpr) string {
	if tv := f.info.Types[e.X]; !tv.IsValue() || func() bool { _, ok := tv.Type.(*types.Signature); return ok }() {
		return f.function(e, e.X)
	}
	t := f.typeOf(e.X)
	switch f.g.rep(t) {
	case repString:
		return "byte_at(" + f.expr(e.X) + ", " + f.expr(e.Index) + ")"
	case repMap:
		m := t.Underlying().(*types.Map)
		return f.g.mapHelper("map_get", m) + "(" + f.expr(e.X) + ", " + f.g.mapKey(m.Key(), f.expr(e.Index)) + ")"
	}
	if l := f.listOf(e.X); l != "" {
		return "list_at(" + l + ", " + f.expr(e.Index) + ")"
	}
	return wrap(f.expr(e.X), 12) + "[" + f.expr(e.Index) + "]"
}

// listOf gives the list whose nodes something is, so that they needn't be copied out of the tree.
func (f *fe) listOf(e ast.Expr) string {
	e = ast.Unparen(e)
	if s, ok := e.(*ast.SelectorExpr); ok && s.Sel.Name == "Nodes" {
		if sel := f.info.Selections[s]; sel != nil && f.repOf(s.X) == repList {
			return f.expr(s.X)
		}
	}
	if c, ok := e.(*ast.CallExpr); ok && len(c.Args) == 0 {
		if s, ok := c.Fun.(*ast.SelectorExpr); ok && f.info.Selections[s] != nil && f.repOf(s.X) == repNode {
			if list, ok := listMethods[s.Sel.Name]; ok {
				o := f.info.Uses[s.Sel].(*types.Func)
				if r := recvName(o.Type().(*types.Signature).Recv().Type()); r == "Node" {
					return f.g.use(f.g.method(o, list), nil) + "(" + f.expr(s.X) + ")"
				}
			}
		}
	}
	return ""
}

// What gives the nodes of a list, and what gives the list.
var listMethods = map[string]string{
	"Parameters": "ParameterList", "Arguments": "ArgumentList", "TypeArguments": "TypeArgumentList",
	"TypeParameters": "TypeParameterList", "Members": "MemberList", "Statements": "StatementList",
	"ModifierNodes": "Modifiers", "Properties": "PropertyList", "Elements": "ElementList",
}

func (f *fe) slice(e *ast.SliceExpr) string {
	t := f.typeOf(e.X)
	low, high := "0", "-1"
	if e.Low != nil {
		low = f.expr(e.Low)
	}
	if e.High != nil {
		high = f.expr(e.High)
	}
	x := f.expr(e.X)
	if f.g.rep(t) == repString {
		if e.High == nil {
			return "text_from(" + x + ", " + low + ")"
		}
		return "slice(" + x + ", " + low + ", " + high + ")"
	}
	if e.High != nil && f.info.Types[e.High].Value != nil && high == "0" {
		// What's added next takes the places of what was in there, for everyone who has the slice.
		return f.g.sliceHelper("shrink", f.g.elem(t)) + "(" + x + ", 0)"
	}
	return f.g.sliceHelper("cut", f.g.elem(t)) + "(" + x + ", " + low + ", " + high + ")"
}

func (g *gen) elem(t types.Type) types.Type {
	switch u := t.Underlying().(type) {
	case *types.Slice:
		return u.Elem()
	case *types.Array:
		return u.Elem()
	case *types.Pointer:
		return g.elem(u.Elem())
	case *types.Basic:
		return types.Typ[types.Byte]
	}
	panic("no items: " + t.String())
}

func (f *fe) composite(e *ast.CompositeLit) string {
	t := f.typeOf(e)
	if p, ok := t.Underlying().(*types.Pointer); ok {
		t = p.Elem()
	}
	switch u := t.Underlying().(type) {
	case *types.Struct:
		if n := f.g.named(t); is(n, "core", "TextRange") {
			return "0"
		}
		if is(f.g.named(t), "checker", "CacheHashKey") {
			return "0"
		}
		if f.g.isNodeStruct(t) {
			return f.bad(e, "node literal")
		}
		if u.NumFields() == 0 {
			return "purrfect"
		}
		given := map[string]string{}
		for i, el := range e.Elts {
			var fv *types.Var
			value := el
			if kv, ok := el.(*ast.KeyValueExpr); ok {
				fv = f.info.Uses[kv.Key.(*ast.Ident)].(*types.Var)
				value = kv.Value
			} else {
				fv = u.Field(i)
			}
			if f.g.rep(f.sub(fv.Type())) == repNone {
				continue
			}
			if fv.Embedded() {
				if _, ok := f.sub(fv.Type()).Underlying().(*types.Struct); ok && f.g.rep(f.sub(fv.Type())) == repValue {
					inner, ok := ast.Unparen(value).(*ast.CompositeLit)
					if !ok {
						f.bad(value, "embedded value")
						continue
					}
					for _, el := range inner.Elts {
						kv := el.(*ast.KeyValueExpr)
						iv := f.info.Uses[kv.Key.(*ast.Ident)].(*types.Var)
						given[snake(iv.Name())] = f.value(kv.Value, f.sub(iv.Type()))
					}
					continue
				}
			}
			given[snake(fv.Name())] = f.value(value, f.sub(fv.Type()))
		}
		return f.g.literal(t, given)
	case *types.Slice, *types.Array:
		elem := f.g.elem(t)
		var parts []string
		at := int64(0)
		for _, el := range e.Elts {
			if kv, ok := el.(*ast.KeyValueExpr); ok {
				at, _ = constant.Int64Val(constant.ToInt(f.info.Types[kv.Key].Value))
				el = kv.Value
			}
			for int64(len(parts)) <= at {
				parts = append(parts, f.g.zero(elem))
			}
			parts[at] = f.value(el, elem)
			at++
		}
		if a, ok := u.(*types.Array); ok {
			for int64(len(parts)) < a.Len() {
				parts = append(parts, f.g.zero(elem))
			}
		}
		return "[" + strings.Join(parts, ", ") + "]"
	case *types.Map:
		c := f.g.mapHelper("new_map", u) + "()"
		if len(e.Elts) == 0 {
			return c
		}
		var b strings.Builder
		b.WriteString("[")
		for i, el := range e.Elts {
			kv := el.(*ast.KeyValueExpr)
			if i > 0 {
				b.WriteString(", ")
			}
			fmt.Fprintf(&b, "{ key: %s, item: %s }", f.g.mapKey(u.Key(), f.value(kv.Key, u.Key())), f.value(kv.Value, u.Elem()))
		}
		b.WriteString("]")
		name := "map_of__" + f.g.key(u)
		if !f.g.helpers[name] {
			f.g.helper(name, "")
			f.g.helperText = append(f.g.helperText, fmt.Sprintf("pawction %s(entries) {\n    scratch m = %s;\n    fur i ~ length(entries) { %s(m, entries[i]'s key, entries[i]'s item); }\n    m\n}\n",
				name, c, f.g.mapHelper("map_set", u)))
		}
		return name + "(" + b.String() + ")"
	}
	return f.bad(e, "literal of "+t.String())
}

// value is an expression that gets stored somewhere, so a struct that lives elsewhere is copied.
func (f *fe) value(e ast.Expr, to types.Type) string {
	c := f.exprTo(e, to)
	t := f.typeOf(e)
	if f.g.rep(t) == repValue && f.g.isMutated(t) && isPlace(e) {
		return f.g.copier(t) + "(" + c + ")"
	}
	return c
}

// exprTo is for where nil needs to know what it's nil of.
func (f *fe) exprTo(e ast.Expr, to types.Type) string {
	if f.isNil(e) {
		return f.nilOf(to)
	}
	if types.IsInterface(to) && isBig(f.typeOf(e)) {
		return "big_as_text(" + f.expr(e) + ")"
	}
	if c, ok := ast.Unparen(e).(*ast.CompositeLit); ok && c.Type == nil {
		return f.composite(c)
	}
	return f.expr(e)
}

func isPlace(e ast.Expr) bool {
	switch ast.Unparen(e).(type) {
	case *ast.Ident, *ast.SelectorExpr, *ast.IndexExpr, *ast.StarExpr:
		return true
	}
	return false
}

func (f *fe) closure(e *ast.FuncLit) string {
	sig := f.sub(f.info.TypeOf(e)).(*types.Signature)
	inner := &fe{g: f.g, info: f.info, pkg: f.pkg, subst: f.subst, names: f.names, used: f.used, boxed: f.boxed, ours: f.ours,
		buf: &strings.Builder{}, depth: f.depth + 1, sig: sig, where: f.where}
	params := inner.params(e.Type.Params)
	inner.body(e.Type, e.Body)
	return "pawction(" + strings.Join(params, ", ") + ")" + f.gives(e.Type) + " {\n" + inner.buf.String() + strings.Repeat("    ", f.depth) + "}"
}

// gives is the type that a pawction is said to give, for plain values.
func (f *fe) gives(t *ast.FuncType) string {
	if t.Results == nil || len(t.Results.List) != 1 || len(t.Results.List[0].Names) > 1 {
		return ""
	}
	return f.plainType(f.typeOf(t.Results.List[0].Type))
}

// plainType is what MeowScript calls the type of a plain value. Knowing it from the start keeps
// numbers whole, and one kind of value from spreading to where another is.
func (f *fe) plainType(t types.Type) string {
	g := f.g
	switch g.rep(t) {
	case repString:
		return ": whiskers"
	case repBool:
		return ": boolean"
	case repFloat:
		return ": number"
	case repNode, repList:
		return ": whole"
	case repInt:
		// What is written for this port has the numbers of nodes in an int now and then.
		if b, ok := t.Underlying().(*types.Basic); ok && !f.ours {
			switch b.Kind() {
			case types.Int, types.Int32, types.Int16, types.Int8, types.Uint8, types.Uint16:
				return ": whole32"
			}
		}
		return ": whole"
	}
	return ""
}

func (f *fe) params(list *ast.FieldList) []string {
	var out []string
	for _, p := range list.List {
		if len(p.Names) == 0 {
			out = append(out, f.fresh("unused"))
		}
		for _, n := range p.Names {
			if n.Name == "_" {
				out = append(out, f.fresh("unused"))
				continue
			}
			o := f.info.Defs[n]
			name := f.name(o)
			if f.boxed[o] {
				name = f.fresh(n.Name)
				f.line("scratch %s = { v: %s };", f.name(o), name)
			}
			out = append(out, name+f.plainType(f.sub(o.Type())))
		}
	}
	return out
}

// A big integer that can be anything is text with a mark in front, because an object that sits where
// other kinds of values do would keep the compiler from knowing what any object is.
func isBig(t types.Type) bool {
	n, ok := t.(*types.Named)
	return ok && n.Obj().Name() == "PseudoBigInt"
}

// isTypeData tells what only some kinds of types have. A number in there needs a look at whether
// it's there, and is a plain number from then on.
func isTypeData(t types.Type) bool {
	s, ok := t.Underlying().(*types.Struct)
	if !ok {
		return false
	}
	for i := range s.NumFields() {
		field := s.Field(i)
		if field.Name() == "TypeBase" || field.Embedded() && isTypeData(field.Type()) {
			return true
		}
	}
	return false
}
