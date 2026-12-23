package main

import (
	"fmt"
	"go/ast"
	"go/types"
	"sort"
	"strings"
)

// How a Go type is kept in MeowScript.
type rep int

const (
	repInt   rep = iota // whole numbers, and what is packed into one
	repFloat            // a number with a fraction
	repBool
	repString
	repNode  // a place in the trees: *ast.Node and every struct that is one
	repList  // a place in the trees where a list starts
	repPtr   // an object, by its address
	repValue // an object that is copied when it's assigned
	repSlice
	repMap
	repFunc
	repBox // a pointer to something that isn't an object: { v }
	repAny
	repNone // locks and arenas
)

func (g *gen) named(t types.Type) *types.Named {
	n, _ := types.Unalias(t).(*types.Named)
	return n
}

func (g *gen) deref(t types.Type) types.Type {
	if p, ok := types.Unalias(t).(*types.Pointer); ok {
		return p.Elem()
	}
	if p, ok := t.Underlying().(*types.Pointer); ok {
		return p.Elem()
	}
	return t
}

func is(n *types.Named, pkg, name string) bool {
	return n != nil && n.Obj().Pkg() != nil && n.Obj().Pkg().Name() == pkg && n.Obj().Name() == name
}

// isNodeStruct says whether a struct is one of the kinds of nodes, or a part of some.
func (g *gen) isNodeStruct(t types.Type) bool {
	n := g.named(t)
	if n == nil || n.Obj().Pkg() == nil || n.Obj().Pkg().Name() != "ast" {
		return false
	}
	name := n.Obj().Name()
	if is, ok := g.nodeStructs[name]; ok {
		return is
	}
	s, ok := n.Underlying().(*types.Struct)
	if !ok {
		return false
	}
	result := name == "Node" || name == "MutableNode" || name == "NodeBase" || g.nodeParts[name]
	for i := 0; i < s.NumFields() && !result; i++ {
		f := s.Field(i)
		if f.Embedded() && f.Name() != "NodeList" {
			result = g.isNodeStruct(f.Type())
		}
	}
	if name == "FlowSwitchClauseData" || name == "FlowReduceLabelData" {
		result = false
	}
	g.nodeStructs[name] = result
	return result
}

func (g *gen) rep(t types.Type) rep {
	t = types.Unalias(t)
	if n := g.named(t); n != nil {
		switch {
		case is(n, "core", "TextRange"), is(n, "checker", "CacheHashKey"):
			return repInt
		case is(n, "core", "Arena"), is(n, "sync", "Mutex"), is(n, "sync", "RWMutex"), is(n, "sync", "Pool"),
			is(n, "core", "noCopy"), is(n, "sync", "Once"), is(n, "collections", "noCopy"), is(n, "ast", "SymbolExtraArena"):
			return repNone
		case is(n, "atomic", "Uint64"), is(n, "atomic", "Uint32"):
			return repInt
		case is(n, "atomic", "Bool"):
			return repBool
		case is(n, "ast", "HasFileName"), is(n, "ast", "SourceFileLike"):
			return repNode
		}
	}
	switch u := t.Underlying().(type) {
	case *types.Basic:
		switch {
		case u.Info()&types.IsString != 0:
			return repString
		case u.Info()&types.IsBoolean != 0:
			return repBool
		case u.Info()&types.IsFloat != 0:
			return repFloat
		case u.Kind() == types.UntypedNil:
			return repPtr
		}
		return repInt
	case *types.Pointer:
		e := u.Elem()
		if n := g.named(e); is(n, "ast", "NodeList") || is(n, "ast", "ModifierList") {
			return repList
		}
		if g.isNodeStruct(e) {
			return repNode
		}
		if r := g.rep(e); r == repNone {
			return repNone
		}
		if _, ok := e.Underlying().(*types.Struct); ok {
			return repPtr
		}
		if _, ok := e.Underlying().(*types.Array); ok {
			return repSlice
		}
		return repBox
	case *types.Struct:
		if g.isNodeStruct(t) {
			return repNode
		}
		if u.NumFields() == 0 {
			return repBool // only whether it's there matters
		}
		return repValue
	case *types.Slice, *types.Array:
		return repSlice
	case *types.Map:
		return repMap
	case *types.Signature:
		return repFunc
	case *types.Interface:
		if u.NumMethods() > 0 {
			return repPtr
		}
		return repAny
	case *types.TypeParam:
		panic("a type parameter is left: " + t.String())
	}
	panic(fmt.Sprintf("no representation for %s (%T)", t, t.Underlying()))
}

