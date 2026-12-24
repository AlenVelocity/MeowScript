package main

import (
	"go/ast"
	"go/token"
	"go/types"
	"strings"
)

func (f *fe) call(e *ast.CallExpr) string {
	tv := f.info.Types[e.Fun]
	if tv.IsType() {
		return f.convert(e)
	}
	if tv.IsBuiltin() {
		return f.builtin(e)
	}
	fun := ast.Unparen(e.Fun)
	sig := f.typeOf(e.Fun).Underlying().(*types.Signature)
	switch fn := fun.(type) {
	case *ast.SelectorExpr:
		if sel := f.info.Selections[fn]; sel != nil && sel.Kind() == types.MethodVal {
			recv := f.typeOf(fn.X)
			if f.g.rep(recv) == repNone || is(f.g.named(f.g.deref(recv)), "core", "Arena") {
				return f.arena(e, fn, recv)
			}
			return f.method(e, f.expr(fn.X), recv, sel, f.args(e, sig), f.typeArgs(fn.Sel))
		}
		if o, ok := f.info.Uses[fn.Sel].(*types.Func); ok {
			if o.FullName() == "unicode/utf8.DecodeRuneInString" {
				if s, ok := ast.Unparen(e.Args[0]).(*ast.SliceExpr); ok && s.High == nil && s.Low != nil {
					return "rune_at(" + f.expr(s.X) + ", " + f.expr(s.Low) + ")"
				}
			}
			name, args := f.function(e, fn), f.args(e, sig)
			if name == "itself" {
				return args[0] // one pawction for all kinds of values would make them all the same kind
			}
			return name + "(" + strings.Join(args, ", ") + ")"
		}
	case *ast.Ident:
		if _, ok := f.info.Uses[fn].(*types.Func); ok {
			return f.function(e, fn) + "(" + strings.Join(f.args(e, sig), ", ") + ")"
		}
	case *ast.IndexExpr, *ast.IndexListExpr:
		x := fun
		if i, ok := fun.(*ast.IndexExpr); ok {
			x = i.X
		} else {
			x = fun.(*ast.IndexListExpr).X
		}
		if s, ok := x.(*ast.SelectorExpr); ok && f.info.Selections[s] != nil && f.info.Selections[s].Kind() == types.MethodVal {
			return f.method(e, f.expr(s.X), f.typeOf(s.X), f.info.Selections[s], f.args(e, sig), f.typeArgs(s.Sel))
		}
		return f.expr(fun) + "(" + strings.Join(f.args(e, sig), ", ") + ")"
	}
	return wrap(f.expr(fun), 12) + "(" + strings.Join(f.args(e, sig), ", ") + ")"
}

func (f *fe) args(e *ast.CallExpr, sig *types.Signature) []string {
	var out []string
	n := sig.Params().Len()
	if len(e.Args) == 1 && n > 1 {
		if t, ok := f.info.TypeOf(e.Args[0]).(*types.Tuple); ok {
			both := f.fresh("both")
			f.line("scratch %s = %s;", both, f.expr(e.Args[0]))
			for i := range t.Len() {
				out = append(out, both+"'s r"+string(rune('0'+i)))
			}
			return out
		}
	}
	for i := range n {
		p := sig.Params().At(i).Type()
		if sig.Variadic() && i == n-1 && !e.Ellipsis.IsValid() {
			elem := f.g.elem(p)
			var rest []string
			for _, a := range e.Args[min(i, len(e.Args)):] {
				rest = append(rest, f.value(a, elem))
			}
			out = append(out, "["+strings.Join(rest, ", ")+"]")
			break
		}
		if i < len(e.Args) {
			out = append(out, f.exprTo(e.Args[i], p))
		}
	}
	return out
}

func (f *fe) arena(e *ast.CallExpr, fn *ast.SelectorExpr, recv types.Type) string {
	n := f.g.named(f.g.deref(recv))
	if is(n, "core", "Arena") {
		t := f.sub(n.TypeArgs().At(0))
		switch fn.Sel.Name {
		case "New":
			if f.g.rep(t) == repValue {
				return f.g.literal(t, nil)
			}
			if _, ok := t.Underlying().(*types.Array); ok {
				return f.g.zero(t)
			}
			return "{ v: " + f.g.zero(t) + " }"
		case "NewSlice":
			return f.g.filled(t) + "(" + f.expr(e.Args[0]) + ")"
		case "NewSlice1":
			return "[" + f.value(e.Args[0], t) + "]"
		case "Clone":
			return f.g.sliceHelper("clone", t) + "(" + f.expr(e.Args[0]) + ")"
		}
	}
	switch fn.Sel.Name {
	case "Lock", "Unlock", "RLock", "RUnlock":
		return "mew"
	}
	return f.bad(e, "call on "+recv.String())
}

// typeArgs are what a generic function is used with.
func (f *fe) typeArgs(id *ast.Ident) []types.Type {
	var args []types.Type
	if inst, ok := f.info.Instances[id]; ok {
		for i := range inst.TypeArgs.Len() {
			args = append(args, f.sub(inst.TypeArgs.At(i)))
		}
	}
	return args
}

