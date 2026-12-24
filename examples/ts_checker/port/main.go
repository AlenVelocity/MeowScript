// Reads the checker of TypeScript 7, which is written in Go, and writes it in MeowScript.
//
//	port TYPESCRIPT PATCHES RUNTIME KINDS OUT
package main

import (
	"fmt"
	"go/ast"
	"go/constant"
	"go/token"
	"go/types"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/tools/go/packages"
)

type fn struct {
	obj  *types.Func
	decl *ast.FuncDecl
	pkg  *packages.Package
}

type instance struct {
	fn    *fn
	targs []types.Type
	name  string
}

type gen struct {
	fset     *token.FileSet
	packages []*packages.Package // the ones that others need come first
	fns      map[*types.Func]*fn
	fnNames  map[*types.Func]string
	globals  map[string]bool // the names of pawctions
	runtime  map[string]bool
	ctxt     *types.Context

	usedRuntime map[string]bool
	nodeStructs map[string]bool
	nodeParts   map[string]bool
	structKinds map[string][]string
	childAt     map[string]map[string]int
	fieldOfKind map[string]map[string]int
	kinds       map[string]string

	// What has to be known before anything is written, so finding more means another round.
	keyed   map[string]bool
	mutated map[string]bool
	grows   map[types.Object]bool
	again   bool

	assigned map[types.Object]bool
	touched  map[types.Object]bool

	queue      []*instance
	seen       map[string]*instance
	helpers    map[string]bool
	helperText []string
	mapParts   map[string]string
	tables     map[string]bool
	tableText  []string
	constNames map[string]string
	constText  []string
	vars       map[*types.Var]string
	varNames   map[string]bool
	varOrder   []*types.Var
	problems   map[string][]string
	notes      map[string][]string
	why        map[string]string
	calls      map[[2]string]bool
	fileFields map[string]types.Type // what is asked of a source file
	current    string
}

func (g *gen) problem(what, where string) {
	where += " in " + g.current
	for _, w := range g.problems[what] {
		if w == where {
			return
		}
	}
	g.problems[what] = append(g.problems[what], where)
}

func (g *gen) reset() {
	g.again = false
	g.usedRuntime = map[string]bool{}
	g.queue, g.seen = nil, map[string]*instance{}
	g.helpers, g.helperText, g.mapParts = map[string]bool{}, nil, map[string]string{}
	g.tables, g.tableText = map[string]bool{}, nil
	g.constNames, g.constText = map[string]string{}, nil
	g.vars, g.varNames, g.varOrder = map[*types.Var]string{}, map[string]bool{}, nil
	g.problems, g.notes = map[string][]string{}, map[string][]string{}
	g.why, g.calls = map[string]string{}, map[[2]string]bool{}
	g.fileFields = map[string]types.Type{"file_name": types.Typ[types.String], "path": types.Typ[types.String]}
}