type field struct {
	name string
	typ  types.Type
	v    *types.Var
}

// fields gives the keys of the object that a struct becomes. What is embedded has its keys in it.
func (g *gen) fields(t types.Type) []field {
	if is(g.named(t), "strings", "Builder") {
		return []field{{"buf", types.Typ[types.String], types.NewVar(0, nil, "buf", types.Typ[types.String])}}
	}
	s := t.Underlying().(*types.Struct)
	var out []field
	seen := map[string]bool{}
	var walk func(s *types.Struct)
	walk = func(s *types.Struct) {
		for i := range s.NumFields() {
			f := s.Field(i)
			if f.Name() == "_" || g.rep(f.Type()) == repNone {
				continue
			}
			if f.Embedded() {
				if inner, ok := f.Type().Underlying().(*types.Struct); ok && g.rep(f.Type()) == repValue {
					walk(inner)
					continue
				}
			}
			name := snake(f.Name())
			if seen[name] {
				g.problem("twice", fmt.Sprintf("the key %s of %s", name, t))
			}
			seen[name] = true
			out = append(out, field{name, f.Type(), f})
		}
	}
	walk(s)
	if g.keyed[g.key(t)] {
		out = append(out, field{"uid", types.Typ[types.Int], nil})
	}
	return out
}

// key names a type, for the pawctions that are made for it.
func (g *gen) key(t types.Type) string {
	t = types.Unalias(t)
	switch u := t.(type) {
	case *types.Named:
		n := snake(u.Obj().Name())
		if args := u.TypeArgs(); args != nil {
			for i := range args.Len() {
				n += "_" + g.key(args.At(i))
			}
		}
		return n
	case *types.Pointer:
		if r := g.rep(t); r == repPtr || r == repNode || r == repList {
			return g.key(u.Elem())
		}
		return "p_" + g.key(u.Elem())
	case *types.Slice:
		return "s_" + g.key(u.Elem())
	case *types.Array:
		return "s_" + g.key(u.Elem())
	case *types.Map:
		return "m_" + g.key(u.Key()) + "_" + g.key(u.Elem())
	case *types.Basic:
		return strings.ReplaceAll(u.Name(), " ", "_")
	case *types.Interface:
		return "any"
	case *types.Signature:
		n := "f"
		for i := range u.Params().Len() {
			n += "_" + g.key(u.Params().At(i).Type())
		}
		return n
	case *types.Struct:
		n := "struct"
		for i := range u.NumFields() {
			n += "_" + snake(u.Field(i).Name())
		}
		return n
	}
	return fmt.Sprintf("%T", t)
}

func (g *gen) zero(t types.Type) string {
	switch g.rep(t) {
	case repInt, repFloat, repNode, repList:
		return "0"
	case repBool:
		return "clawful"
	case repString:
		return `""`
	case repValue:
		return g.literal(t, nil)
	case repSlice:
		if a, ok := t.Underlying().(*types.Array); ok {
			return fmt.Sprintf("%s(%d)", g.filled(a.Elem()), a.Len())
		}
	}
	return "mew"
}

// literal makes the object for a struct, with zeros for what isn't given.
func (g *gen) literal(t types.Type, given map[string]string) string {
	var parts []string
	for _, f := range g.fields(t) {
		v, ok := given[f.name]
		switch {
		case ok:
		case f.v == nil:
			v = "next_uid()"
		default:
			v = g.zero(f.typ)
		}
		if v == f.name {
			parts = append(parts, v)
		} else {
			parts = append(parts, f.name+": "+v)
		}
	}
	if len(parts) == 0 {
		return "{ nothing: 0 }"
	}
	return "{ " + strings.Join(parts, ", ") + " }"
}

