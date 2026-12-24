package main

import (
	"go/types"
	"sort"
	"strings"
	"unicode"
)

// Words that mean something in MeowScript, and the library that every file imports.
var taken = map[string]bool{}

func init() {
	for _, w := range strings.Fields(`scratch amew pawction purrhaps meowtually sniff tail pawckage purrfect clawful mew
		furreal furrever fur hiss continue curious caught yowl self meow purr log length kibble nap now keys values
		remove is_same assert apply args push make_room pounce top last bottom includes index_of map filter reduce each
		find range reverse sort join slice concat in_whiskers pawrse replace split upper lower trim starts_with
		ends_with chars code_at from_code skip_to skip_past repeat pad_start pad_end random round ceil floor trunc abs
		sqrt sin cos tan log2 log10 ln exp pow modulo min max clamp PI TAU E INFINITY read_file list_files full_path changed_at write_file
		append_file exists map_together`) {
		taken[w] = true
	}
}

// snake turns getTypeOfSymbol into get_type_of_symbol, and JSXText into jsx_text.
func snake(name string) string {
	var b strings.Builder
	rs := []rune(name)
	for i, r := range rs {
		if unicode.IsUpper(r) {
			prevLower := i > 0 && (unicode.IsLower(rs[i-1]) || unicode.IsDigit(rs[i-1]))
			nextLower := i > 0 && i+1 < len(rs) && unicode.IsLower(rs[i+1]) && rs[i-1] != '_'
			if prevLower || nextLower {
				b.WriteByte('_')
			}
			b.WriteRune(unicode.ToLower(r))
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func (g *gen) nameFunctions() {
	count := map[string]int{}
	base := func(f *types.Func) (string, string) {
		sig := f.Type().(*types.Signature)
		if r := sig.Recv(); r != nil {
			t := recvName(r.Type())
			if t == "Checker" {
				return snake(f.Name()), "checker"
			}
			return snake(t) + "_" + snake(f.Name()), ""
		}
		if f.Pkg().Name() == "shim" {
			return strings.ToLower(f.Name()[:1]) + snake(f.Name()[1:]), ""
		}
		return snake(f.Name()), f.Pkg().Name()
	}
	for f := range g.fns {
		n, _ := base(f)
		count[n]++
	}
	var all []*types.Func
	for f := range g.fns {
		all = append(all, f)
	}
	sort.Slice(all, func(i, j int) bool {
		// The ones with a capital first, since those are what other packages know.
		if a, b := all[i].Exported(), all[j].Exported(); a != b {
			return a
		}
		return g.fns[all[i]].decl.Pos() < g.fns[all[j]].decl.Pos()
	})
	for _, f := range all {
		n, pkg := base(f)
		if (count[n] > 1 && pkg != "checker") || (count[n] > 1 && f.Type().(*types.Signature).Recv() == nil) || taken[n] {
			if pkg == "" {
				pkg = f.Pkg().Name()
			}
			n = pkg + "_" + n
		}
		if g.globals[n] {
			n += "_inside"
		}
		for g.globals[n] {
			n += "2"
		}
		g.fnNames[f] = n
		g.globals[n] = true
	}
}

func recvName(t types.Type) string {
	if p, ok := types.Unalias(t).(*types.Pointer); ok {
		t = p.Elem()
	}
	if n, ok := types.Unalias(t).(*types.Named); ok {
		return n.Obj().Name()
	}
	return "x"
}

func quote(s string) string {
	var b strings.Builder
	b.WriteByte('"')
	for i := 0; i < len(s); {
		if s[i] == 0xFE {
			// TypeScript starts its internal names with a byte that isn't valid UTF-8.
			b.WriteString(`\u{FDD0}`)
			i++
			continue
		}
		r := []rune(s[i:min(len(s), i+4)])[0]
		size := len(string(r))
		if r == unicode.ReplacementChar && !strings.HasPrefix(s[i:], string(r)) {
			b.WriteString(`\u{FDD1}`)
			i++
			continue
		}
		switch {
		case r == '"' || r == '\\':
			b.WriteByte('\\')
			b.WriteRune(r)
		case r == '\n':
			b.WriteString(`\n`)
		case r == '\t':
			b.WriteString(`\t`)
		case r < 32 || r == 127 || r > 126 && !unicode.IsPrint(r):
			b.WriteString(`\u{` + strings.ToUpper(hex(r)) + `}`)
		default:
			b.WriteRune(r)
		}
		i += size
	}
	b.WriteByte('"')
	return b.String()
}

func hex(r rune) string {
	const digits = "0123456789abcdef"
	if r == 0 {
		return "0"
	}
	s := ""
	for r > 0 {
		s = string(digits[r&15]) + s
		r >>= 4
	}
	return s
}
