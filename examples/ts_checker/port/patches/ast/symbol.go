package ast

import "slices"

type Symbol struct {
	flags      SymbolFlags
	checkFlags CheckFlags
	id         int
	data       *symbolData
}

var nextSymbolId int

func GetSymbolId(symbol *Symbol) SymbolId {
	if symbol.id == 0 {
		nextSymbolId++
		symbol.id = nextSymbolId
	}
	return SymbolId(symbol.id)
}

type SymbolIdGenerator struct{}

func (a *SymbolIdGenerator) GetSymbolId(symbol *Symbol) SymbolId { return GetSymbolId(symbol) }

func NewSymbol() *Symbol {
	return &Symbol{data: &symbolData{}}
}

type SymbolMap struct {
	entries []*Symbol
	names   []string       // the same ones' names
	index   map[string]int // only past symbolTableLinearMax
}

func NewSymbolTableWithCapacity(capacity int) SymbolTable {
	return &SymbolMap{entries: []*Symbol{}, names: []string{}}
}

func (m *SymbolMap) Find(key string) int {
	if m == nil {
		return -1
	}
	if m.index != nil {
		if i, ok := m.index[key]; ok {
			return i
		}
		return -1
	}
	for i, name := range m.names {
		if name == key {
			return i
		}
	}
	return -1
}

func (m *SymbolMap) setOrAdd(key string, symbol *Symbol, replace bool) bool {
	if i := m.Find(key); i >= 0 {
		if replace {
			m.entries[i] = makeEntry(key, symbol)
		}
		return replace
	}
	m.entries = append(m.entries, makeEntry(key, symbol))
	m.names = append(m.names, key)
	if m.index != nil {
		m.index[key] = len(m.entries) - 1
	} else if len(m.entries) > symbolTableLinearMax {
		m.buildIndex()
	}
	return true
}

func (m *SymbolMap) buildIndex() {
	m.index = make(map[string]int)
	for i := range m.entries {
		m.index[m.names[i]] = i
	}
}

func (m *SymbolMap) insertIndex(key string, i int) {}

func (m *SymbolMap) Delete(key string) {
	d := m.Find(key)
	if d < 0 {
		return
	}
	n := len(m.entries) - 1
	for i := d; i < n; i++ {
		m.entries[i] = m.entries[i+1]
		m.names[i] = m.names[i+1]
	}
	m.entries = m.entries[:n]
	m.names = m.names[:n]
	if m.index != nil {
		m.buildIndex()
	}
}

func (m *SymbolMap) Clone() SymbolTable {
	if m == nil {
		return nil
	}
	clone := &SymbolMap{entries: slices.Clone(m.entries), names: slices.Clone(m.names)}
	if len(m.entries) > symbolTableLinearMax {
		clone.buildIndex()
	}
	return clone
}

func (m *SymbolMap) Clear() {
	if m != nil {
		m.entries = []*Symbol{}
		m.names = []string{}
		m.index = nil
	}
}

func GetMembers(symbol *Symbol, arena *SymbolExtraArena) SymbolTable {
	extra := symbol.ensureExtra(arena)
	if extra.members == nil {
		extra.members = NewSymbolTable()
	}
	return extra.members
}

func GetExports(symbol *Symbol, arena *SymbolExtraArena) SymbolTable {
	extra := symbol.ensureExtra(arena)
	if extra.exports == nil {
		extra.exports = NewSymbolTable()
	}
	return extra.exports
}

func GetLocals(container *Node) SymbolTable {
	data := container.LocalsContainerData()
	if data.Locals == nil {
		data.Locals = NewSymbolTable()
	}
	return data.Locals
}

type FlowNode struct {
	Flags       FlowFlags
	Node        *Node
	Antecedent  *FlowNode
	Antecedents *FlowList
	Switch      *FlowSwitchClauseData
	Reduce      *FlowReduceLabelData
}

type FlowSwitchClauseData struct {
	SwitchStatement *Node
	ClauseStart     int32
	ClauseEnd       int32
}

type FlowReduceLabelData struct {
	Target      *FlowLabel
	Antecedents *FlowList
}
