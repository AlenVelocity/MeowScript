package checker

import (
	"github.com/microsoft/TypeScript/tsc/internal/ast"
	"github.com/microsoft/TypeScript/tsc/internal/core"
	"github.com/microsoft/TypeScript/tsc/internal/shim"
)

// What is known about nodes, by the number of their file, as nodes of one file are looked at together.
type nodeLinkStore[V any] struct {
	files []map[*ast.Node]*V
}

func (s *nodeLinkStore[V]) Get(node *ast.Node) *V {
	file := shim.FileNumber(node)
	for len(s.files) <= file {
		s.files = append(s.files, nil)
	}
	links := s.files[file]
	if v := links[node]; v != nil {
		return v
	}
	if links == nil {
		links = make(map[*ast.Node]*V)
		s.files[file] = links
	}
	v := new(V)
	links[node] = v
	return v
}

func (s *nodeLinkStore[V]) TryGet(node *ast.Node) *V {
	file := shim.FileNumber(node)
	if file >= len(s.files) {
		return nil
	}
	return s.files[file][node]
}

type symbolLinkStore[V any] struct {
	pages core.PagedLinkStore[V]
}

func (s *symbolLinkStore[V]) Get(symbol *ast.Symbol) *V {
	return s.pages.Get(uint64(ast.GetSymbolId(symbol)))
}

func (s *symbolLinkStore[V]) TryGet(symbol *ast.Symbol) *V {
	return s.pages.TryGet(uint64(ast.GetSymbolId(symbol)))
}

// A key is the number of a list of whole numbers that has been seen before.
type CacheHashKey int

func (k CacheHashKey) IsZero() bool { return k == 0 }

type keyBuilder struct {
	parts []int
}

func internParts(parts []int) int { return shim.Intern(parts) }

func (b *keyBuilder) hash() CacheHashKey {
	parts := b.parts
	b.parts = nil
	return CacheHashKey(shim.InternAndKeep(parts))
}

func (b *keyBuilder) reserve(size int) {}

func (b *keyBuilder) writeByte(c byte)     { b.parts = shim.WithPart(b.parts, -1-int(c)) }
func (b *keyBuilder) writeUint32(v uint32) { b.parts = shim.WithPart(b.parts, int(v)) }
func (b *keyBuilder) writeUint64(v uint64) { b.parts = shim.WithPart(b.parts, int(v)) }
func (b *keyBuilder) writeString(s string) {
	b.parts = shim.WithPart(b.parts, -1000-shim.InternName(s))
}

func hashOf(s string) CacheHashKey {
	var b keyBuilder
	b.writeString(s)
	return b.hash()
}

type clearableMap[V any] struct {
	m map[CacheHashKey]V
}

func (m *clearableMap[V]) get(key CacheHashKey) (V, bool) {
	v, ok := m.m[key]
	return v, ok
}

func (m *clearableMap[V]) set(key CacheHashKey, value V) {
	if m.m == nil {
		m.m = make(map[CacheHashKey]V)
	}
	m.m[key] = value
}

func (m *clearableMap[V]) clear() { clear(m.m) }

func (c *Checker) GetAmbientModules() []*ast.Symbol {
	if c.ambientModules == nil {
		c.ambientModules = []*ast.Symbol{}
		seen := make(map[*ast.Symbol]bool)
		for sym, global := range c.globals.All() {
			if ast.IsAmbientModuleSymbolName(sym) {
				c.ambientModules = append(c.ambientModules, global)
				seen[global] = true
			}
		}
		for _, module := range c.patternAmbientModules {
			symbol := c.getMergedSymbol(module.Symbol)
			if !seen[symbol] {
				c.ambientModules = append(c.ambientModules, symbol)
				seen[symbol] = true
			}
		}
	}
	return c.ambientModules
}

func (b *keyBuilder) spill() {}

func (m *clearableMap[V]) slot(key CacheHashKey) int { return 0 }

func (m *clearableMap[V]) grow() {}