func (g *gen) subst(t types.Type, m map[*types.TypeParam]types.Type) types.Type {
	if len(m) == 0 || t == nil {
		return t
	}
	var do func(types.Type) types.Type
	do = func(t types.Type) types.Type {
		switch u := t.(type) {
		case *types.TypeParam:
			if r, ok := m[u]; ok {
				return r
			}
			return u
		case *types.Alias:
			return do(types.Unalias(u))
		case *types.Pointer:
			return types.NewPointer(do(u.Elem()))
		case *types.Slice:
			return types.NewSlice(do(u.Elem()))
		case *types.Array:
			return types.NewArray(do(u.Elem()), u.Len())
		case *types.Map:
			return types.NewMap(do(u.Key()), do(u.Elem()))
		case *types.Signature:
			tuple := func(t *types.Tuple) *types.Tuple {
				var vs []*types.Var
				for i := range t.Len() {
					v := t.At(i)
					vs = append(vs, types.NewVar(v.Pos(), v.Pkg(), v.Name(), do(v.Type())))
				}
				return types.NewTuple(vs...)
			}
			return types.NewSignatureType(nil, nil, nil, tuple(u.Params()), tuple(u.Results()), u.Variadic())
		case *types.Named:
			args := u.TypeArgs()
			if args == nil {
				return u
			}
			var list []types.Type
			for i := range args.Len() {
				list = append(list, do(args.At(i)))
			}
			r, err := types.Instantiate(g.ctxt, u.Origin(), list, false)
			if err != nil {
				panic(err)
			}
			return r
		case *types.Struct:
			var fs []*types.Var
			for i := range u.NumFields() {
				f := u.Field(i)
				fs = append(fs, types.NewField(f.Pos(), f.Pkg(), f.Name(), do(f.Type()), f.Embedded()))
			}
			return types.NewStruct(fs, nil)
		}
		return t
	}
	return do(t)
}

// ---- What is made for a type ----------------------------------------------------------------

func (g *gen) helper(name, body string) string {
	if !g.helpers[name] && !g.runtime[name] {
		g.helpers[name] = true
		g.helperText = append(g.helperText, body)
	}
	return name
}

func (g *gen) sliceHelper(op string, elem types.Type) string {
	k := g.key(elem)
	name := op + "__" + k
	body := map[string]string{
		"size":        "pawction NAME(s) {\n    purrhaps s == mew { 0 } meowtually { length(s) }\n}\n",
		"add":         "pawction NAME(s, x) {\n    purrhaps s == mew { tail [x]; }\n    push(s, x);\n    s\n}\n",
		"clone":       "pawction NAME(s) {\n    purrhaps s == mew { tail mew; }\n    slice(s, 0)\n}\n",
		"extend":      "pawction NAME(s, more) {\n    purrhaps more == mew { tail s; }\n    scratch to = purrhaps s == mew { [] } meowtually { s };\n    fur i ~ length(more) { push(to, more[i]); }\n    to\n}\n",
		"extend_part": "pawction NAME(s, more, from, to) {\n    purrhaps more == mew { tail s; }\n    scratch given = purrhaps s == mew { [] } meowtually { s };\n    scratch count = (purrhaps to < 0 { length(more) } meowtually { to }) - from;\n    fur i ~ count { push(given, more[from + i]); }\n    given\n}\n",
		"cut":         "pawction NAME(s, from, to) {\n    purrhaps s == mew { tail mew; }\n    slice(s, from, purrhaps to < 0 { length(s) } meowtually { to })\n}\n",
		"shrink":      "pawction NAME(s, to) {\n    purrhaps s == mew { tail mew; }\n    furrever length(s) > to { pounce(s); }\n    s\n}\n",
	}[op]
	if g.rep(elem) == repValue && g.isMutated(elem) {
		switch op {
		case "clone":
			body = "pawction NAME(s) {\n    purrhaps s == mew { tail mew; }\n    scratch to = [];\n    fur i ~ length(s) { push(to, COPY(s[i])); }\n    to\n}\n"
		case "extend_part":
			body = strings.ReplaceAll(body, "push(given, more[from + i])", "push(given, COPY(more[from + i]))")
		case "extend":
			body = strings.ReplaceAll(body, "push(to, more[i])", "push(to, COPY(more[i]))")
		}
		body = strings.ReplaceAll(body, "COPY", g.copier(elem))
	}
	return g.helper(name, strings.ReplaceAll(body, "NAME", name))
}

