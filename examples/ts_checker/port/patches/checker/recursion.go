package checker

import "github.com/microsoft/TypeScript/tsc/internal/ast"

// RecursionId is the number of a node, or that of a symbol or a type below zero.
type RecursionId int64

func nodeRecursionId(node *ast.Node) RecursionId { return RecursionId(ast.GetNodeId(node)) }
func symbolRecursionId(symbol *ast.Symbol) RecursionId {
	return -RecursionId(ast.GetSymbolId(symbol)) * 2
}
func typeRecursionId(t *Type) RecursionId { return -RecursionId(t.id)*2 - 1 }

func getRecursionIdentityFromTarget(t *Type) RecursionId {
	// Object and array literals are known not to contain recursive references and don't need a recursion identity.
	if t.flags&TypeFlagsObject != 0 && !isObjectOrArrayLiteralType(t) {
		if t.objectFlags&ObjectFlagsReference != 0 && t.AsTypeReference().node != nil {
			// Deferred type references are tracked through their associated AST node. This gives us finer
			// granularity than using their associated target because each manifest type reference has a
			// unique AST node.
			return nodeRecursionId(t.AsTypeReference().node)
		}
		if t.symbol != nil && !(t.objectFlags&ObjectFlagsAnonymous != 0 && t.symbol.Flags()&ast.SymbolFlagsClass != 0) && t.objectFlags&ObjectFlagsFromTypeNode == 0 {
			// We track object types that have a symbol by that symbol (representing the origin of the type), but
			// exclude the static sides of classes (since they share their symbols with the instance sides) and type
			// references that originate in resolution of AST type nodes (since such type nodes cannot be the source
			// of generative recursion without first being instantiated).
			return symbolRecursionId(t.symbol)
		}
		if isTupleType(t) && t.objectFlags&ObjectFlagsFromTypeNode == 0 {
			return typeRecursionId(t.Target())
		}
	}
	if t.flags&TypeFlagsTypeParameter != 0 && t.symbol != nil {
		// We use the symbol of the type parameter such that all "fresh" instantiations of that type parameter
		// have the same recursion identity.
		return symbolRecursionId(t.symbol)
	}
	if t.flags&TypeFlagsConditional != 0 {
		// The root object represents the origin of the conditional type
		return nodeRecursionId(t.AsConditionalType().root.node.AsNode())
	}
	return typeRecursionId(t)
}

func asRecursionId[T *ast.Node | *ast.Symbol | *Type](value T) RecursionId { return 0 }

func (a *tracedTypeAdapter) RecursionIdentity() any { return nil }