func sortedKeys[V any](m map[string]V) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func check(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func main() {
	if len(os.Args) != 6 {
		check(fmt.Errorf("port TYPESCRIPT PATCHES RUNTIME KINDS OUT"))
	}
	root, patches, runtime, kinds, out := os.Args[1], os.Args[2], os.Args[3], os.Args[4], os.Args[5]
	root, err := filepath.Abs(root)
	check(err)
	g := &gen{fns: map[*types.Func]*fn{}, fnNames: map[*types.Func]string{}, globals: map[string]bool{}, runtime: map[string]bool{},
		ctxt: types.NewContext(), nodeStructs: map[string]bool{}, nodeParts: map[string]bool{}, structKinds: map[string][]string{},
		childAt: map[string]map[string]int{}, fieldOfKind: map[string]map[string]int{}, kinds: map[string]string{},
		keyed: map[string]bool{}, mutated: map[string]bool{}, grows: map[types.Object]bool{}, assigned: map[types.Object]bool{}, touched: map[types.Object]bool{}}
	g.reset()
	g.load(root, patches)
	handwritten, err := os.ReadFile(runtime)
	check(err)
	for _, m := range regexp.MustCompile(`(?m)^pawction (\w+)\(`).FindAllStringSubmatch(string(handwritten), -1) {
		g.runtime[m[1]] = true
	}
	taken := regexp.MustCompile(`(?m)^scratch (\w+)`)
	var runtimeVars []string
	for _, m := range taken.FindAllStringSubmatch(string(handwritten), -1) {
		runtimeVars = append(runtimeVars, m[1])
	}
	kindText, err := os.ReadFile(kinds)
	check(err)
	for _, m := range regexp.MustCompile(`(?m)^scratch (\w+) = (\d+);`).FindAllStringSubmatch(string(kindText), -1) {
		g.kinds[m[1]] = m[2]
	}
	g.nameFunctions()
	g.findNodes()
	g.readNodeTables()
	if os.Getenv("CHILDREN") != "" {
		g.dumpChildren()
	}

	roots := g.roots(string(handwritten))
	var written map[string]string
	for round := 1; ; round++ {
		g.reset()
		for _, v := range runtimeVars {
			g.varNames[v] = true
		}
		written = map[string]string{}
		for _, r := range roots {
			g.current = "the runtime"
			g.use(r, nil)
		}
		g.constantsOf(string(handwritten))
		for i := 0; ; i++ {
			for len(g.queue) > 0 {
				next := g.queue[0]
				g.queue = g.queue[1:]
				written[next.name] = g.pawction(next)
			}
			if !g.initialise(written) {
				var parts []string
				for _, name := range sortedKeys(g.fileFields) {
					parts = append(parts, name+": "+g.zero(g.fileFields[name]))
				}
				written["new_source_file"] = "pawction new_source_file() {\n    { " + strings.Join(parts, ", ") + " }\n}\n"
				break
			}
		}
		fmt.Fprintf(os.Stderr, "round %d: %d pawctions\n", round, len(written))
		if !g.again {
			break
		}
	}
	g.report(written)
	var b strings.Builder
	b.WriteString("// Made by examples/ts_checker/port from the Go source of TypeScript 7.1.2. See NOTICE.md.\n\n")
	// Code at the top can only call what comes before it.
	imports := regexp.MustCompile(`(?m)^pawckage .*\n`)
	b.WriteString(strings.Join(imports.FindAllString(string(handwritten), -1), "") + "\n")
	for _, c := range g.constText {
		b.WriteString(c)
	}
	b.WriteString("\n")
	for _, h := range g.helperText {
		b.WriteString(h + "\n")
	}
	for _, name := range sortedKeys(written) {
		if !strings.HasPrefix(name, "=") {
			b.WriteString(written[name] + "\n")
		}
	}
	// All of the pawctions come first, so that the compiler can tell that nothing uses a name while it
	// still stands for what a file with the same name in it has.
	pawctions := regexp.MustCompile(`(?m)(^//.*\n)*^pawction (.*\}\n|(.*\n)+?\}\n)`)
	rest := imports.ReplaceAllString(string(handwritten), "")
	b.WriteString(strings.Join(pawctions.FindAllString(rest, -1), "\n") + "\n")
	rest = pawctions.ReplaceAllString(rest, "")
	// Then what takes no calls to make, for the same reason.
	isPlain := func(text string) bool {
		text = regexp.MustCompile(`"(\\.|[^"\\])*"`).ReplaceAllString(text, "")
		return !strings.Contains(text, "(") && strings.Count(text, "\n") == 1
	}
	single := regexp.MustCompile(`(?m)^scratch .*;\n`)
	b.WriteString(strings.Join(slices.DeleteFunc(single.FindAllString(rest, -1), func(s string) bool { return !isPlain(s) }), ""))
	rest = single.ReplaceAllStringFunc(rest, func(s string) string {
		if isPlain(s) {
			return ""
		}
		return s
	})
	for _, v := range g.varOrder {
		if text := written["="+g.vars[v]]; isPlain(text) {
			b.WriteString(text)
		}
	}
	b.WriteString(strings.TrimSpace(rest) + "\n\n")
	for _, t := range g.tableText {
		b.WriteString(t)
	}
	b.WriteString("\n")
	for _, v := range g.varOrder {
		if text := written["="+g.vars[v]]; !isPlain(text) {
			b.WriteString(text)
		}
	}
	check(os.WriteFile(out, []byte(b.String()), 0o644))
}

// roots are the pawctions that the runtime calls by a name that it doesn't have itself.
func (g *gen) roots(text string) []*types.Func {
	byName := map[string]*types.Func{}
	for f, n := range g.fnNames {
		byName[n] = f
	}
	var out []*types.Func
	seen := map[string]bool{}
	code := regexp.MustCompile(`(?m)//.*$|"(\\.|[^"\\])*"`).ReplaceAllString(text, "")
	for _, m := range regexp.MustCompile(`(\w+)\(`).FindAllStringSubmatch(code, -1) {
		if f := byName[m[1]]; f != nil && !g.runtime[m[1]] && !seen[m[1]] && !taken[m[1]] {
			seen[m[1]] = true
			out = append(out, f)
		}
	}
	return out
}

// constantsOf writes the constants of TypeScript that the runtime uses.
func (g *gen) constantsOf(text string) {
	for _, m := range regexp.MustCompile(`\b[A-Z][a-z]\w+\b`).FindAllString(text, -1) {
		if g.kinds[m] != "" || g.varNames[m] {
			continue
		}
		for _, p := range g.packages {
			if c, ok := p.Types.Scope().Lookup(m).(*types.Const); ok {
				g.constName(c)
			}
		}
	}
}

func (g *gen) load(root, patches string) {
	overlay := patch(root, patches)
	cfg := &packages.Config{Mode: packages.NeedName | packages.NeedFiles | packages.NeedSyntax | packages.NeedTypes | packages.NeedTypesInfo |
		packages.NeedImports | packages.NeedDeps, Dir: root, Overlay: overlay}
	loaded, err := packages.Load(cfg, "./internal/checker", "./internal/binder", "./internal/shim")
	check(err)
	broken := 0
	packages.Visit(loaded, nil, func(p *packages.Package) {
		g.fset = p.Fset
		if !strings.Contains(p.PkgPath, "TypeScript/") {
			return
		}
		for _, e := range p.Errors {
			// Nothing uses some imports any more after the patches.
			if !strings.Contains(e.Msg, "imported and not used") && !strings.Contains(e.Msg, "imported as") {
				fmt.Fprintln(os.Stderr, e)
				broken++
			}
		}
		g.packages = append(g.packages, p)
		for _, f := range p.Syntax {
			for _, d := range f.Decls {
				if d, ok := d.(*ast.FuncDecl); ok && d.Body != nil {
					if o, ok := p.TypesInfo.Defs[d.Name].(*types.Func); ok {
						g.fns[o] = &fn{o, d, p}
					}
				}
			}
		}
	})
	if broken > 0 {
		os.Exit(1)
	}
}

// findNodes collects the structs that nodes are made of.
func (g *gen) findNodes() {
	for _, p := range g.packages {
		if p.Name != "ast" {
			continue
		}
		scope := p.Types.Scope()
		isNode := map[string]bool{"Node": true}
		for changed := true; changed; {
			changed = false
			for _, name := range scope.Names() {
				s, ok := scope.Lookup(name).Type().Underlying().(*types.Struct)
				if !ok || isNode[name] {
					continue
				}
				for i := range s.NumFields() {
					f := s.Field(i)
					if n := g.named(f.Type()); f.Embedded() && n != nil && isNode[n.Obj().Name()] {
						isNode[name], changed = true, true
					}
				}
			}
		}
		for name := range isNode {
			var walk func(s *types.Struct)
			walk = func(s *types.Struct) {
				for i := range s.NumFields() {
					f := s.Field(i)
					n := g.named(f.Type())
					if inner, ok := f.Type().Underlying().(*types.Struct); ok && f.Embedded() && n.Obj().Pkg().Name() == "ast" {
						g.nodeParts[n.Obj().Name()] = true
						walk(inner)
					}
				}
			}
			g.nodeParts[name] = true
			walk(scope.Lookup(name).Type().Underlying().(*types.Struct))
		}
	}
}

func (g *gen) method(o *types.Func, name string) *types.Func {
	recv := o.Type().(*types.Signature).Recv().Type()
	m, _, _ := types.LookupFieldOrMethod(recv, true, o.Pkg(), name)
	f, ok := m.(*types.Func)
	if !ok {
		panic("no method " + name + " of " + recv.String())
	}
	return f
}

// use gives the name of a pawction, and sees to it that it gets written.
func (g *gen) use(o *types.Func, targs []types.Type) string {
	o = o.Origin()
	d := g.fns[o]
	if d == nil {
		return g.library(o, targs)
	}
	if o.Pkg().Name() == "shim" {
		if n := standsFor["shim_"+g.fnNames[o]]; n != "" {
			return n
		}
	}
	name := g.fnNames[o]
	g.calls[[2]string{g.current, name}] = true
	for _, t := range targs {
		name += "__" + g.key(t)
	}
	if g.runtime[name] {
		g.usedRuntime[name] = true
		return name
	}
	if g.runtime[g.fnNames[o]] {
		g.usedRuntime[g.fnNames[o]] = true
		return g.fnNames[o]
	}
	if g.seen[name] == nil {
		i := &instance{d, targs, name}
		g.seen[name] = i
		g.why[name] = g.current
		g.queue = append(g.queue, i)
	}
	return name
}

// library finds what stands in for something of Go's own library.
func (g *gen) library(o *types.Func, targs []types.Type) string {
	name := o.Pkg().Name() + "_" + snake(o.Name())
	if n := standsFor[name]; n != "" {
		return n
	}
	if r := o.Type().(*types.Signature).Recv(); r != nil {
		name = snake(recvName(r.Type())) + "_" + snake(o.Name())
	} else {
		for f, n := range g.fnNames {
			if n == name && f.Pkg().Name() == "shim" {
				if f.Type().(*types.Signature).TypeParams() == nil {
					targs = nil
				}
				return g.use(f, targs)
			}
		}
	}
	if g.runtime[name] {
		g.usedRuntime[name] = true
		return name
	}
	g.problem("library "+name, o.FullName())
	return "not_ported"
}

// What MeowScript has too.
var standsFor = map[string]string{
	"strings_has_prefix": "starts_with", "strings_has_suffix": "ends_with", "strings_contains": "includes",
	"strings_index": "index_of", "strings_to_upper": "upper", "strings_to_lower": "lower", "strings_repeat": "repeat",
	"strings_join": "join_all", "strings_replace_all": "replace", "strconv_itoa": "in_whiskers",
	"math_floor": "floor", "math_ceil": "ceil", "math_trunc": "trunc", "math_abs": "abs", "math_min": "min", "math_log2": "log2",
	"shim_same": "is_same", "shim_file_number": "file_number", "shim_strings_index": "index_of", "shim_strings_to_lower": "lower",
	"slices_clip": "itself", "slices_grow": "itself", "strings_clone": "itself",
}

func (g *gen) kindName(k string) string {
	if _, ok := g.kinds[k]; !ok {
		g.problem("kind", k)
	}
	return k
}

func (g *gen) constName(c *types.Const) string {
	value := number(c.Val(), g.rep(c.Type()) == repFloat)
	if c.Pkg() != nil && c.Pkg().Name() == "math" && (c.Name() == "MaxInt" || c.Name() == "MinInt") {
		// As large as anything counts here.
		value = map[string]string{"MaxInt": "2147483647", "MinInt": "-2147483647"}[c.Name()]
	} else if c.Pkg() == nil || c.Parent() != c.Pkg().Scope() {
		return value
	} else if i, exact := constant.Int64Val(constant.ToInt(c.Val())); exact && (i > 1<<53 || i < -(1<<53)) {
		g.problem("big constant", c.Name())
	}
	name := c.Name()
	if n := g.named(c.Type()); is(n, "ast", "Kind") {
		name = strings.TrimPrefix(name, "Kind")
		if v, ok := g.kinds[name]; ok {
			if v != value {
				g.problem("kind", name+" isn't "+v)
			}
			return name
		}
		name = "Kind" + name
	}
	if name == strings.ToLower(name) {
		name = c.Pkg().Name() + "_" + name
	}
	if v, ok := g.constNames[name]; ok && v != value || g.kinds[name] != "" || g.varNames[name] {
		name = c.Pkg().Name() + "_" + name
	}
	if _, ok := g.constNames[name]; !ok {
		g.constNames[name] = value
		g.constText = append(g.constText, "scratch "+name+" = "+value+";\n")
	}
	return name
}

func (g *gen) global(v *types.Var) string {
	if n, ok := g.vars[v]; ok {
		return n
	}
	name := snake(v.Name())
	if v.Pkg().Name() == "diagnostics" {
		name = v.Name()
	}
	if g.varNames[name] || g.globals[name] || g.runtime[name] || taken[name] || g.constNames[name] != "" || g.kinds[name] != "" {
		name = v.Pkg().Name() + "_" + name
	}
	g.varNames[name] = true
	g.vars[v] = name
	return name
}

// initialise writes what the global variables start with, in the order that Go gives them.
func (g *gen) initialise(written map[string]string) bool {
	more := false
	g.varOrder = nil
	for _, p := range g.packages {
		has := map[*types.Var]bool{}
		for _, init := range p.TypesInfo.InitOrder {
			for _, v := range init.Lhs {
				has[v] = true
				name, used := g.vars[v]
				if !used {
					continue
				}
				g.varOrder = append(g.varOrder, v)
				if written["="+name] != "" {
					continue
				}
				more = true
				g.current = name
				f := g.writer(p, nil)
				if len(init.Lhs) > 1 {
					f.bad(init.Rhs, "several variables at once")
				}
				g.scan(f, init.Rhs)
				value := f.value(init.Rhs, v.Type())
				written["="+name] = f.buf.String() + "scratch " + name + " = " + value + ";\n"
			}
		}
		for _, name := range p.Types.Scope().Names() {
			v, ok := p.Types.Scope().Lookup(name).(*types.Var)
			if !ok || has[v] || g.vars[v] == "" {
				continue
			}
			g.varOrder = append(g.varOrder, v)
			if written["="+g.vars[v]] == "" {
				more = true
				g.current = g.vars[v]
				written["="+g.vars[v]] = "scratch " + g.vars[v] + " = " + g.zero(v.Type()) + ";\n"
			}
		}
	}
	return more
}

func (g *gen) writer(p *packages.Package, subst map[*types.TypeParam]types.Type) *fe {
	return &fe{g: g, info: p.TypesInfo, pkg: p.Name, subst: subst, names: map[types.Object]string{}, used: map[string]bool{},
		boxed: map[types.Object]bool{}, buf: &strings.Builder{}, where: g.current}
}

func (g *gen) pawction(i *instance) (text string) {
	g.current = i.name
	defer func() {
		if r := recover(); r != nil {
			if os.Getenv("LOUD") != "" {
				panic(r)
			}
			g.problem("broke", fmt.Sprint(r))
			text = "pawction " + i.name + "() { not_ported(\"" + i.name + "\"); }\n"
		}
	}()
	sig := i.fn.obj.Type().(*types.Signature)
	subst := map[*types.TypeParam]types.Type{}
	params := sig.TypeParams()
	if r := sig.RecvTypeParams(); r != nil {
		params = r
	}
	if params != nil {
		if params.Len() != len(i.targs) {
			panic("type arguments are missing")
		}
		for j := range params.Len() {
			subst[params.At(j)] = i.targs[j]
		}
	}
	f := g.writer(i.fn.pkg, subst)
	f.sig = f.sub(sig).(*types.Signature)
	f.ours = strings.Contains(g.fset.Position(i.fn.decl.Pos()).Filename, "/port_")
	g.scan(f, i.fn.decl.Body)
	f.depth = 1
	var names []string
	if i.fn.decl.Recv != nil {
		names = f.params(i.fn.decl.Recv)
	}
	names = append(names, f.params(i.fn.decl.Type.Params)...)
	f.body(i.fn.decl.Type, i.fn.decl.Body)
	pos := g.fset.Position(i.fn.decl.Pos())
	file := pos.Filename[strings.LastIndex(pos.Filename, "internal/")+9:]
	return fmt.Sprintf("// %s:%d\npawction %s(%s)%s {\n%s}\n", file, pos.Line, i.name, strings.Join(names, ", "), f.gives(i.fn.decl.Type), f.buf.String())
}

// scan finds what happens to the variables and structs of some code.
func (g *gen) scan(f *fe, body ast.Node) {
	mark := func(t types.Type) {
		t = g.deref(t)
		if _, ok := t.Underlying().(*types.Struct); !ok {
			return
		}
		if k := g.key(t); !g.mutated[k] {
			g.mutated[k] = true
			g.again = true
		}
	}
	touch := func(e ast.Expr) {
		for {
			switch x := ast.Unparen(e).(type) {
			case *ast.SelectorExpr:
				e = x.X
				continue
			case *ast.IndexExpr:
				e = x.X
				continue
			case *ast.Ident:
				if o := f.info.Uses[x]; o != nil {
					g.touched[o] = true
				}
			}
			return
		}
	}
	write := func(e ast.Expr) {
		switch x := ast.Unparen(e).(type) {
		case *ast.Ident:
			if o := f.info.Uses[x]; o != nil {
				g.assigned[o] = true
			}
		case *ast.SelectorExpr:
			touch(x.X)
			sel := f.info.Selections[x]
			if sel == nil {
				return
			}
			t := f.typeOf(x.X)
			mark(t)
			index := sel.Index()
			for _, i := range index[:len(index)-1] {
				s, ok := g.deref(t).Underlying().(*types.Struct)
				if !ok {
					break
				}
				t = s.Field(i).Type()
				mark(t)
			}
		case *ast.StarExpr:
			mark(f.typeOf(x))
		}
	}
	ast.Inspect(body, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.UnaryExpr:
			if n.Op == token.AND {
				x := ast.Unparen(n.X)
				if _, ok := x.(*ast.CompositeLit); !ok {
					touch(x)
				}
				if id, ok := x.(*ast.Ident); ok && g.rep(f.typeOf(n)) == repBox {
					if v, ok := f.info.Uses[id].(*types.Var); ok && v.Parent() != v.Pkg().Scope() {
						f.boxed[v] = true
					}
				}
			}
		case *ast.IncDecStmt:
			write(n.X)
		case *ast.RangeStmt:
			if n.Tok == token.ASSIGN {
				write(n.Key)
				if n.Value != nil {
					write(n.Value)
				}
			}
		case *ast.CallExpr:
			if s, ok := ast.Unparen(n.Fun).(*ast.SelectorExpr); ok {
				if sel := f.info.Selections[s]; sel != nil && sel.Kind() == types.MethodVal {
					if r := sel.Obj().Type().(*types.Signature).Recv(); r != nil {
						if _, ok := r.Type().(*types.Pointer); ok {
							touch(s.X)
						}
					}
				}
			}
		case *ast.AssignStmt:
			for i, l := range n.Lhs {
				write(l)
				id, ok := ast.Unparen(l).(*ast.Ident)
				if !ok || len(n.Rhs) != len(n.Lhs) {
					continue
				}
				o := f.info.Uses[id]
				inPlace := false
				switch r := ast.Unparen(n.Rhs[i]).(type) {
				case *ast.CallExpr:
					if fun, ok := ast.Unparen(r.Fun).(*ast.Ident); ok && fun.Name == "append" && f.info.Types[r.Fun].IsBuiltin() {
						inPlace = same(f, l, r.Args[0])
					}
				case *ast.SliceExpr:
					inPlace = r.Low == nil && r.High != nil && same(f, l, r.X)
				}
				if inPlace && o != nil && !g.grows[o] {
					g.grows[o] = true
					g.again = true
				}
			}
		}
		return true
	})
}