func (g *gen) filled(elem types.Type) string {
	name := "filled__" + g.key(elem)
	if !g.helpers[name] {
		g.helper(name, "")
		g.helperText = append(g.helperText, fmt.Sprintf("pawction %s(count) {\n    scratch s = [];\n    fur i ~ count { push(s, %s); }\n    s\n}\n", name, g.zero(elem)))
	}
	return name
}

// isMutated says whether anything writes to structs of a type, or to one inside of them. If nothing
// does, one object can be shared by all that have a copy in Go.
func (g *gen) isMutated(t types.Type) bool {
	if g.mutated[g.key(t)] {
		return true
	}
	for _, f := range g.fields(t) {
		if g.rep(f.typ) == repValue && g.isMutated(f.typ) {
			return true
		}
	}
	return false
}

func (g *gen) copier(t types.Type) string {
	name := "copy__" + g.key(t)
	if !g.helpers[name] {
		g.helper(name, "")
		given := map[string]string{}
		for _, f := range g.fields(t) {
			v := "x's " + f.name
			if g.rep(f.typ) == repValue && g.isMutated(f.typ) {
				v = g.copier(f.typ) + "(" + v + ")"
			}
			given[f.name] = v
		}
		g.helperText = append(g.helperText, fmt.Sprintf("pawction %s(x) {\n    %s\n}\n", name, g.literal(t, given)))
	}
	return name
}

func (g *gen) assigner(t types.Type) string {
	name := "assign__" + g.key(t)
	if !g.helpers[name] {
		g.helper(name, "")
		var b strings.Builder
		fmt.Fprintf(&b, "pawction %s(to, from) {\n", name)
		for _, f := range g.fields(t) {
			if f.v == nil {
				continue
			}
			v := "from's " + f.name
			if g.rep(f.typ) == repValue && g.isMutated(f.typ) {
				v = g.copier(f.typ) + "(" + v + ")"
			}
			fmt.Fprintf(&b, "    amew to's %s = %s;\n", f.name, v)
		}
		b.WriteString("}\n")
		g.helperText = append(g.helperText, b.String())
	}
	return name
}

func (g *gen) equalText(t types.Type, a, b string) string {
	switch g.rep(t) {
	case repPtr, repSlice, repMap, repFunc, repBox, repAny:
		return "is_same(" + a + ", " + b + ")"
	case repValue:
		return g.equaler(t) + "(" + a + ", " + b + ")"
	}
	return wrap(a, 5) + " == " + wrap(b, 6)
}

func (g *gen) equaler(t types.Type) string {
	name := "equal__" + g.key(t)
	if !g.helpers[name] {
		g.helper(name, "")
		var parts []string
		for _, f := range g.fields(t) {
			parts = append(parts, g.equalText(f.typ, "a's "+f.name, "b's "+f.name))
		}
		g.helperText = append(g.helperText, fmt.Sprintf("pawction %s(a, b) {\n    %s\n}\n", name, strings.Join(parts, " && ")))
	}
	return name
}

