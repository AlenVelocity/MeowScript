package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strings"
)

// patch gives the source of TypeScript with some of it replaced. A declaration in PATCHES/pkg/x.go
// takes the place of the one with its name in the package, and PATCHES/edits.txt has smaller changes.
func patch(root, patches string) map[string][]byte {
	overlay := map[string][]byte{}
	read := func(path string) []byte {
		if text, ok := overlay[path]; ok {
			return text
		}
		text, err := os.ReadFile(path)
		check(err)
		return text
	}
	edits, err := os.ReadFile(filepath.Join(patches, "edits.txt"))
	check(err)
	for _, block := range strings.Split(string(edits), "\n@@ ")[1:] {
		head, rest, _ := strings.Cut(block, "\n")
		path := filepath.Join(root, "internal", head)
		text := string(read(path))
		for _, edit := range strings.Split("\n"+rest, "\n- ")[1:] {
			old, now, ok := strings.Cut(edit, "\n+ ")
			if !ok {
				check(fmt.Errorf("an edit of %s has no +", head))
			}
			old, now = strings.TrimSpace(old), strings.TrimSpace(now)
			if !strings.Contains(text, old) {
				check(fmt.Errorf("%s doesn't have: %s", head, old))
			}
			text = strings.ReplaceAll(text, old, now)
		}
		overlay[path] = []byte(text)
	}
	dirs, err := os.ReadDir(patches)
	check(err)
	for _, dir := range dirs {
		if !dir.IsDir() {
			continue
		}
		files, err := filepath.Glob(filepath.Join(patches, dir.Name(), "*.go"))
		check(err)
		ours := map[string]bool{}
		for _, path := range files {
			text, err := os.ReadFile(path)
			check(err)
			overlay[filepath.Join(root, "internal", dir.Name(), "port_"+filepath.Base(path))] = text
			for name := range declared(path, text) {
				ours[name] = true
			}
		}
		theirs, err := filepath.Glob(filepath.Join(root, "internal", dir.Name(), "*.go"))
		check(err)
		for _, path := range theirs {
			if strings.HasSuffix(path, "_test.go") {
				continue
			}
			text := append([]byte{}, read(path)...)
			changed := false
			for name, span := range declared(path, text) {
				if ours[name] && name != "init" && name != "_" {
					changed = true
					for i := span[0]; i < span[1]; i++ {
						if text[i] != '\n' {
							text[i] = ' '
						}
					}
				}
			}
			if changed {
				overlay[path] = text
			}
		}
	}
	return overlay
}

// declared finds where the things that a file declares are in it.
func declared(path string, text []byte) map[string][2]int {
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, path, text, parser.ParseComments)
	check(err)
	out := map[string][2]int{}
	put := func(name string, n ast.Node) {
		out[name] = [2]int{fset.Position(n.Pos()).Offset, fset.Position(n.End()).Offset}
	}
	for _, d := range file.Decls {
		switch d := d.(type) {
		case *ast.FuncDecl:
			name := d.Name.Name
			if d.Recv != nil {
				t := d.Recv.List[0].Type
				if s, ok := t.(*ast.StarExpr); ok {
					t = s.X
				}
				if i, ok := t.(*ast.IndexExpr); ok {
					t = i.X
				}
				if i, ok := t.(*ast.IndexListExpr); ok {
					t = i.X
				}
				name = t.(*ast.Ident).Name + "." + name
			}
			put(name, d)
		case *ast.GenDecl:
			for _, s := range d.Specs {
				var n ast.Node = s
				if !d.Lparen.IsValid() {
					n = d
				}
				switch s := s.(type) {
				case *ast.TypeSpec:
					put(s.Name.Name, n)
				case *ast.ValueSpec:
					if len(s.Names) == 1 {
						put(s.Names[0].Name, n)
					}
				}
			}
		}
	}
	return out
}