func (g *gen) report(written map[string]string) {
	var list []string
	total := 0
	for what, where := range g.problems {
		list = append(list, what)
		total += len(where)
	}
	sort.Slice(list, func(i, j int) bool {
		if a, b := len(g.problems[list[i]]), len(g.problems[list[j]]); a != b {
			return a > b
		}
		return list[i] < list[j]
	})
	limit := 4
	if n, err := strconv.Atoi(os.Getenv("SHOW")); err == nil {
		limit = n
	}
	fmt.Fprintf(os.Stderr, "%d problems of %d sorts\n", total, len(list))
	for _, what := range list {
		where := g.problems[what]
		fmt.Printf("%5d %s  %s\n", len(where), what, strings.Join(where[:min(limit, len(where))], "; "))
	}
	for _, what := range sortedKeys(g.notes) {
		fmt.Printf("note: %s in %s\n", what, strings.Join(g.notes[what], ", "))
	}
	if path := os.Getenv("WHY"); path != "" {
		var b strings.Builder
		for _, name := range sortedKeys(g.why) {
			fmt.Fprintf(&b, "%s <- %s %d\n", name, g.why[name], strings.Count(written[name], "\n"))
		}
		check(os.WriteFile(path, []byte(b.String()), 0o644))
	}
	if path := os.Getenv("CALLS"); path != "" {
		files := map[string]string{}
		for f, n := range g.fnNames {
			if d := g.fns[f]; d != nil {
				p := g.fset.Position(d.decl.Pos()).Filename
				files[n] = p[strings.LastIndex(p, "internal/")+9:]
			}
		}
		var lines []string
		for c := range g.calls {
			lines = append(lines, fmt.Sprintf("%s %s %s %s\n", files[c[0]], c[0], files[c[1]], c[1]))
		}
		sort.Strings(lines)
		check(os.WriteFile(path, []byte(strings.Join(lines, "")), 0o644))
	}
}