// mapHelper gives a pawction for maps of a kind. Their keys are whiskers or whole numbers.
func (g *gen) mapHelper(op string, m *types.Map) string {
	value := g.key(m.Elem())
	kind := "by_number"
	template := numberMap
	if g.rep(m.Key()) == repString {
		kind, template = "by_name", nameMap
	}
	suffix := kind + "_" + value
	if !g.helpers["map_"+suffix] {
		g.helpers["map_"+suffix] = true
		for _, part := range strings.Split(strings.TrimSpace(template), "\n\n") {
			name := strings.TrimPrefix(part[:strings.Index(part, "(")], "pawction ")
			text := strings.ReplaceAll(part, "SUFFIX", suffix)
			g.mapParts[strings.ReplaceAll(name, "SUFFIX", suffix)] = strings.ReplaceAll(text, "ZERO", g.zero(m.Elem())) + "\n"
		}
	}
	return g.useMapPart(op + "_" + suffix)
}

func (g *gen) useMapPart(name string) string {
	text, ok := g.mapParts[name]
	if !ok {
		panic("no map part " + name)
	}
	if !g.helpers[name] {
		g.helpers[name] = true
		var names []string
		for n := range g.mapParts {
			names = append(names, n)
		}
		sort.Strings(names)
		for _, n := range names {
			if n != name && strings.Contains(text, n+"(") {
				g.useMapPart(n)
			}
		}
		g.helperText = append(g.helperText, text)
	}
	return name
}

const nameMap = `
pawction new_map_SUFFIX() {
    { names: {}, keys: [], items: [], gone: 0 }
}

pawction map_place_SUFFIX(m, key) {
    purrhaps m == mew { tail -1; }
    scratch at = m's names[key];
    purrhaps at == mew { -1 } meowtually { at }
}

pawction map_get_SUFFIX(m, key) {
    scratch at = map_place_SUFFIX(m, key);
    purrhaps at < 0 { ZERO } meowtually { m's items[at] }
}

pawction map_has_SUFFIX(m, key) {
    map_place_SUFFIX(m, key) >= 0
}

pawction map_list_SUFFIX(m) {
    purrhaps m == mew { tail mew; }
    scratch names = m's names;
    { names, keys: slice(m's keys, 0), items: slice(m's items, 0), gone: 0 }
}

pawction map_set_SUFFIX(m, key, item) {
    scratch at = map_place_SUFFIX(m, key);
    purrhaps at >= 0 { amew m's items[at] = item; } meowtually {
        amew m's names[key] = length(m's keys);
        push(m's keys, key);
        push(m's items, item);
    }
}

pawction map_delete_SUFFIX(m, key) {
    scratch at = map_place_SUFFIX(m, key);
    purrhaps at < 0 { tail mew; }
    remove(m's names, key);
    scratch last_key = m's keys[length(m's keys) - 1];
            pounce(m's keys);
    scratch last_item = m's items[length(m's items) - 1];
            pounce(m's items);
    purrhaps at < length(m's keys) {
        amew m's keys[at] = last_key;
        amew m's items[at] = last_item;
        amew m's names[last_key] = at;
    }
}

pawction map_size_SUFFIX(m) {
    purrhaps m == mew { 0 } meowtually { length(m's keys) }
}

pawction map_clear_SUFFIX(m) {
    purrhaps m == mew { tail mew; }
    amew m's names = {};
    amew m's keys = [];
    amew m's items = [];
}
`

