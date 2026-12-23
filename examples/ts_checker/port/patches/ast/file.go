package ast

func (file *SourceFile) HasIdentifier(name string) bool {
	if file.identifiers.M == nil {
		file.identifiers = collectIdentifiersForSourceFile(file)
	}
	return file.identifiers.Has(name)
}

func (node *SourceFile) BindOnce(bind func()) {
	if !node.isBound.Load() {
		bind()
		node.isBound.Store(true)
	}
}

func GlobalExportsOf(file *SourceFile) SymbolTable {
	if file.GlobalExports == nil {
		file.GlobalExports = NewSymbolTable()
	}
	return file.GlobalExports
}

// toImportOrRequire is how far it is to the next letter that one of these words starts with.
func toImportOrRequire(text string, from int) int {
	for i := from; i < len(text); i++ {
		if c := text[i]; c == 'i' || c == 'r' {
			return i - from
		}
	}
	return -1
}