func (f *fe) method(at ast.Expr, x string, recv types.Type, sel *types.Selection, args []string, own []types.Type) string {
	m := sel.Obj().(*types.Func)
	index := sel.Index()
	t := recv
	for i := range index[:len(index)-1] {
		if r := f.g.rep(t); r == repNode || r == repList {
			s := f.g.deref(t).Underlying().(*types.Struct)
			field := s.Field(index[i])
			t = field.Type()
			continue
		}
		x, t = f.path(x, t, index[i:i+1])
	}
	r := f.g.rep(t)
	name := m.Name()
	if r == repNode {
		if strings.HasPrefix(name, "As") && len(args) == 0 {
			if res := m.Type().(*types.Signature).Results(); res.Len() == 1 && f.g.rep(res.At(0).Type()) == repNode {
				return x
			}
		}
		if name == "PathKey" || name == "FileName" {
			return "file_of(" + x + ")'s " + map[string]string{"PathKey": "path", "FileName": "file_name"}[name]
		}
	}
	if m.Pkg() != nil && m.Pkg().Path() == "sync/atomic" {
		switch name {
		case "Load":
			return x
		case "Add":
			f.line("amew %s += %s;", x, args[0])
			return x
		}
		return f.bad(at, "atomic "+name)
	}
	all := append([]string{x}, args...)
	if types.IsInterface(t) {
		if owner := f.g.named(m.Type().(*types.Signature).Recv().Type()); owner != nil {
			if one := onlyOne[owner.Obj().Name()]; one != "" {
				for o := range f.g.fns {
					if r := o.Type().(*types.Signature).Recv(); r != nil && o.Name() == name && recvName(r.Type()) == one {
						return f.g.use(o, nil) + "(" + strings.Join(all, ", ") + ")"
					}
				}
			}
		}
		n := f.g.named(m.Type().(*types.Signature).Recv().Type())
		owner := "any"
		if n != nil {
			owner = snake(n.Obj().Name())
		}
		name := owner + "_" + snake(name)
		if !f.g.runtime[name] {
			return f.bad(at, "interface method "+name)
		}
		f.g.usedRuntime[name] = true
		return name + "(" + strings.Join(all, ", ") + ")"
	}
	var targs []types.Type
	if n := f.g.named(f.g.deref(t)); n != nil && n.TypeArgs() != nil {
		for i := range n.TypeArgs().Len() {
			targs = append(targs, f.sub(n.TypeArgs().At(i)))
		}
	}
	targs = append(targs, own...)
	return f.g.use(m.Origin(), targs) + "(" + strings.Join(all, ", ") + ")"
}

// What an interface always is.
var onlyOne = map[string]string{
	"Program": "Project", "Host": "Project", "ModuleSpecifierGenerationHost": "Project",
}

func (f *fe) convert(e *ast.CallExpr) string {
	to := f.typeOf(e)
	arg := e.Args[0]
	if f.isNil(arg) {
		return f.nilOf(to)
	}
	x := f.expr(arg)
	from := f.typeOf(arg)
	a, b := f.g.rep(from), f.g.rep(to)
	switch {
	case a == repInt && b == repString:
		return "from_rune(" + x + ")"
	case a == repString && b == repSlice:
		if f.g.key(f.g.elem(to)) == "int32" || f.g.key(f.g.elem(to)) == "rune" {
			return "runes_of(" + x + ")"
		}
		return "bytes_of(" + x + ")"
	case a == repSlice && b == repString:
		return "text_of_codes(" + x + ")"
	case a == repFloat && b == repInt:
		return "whole_part(" + x + ")"
	case a == repInt && b == repInt:
		// Go drops what doesn't fit.
		small, ok1 := to.Underlying().(*types.Basic)
		large, ok2 := from.Underlying().(*types.Basic)
		if ok1 && ok2 && small.Kind() != large.Kind() {
			switch small.Kind() {
			case types.Uint8:
				return wrap(x, 7) + " & 255"
			case types.Uint16, types.Int16, types.Int8:
				f.bad(e, "small conversion")
			case types.Uint32:
				if op, ok := ast.Unparen(arg).(*ast.BinaryExpr); ok && (op.Op == token.MUL || op.Op == token.SHL) {
					f.bad(e, "wrapping conversion")
				}
			}
		}
	}
	return x
}