const numberMap = `
pawction new_map_SUFFIX() {
    { slots: NO_SLOTS, keys: [], items: [], used: 0 }
}

pawction map_place_SUFFIX(m, key) {
    purrhaps m == mew { tail -1; }
    scratch slots = m's slots;
    scratch keys = m's keys;
    scratch mask = length(slots) - 1;
    purrhaps mask < 0 {
        fur i ~ length(keys) { purrhaps keys[i] == key { tail i; } }
        tail -1;
    }
    scratch at = mix(key) & mask;
    furrever {
        scratch place = slots[at];
        purrhaps place == 0 { tail -1; }
        purrhaps place > 0 && keys[place - 1] == key { tail place - 1; }
        amew at = (at + 1) & mask;
    }
}

pawction map_get_SUFFIX(m, key) {
    scratch at = map_place_SUFFIX(m, key);
    purrhaps at < 0 { ZERO } meowtually { m's items[at] }
}

pawction map_has_SUFFIX(m, key) {
    map_place_SUFFIX(m, key) >= 0
}

pawction map_grow_SUFFIX(m) {
    scratch count = length(m's keys) * 4;
    scratch size = 8;
    furrever size < count { amew size = size * 2; }
    scratch slots: furrball = [];
    make_room(slots, size);
    fur i ~ size { push(slots, 0); }
    fur i ~ length(m's keys) {
        scratch at = mix(m's keys[i]) & (size - 1);
        furrever slots[at] != 0 { amew at = (at + 1) & (size - 1); }
        amew slots[at] = i + 1;
    }
    amew m's slots = slots;
    amew m's used = length(m's keys);
}

pawction map_list_SUFFIX(m) {
    purrhaps m == mew { tail mew; }
    { slots: NO_SLOTS, keys: slice(m's keys, 0), items: slice(m's items, 0), used: 0 }
}

pawction map_set_SUFFIX(m, key, item) {
    scratch at = map_place_SUFFIX(m, key);
    purrhaps at >= 0 { amew m's items[at] = item; } meowtually purrhaps length(m's slots) == 0 && length(m's keys) < 8 {
        push(m's keys, key);
        push(m's items, item);
    } meowtually {
        purrhaps (m's used + 1) * 2 > length(m's slots) { map_grow_SUFFIX(m); }
        scratch slots = m's slots;
        scratch mask = length(slots) - 1;
        scratch free = mix(key) & mask;
        furrever slots[free] != 0 { amew free = (free + 1) & mask; }
        push(m's keys, key);
        push(m's items, item);
        amew slots[free] = length(m's keys);
        amew m's used += 1;
    }
}

pawction map_delete_SUFFIX(m, key) {
    purrhaps m == mew { tail mew; }
    purrhaps length(m's slots) == 0 {
        scratch from = map_place_SUFFIX(m, key);
        purrhaps from < 0 { tail mew; }
        scratch end_key = m's keys[length(m's keys) - 1];
        pounce(m's keys);
        scratch end_item = m's items[length(m's items) - 1];
        pounce(m's items);
        purrhaps from < length(m's keys) {
            amew m's keys[from] = end_key;
            amew m's items[from] = end_item;
        }
        tail mew;
    }
    scratch slots = m's slots;
    scratch mask = length(slots) - 1;
    scratch at = mix(key) & mask;
    furrever {
        scratch place = slots[at];
        purrhaps place == 0 { tail mew; }
        purrhaps place > 0 && m's keys[place - 1] == key {
            amew slots[at] = -1;
            scratch last_key = m's keys[length(m's keys) - 1];
            pounce(m's keys);
            scratch last_item = m's items[length(m's items) - 1];
            pounce(m's items);
            purrhaps place - 1 < length(m's keys) {
                scratch other = mix(last_key) & mask;
                furrever slots[other] != length(m's keys) + 1 { amew other = (other + 1) & mask; }
                amew slots[other] = place;
                amew m's keys[place - 1] = last_key;
                amew m's items[place - 1] = last_item;
            }
            tail mew;
        }
        amew at = (at + 1) & mask;
    }
}

pawction map_size_SUFFIX(m) {
    purrhaps m == mew { 0 } meowtually { length(m's keys) }
}

pawction map_clear_SUFFIX(m) {
    purrhaps m == mew { tail mew; }
    amew m's slots = NO_SLOTS;
    amew m's keys = [];
    amew m's items = [];
    amew m's used = 0;
}
`

