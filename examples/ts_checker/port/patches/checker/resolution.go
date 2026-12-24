package checker

import "github.com/microsoft/TypeScript/tsc/internal/ast"

// TypeResolution has a place for each kind of thing a type can be worked out for, so that none of
// them has to be stored as something that can be anything.
type TypeResolution struct {
	node         *ast.Node
	symbol       *ast.Symbol
	typ          *Type
	signature    *Signature
	propertyName TypeSystemPropertyName
	result       bool
}

func (c *Checker) pushTypeResolution(node *ast.Node, symbol *ast.Symbol, t *Type, signature *Signature, propertyName TypeSystemPropertyName) bool {
	start := c.findResolutionCycleStartIndex(node, symbol, t, signature, propertyName)
	if start >= 0 {
		for i := start; i < len(c.typeResolutions); i++ {
			c.typeResolutions[i].result = false
		}
		return false
	}
	c.typeResolutions = append(c.typeResolutions, TypeResolution{node: node, symbol: symbol, typ: t, signature: signature, propertyName: propertyName, result: true})
	return true
}

func (c *Checker) findResolutionCycleStartIndex(node *ast.Node, symbol *ast.Symbol, t *Type, signature *Signature, propertyName TypeSystemPropertyName) int {
	for i := len(c.typeResolutions) - 1; i >= c.resolutionStart; i-- {
		r := &c.typeResolutions[i]
		if c.typeResolutionHasProperty(r) {
			return -1
		}
		if r.propertyName == propertyName && r.node == node && r.symbol == symbol && r.typ == t && r.signature == signature {
			return i
		}
	}
	return -1
}

func (c *Checker) typeResolutionHasProperty(r *TypeResolution) bool {
	switch r.propertyName {
	case TypeSystemPropertyNameType:
		return c.valueSymbolLinks.Get(r.symbol).resolvedType != nil
	case TypeSystemPropertyNameDeclaredType:
		return c.typeAliasLinks.Get(r.symbol).declaredType != nil
	case TypeSystemPropertyNameResolvedTypeArguments:
		return r.typ.AsTypeReference().resolvedTypeArguments != nil
	case TypeSystemPropertyNameResolvedBaseTypes:
		return r.typ.AsInterfaceType().baseTypesResolved
	case TypeSystemPropertyNameResolvedBaseConstructorType:
		return r.typ.AsInterfaceType().resolvedBaseConstructorType != nil
	case TypeSystemPropertyNameResolvedReturnType:
		return r.signature.resolvedReturnType != nil
	case TypeSystemPropertyNameResolvedBaseConstraint:
		return r.typ.AsConstrainedType().resolvedBaseConstraint != nil
	case TypeSystemPropertyNameInitializerIsUndefined:
		return c.nodeLinks.Get(r.node).flags&NodeCheckFlagsInitializerIsUndefinedComputed != 0
	case TypeSystemPropertyNameWriteType:
		return c.valueSymbolLinks.Get(r.symbol).getWriteType() != nil
	case TypeSystemPropertyNameAliasTarget:
		return c.aliasSymbolLinks.Get(r.symbol).aliasTarget != nil
	}
	panic("Unhandled case in typeResolutionHasProperty")
}