func (f *fe) builtin(e *ast.CallExpr) string {
	var name string
	switch id := ast.Unparen(e.Fun).(type) {
	case *ast.Ident:
		name = id.Name
	case *ast.SelectorExpr:
		name = id.Sel.Name
	}
	switch name {
	case "len", "cap":
		if l := f.listOf(e.Args[0]); l != "" {
			return "list_count(" + l + ")"
		}
		t := f.typeOf(e.Args[0])
		x := f.expr(e.Args[0])
		switch f.g.rep(t) {
		case repString:
			return "length(" + x + ")"
		case repMap:
			return f.g.mapHelper("map_size", t.Underlying().(*types.Map)) + "(" + x + ")"
		}
		return f.g.sliceHelper("size", f.g.elem(t)) + "(" + x + ")"
	case "append":
		return f.appended(e, false)

	case "make":
		t := f.typeOf(e)
		switch u := t.Underlying().(type) {
		case *types.Map:
			return f.g.mapHelper("new_map", u) + "()"
		case *types.Slice:
			if v := f.info.Types[e.Args[1]].Value; v != nil && v.ExactString() == "0" {
				return "[]"
			}
			return f.g.filled(u.Elem()) + "(" + f.expr(e.Args[1]) + ")"
		}
	case "new":
		t := f.typeOf(e.Args[0])
		if r := f.g.rep(t); r == repValue || r == repSlice {
			return f.g.zero(t)
		}
		return "{ v: " + f.g.zero(t) + " }"
	case "min", "max":
		c := f.expr(e.Args[0])
		for _, a := range e.Args[1:] {
			c = name + "(" + c + ", " + f.expr(a) + ")"
		}
		return c
	case "panic":
		return "yowl"
	case "delete":
		m := f.typeOf(e.Args[0]).Underlying().(*types.Map)
		return f.g.mapHelper("map_delete", m) + "(" + f.expr(e.Args[0]) + ", " + f.g.mapKey(m.Key(), f.expr(e.Args[1])) + ")"
	case "clear":
		t := f.typeOf(e.Args[0])
		if m, ok := t.Underlying().(*types.Map); ok {
			return f.g.mapHelper("map_clear", m) + "(" + f.expr(e.Args[0]) + ")"
		}
		elem := f.g.elem(t)
		n := "zero_out__" + f.g.key(elem)
		if !f.g.helpers[n] {
			f.g.helper(n, "pawction "+n+"(s) {\n    purrhaps s == mew { tail mew; }\n    fur i ~ length(s) { amew s[i] = "+f.g.zero(elem)+"; }\n}\n")
		}
		return n + "(" + f.expr(e.Args[0]) + ")"
	case "copy":
		elem := f.g.elem(f.typeOf(e.Args[0]))
		n := "copy_into__" + f.g.key(elem)
		f.g.helper(n, "pawction "+n+"(to, from) {\n    purrhaps from == mew { tail 0; }\n    fur i ~ length(from) { amew to[i] = from[i]; }\n    length(from)\n}\n")
		return n + "(" + f.expr(e.Args[0]) + ", " + f.expr(e.Args[1]) + ")"
	}
	return f.bad(e, "builtin "+name)
}

// appended adds to a furrball. In Go, what else has the slice doesn't see that, so unless it's
// assigned to where it came from, a copy is what grows.
func (f *fe) appended(e *ast.CallExpr, inPlace bool) string {
	t := f.typeOf(e)
	elem := f.g.elem(t)
	x := f.exprTo(e.Args[0], t)
	if !inPlace && !f.isFresh(e.Args[0]) {
		x = f.g.sliceHelper("clone", elem) + "(" + x + ")"
	}
	if e.Ellipsis.IsValid() {
		if f.repOf(e.Args[1]) == repString {
			return f.bad(e, "append of a string")
		}
		if part, ok := ast.Unparen(e.Args[1]).(*ast.SliceExpr); ok && f.repOf(part.X) == repSlice && f.listOf(part.X) == "" && (inPlace || !f.isNil(e.Args[0])) {
			from, to := "0", "-1"
			if part.Low != nil {
				from = f.expr(part.Low)
			}
			if part.High != nil {
				to = f.expr(part.High)
			}
			return f.g.sliceHelper("extend_part", elem) + "(" + x + ", " + f.expr(part.X) + ", " + from + ", " + to + ")"
		}
		more := f.expr(e.Args[1])
		if !inPlace && len(e.Args) == 2 && f.isNil(e.Args[0]) {
			return f.g.sliceHelper("clone", elem) + "(" + more + ")"
		}
		return f.g.sliceHelper("extend", elem) + "(" + x + ", " + more + ")"
	}
	for _, a := range e.Args[1:] {
		x = f.g.sliceHelper("add", elem) + "(" + x + ", " + f.value(a, elem) + ")"
	}
	return x
}

// isFresh says whether nothing else can have the furrball that an expression gives.
func (f *fe) isFresh(e ast.Expr) bool {
	e = ast.Unparen(e)
	if f.isNil(e) {
		return true
	}
	switch e := e.(type) {
	case *ast.CompositeLit, *ast.SliceExpr:
		return true
	case *ast.CallExpr:
		if f.info.Types[e.Fun].IsType() {
			return f.isFresh(e.Args[0])
		}
		if f.info.Types[e.Fun].IsBuiltin() {
			return true
		}
		if s, ok := ast.Unparen(e.Fun).(*ast.SelectorExpr); ok {
			switch s.Sel.Name {
			case "Clone", "Collect", "Sorted", "Concat", "Filter", "Map", "Split", "NewSlice":
				return true
			}
		}
	}
	return false
}