// mapKey turns a key into the number or whiskers that it's kept by.
func (g *gen) mapKey(t types.Type, c string) string {
	switch g.rep(t) {
	case repString, repInt, repNode, repList:
		return c
	case repBool:
		return "(purrhaps " + c + " { 1 } meowtually { 0 })"
	case repPtr:
		e := g.deref(t)
		if id, ok := map[string]string{"type": "id", "symbol": "id"}[g.key(e)]; ok {
			if g.key(e) == "symbol" {
				return "get_symbol_id(" + c + ")"
			}
			return wrap(c, 12) + "'s " + id
		}
		g.needUid(e)
		return wrap(c, 12) + "'s uid"
	case repFloat:
		return "key_of_number(" + c + ")"
	case repValue:
		name := "key_of__" + g.key(t)
		if !g.helpers[name] {
			g.helper(name, "")
			var parts []string
			for _, f := range g.fields(t) {
				k := g.mapKey(f.typ, "k's "+f.name)
				if g.rep(f.typ) == repString {
					k = "intern_name(" + k + ")"
				}
				if g.rep(f.typ) == repPtr {
					k = "(purrhaps k's " + f.name + " == mew { 0 } meowtually { " + k + " })"
				}
				parts = append(parts, k)
			}
			g.helperText = append(g.helperText, fmt.Sprintf("pawction %s(k) {\n    intern([%s])\n}\n", name, strings.Join(parts, ", ")))
		}
		return name + "(" + c + ")"
	case repAny:
		return "key_of_any(" + c + ")"
	}
	g.problem("map key", t.String())
	return c
}

func (g *gen) needUid(t types.Type) {
	k := g.key(t)
	if !g.keyed[k] {
		g.keyed[k] = true
		g.again = true
	}
}

// structKinds finds which kinds of nodes each struct is for, from the checks in AsX.
func (g *gen) readNodeTables() {
	for f, d := range g.fns {
		if f.Pkg().Name() != "ast" {
			continue
		}
		sig := f.Type().(*types.Signature)
		if sig.Recv() != nil && recvName(sig.Recv().Type()) == "Node" && strings.HasPrefix(f.Name(), "As") {
			var kinds []string
			ast.Inspect(d.decl.Body, func(n ast.Node) bool {
				if id, ok := n.(*ast.Ident); ok && strings.HasPrefix(id.Name, "Kind") && len(id.Name) > 4 {
					kinds = append(kinds, id.Name[4:])
				}
				return true
			})
			g.structKinds[recvName(sig.Results().At(0).Type())] = kinds
		}
		if sig.Recv() != nil && recvName(sig.Recv().Type()) == "NodeFactory" && strings.HasPrefix(f.Name(), "New") {
			g.readFactory(f, d)
		}
	}
	for name, at := range g.childAt {
		for f, i := range at {
			for _, k := range g.structKinds[name] {
				if g.fieldOfKind[f] == nil {
					g.fieldOfKind[f] = map[string]int{}
				}
				g.fieldOfKind[f][k] = i
			}
		}
	}
}

func (g *gen) readFactory(f *types.Func, d *fn) {
	sig := f.Type().(*types.Signature)
	to := map[string]string{}
	var name string
	ast.Inspect(d.decl.Body, func(n ast.Node) bool {
		if a, ok := n.(*ast.AssignStmt); ok && len(a.Lhs) == 1 {
			if s, ok := a.Lhs[0].(*ast.SelectorExpr); ok {
				if p, ok := a.Rhs[0].(*ast.Ident); ok {
					to[p.Name] = s.Sel.Name
				}
				if x, ok := s.X.(*ast.Ident); ok && x.Name == "data" {
					name = recvName(d.pkg.TypesInfo.TypeOf(x))
				}
			}
		}
		return true
	})
	if name == "" || g.childAt[name] != nil {
		return
	}
	at := map[string]int{}
	n := 0
	var extras []string
	for i := range sig.Params().Len() {
		p := sig.Params().At(i)
		fieldName := to[p.Name()]
		if p.Name() == "fullSignature" || fieldName == "" || name == "BinaryExpression" && (p.Name() == "modifiers" || p.Name() == "typeNode") {
			continue
		}
		switch g.rep(p.Type()) {
		case repNode, repList:
			at[fieldName] = n
			n++
		case repInt, repBool:
			extras = append(extras, fieldName)
		}
	}
	for i, e := range extras {
		at[e] = n + i
	}
	g.childAt[name] = at
}
