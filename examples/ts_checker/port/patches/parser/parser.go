package parser

import "github.com/microsoft/TypeScript/tsc/internal/ast"

func CollectReferences(file *ast.SourceFile) { collectExternalModuleReferences(file) }
