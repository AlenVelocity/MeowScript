package checker

import (
	"strings"

	"github.com/microsoft/TypeScript/tsc/internal/ast"
	"github.com/microsoft/TypeScript/tsc/internal/core"
	"github.com/microsoft/TypeScript/tsc/internal/jsnum"
	"github.com/microsoft/TypeScript/tsc/internal/nodebuilder"
	"github.com/microsoft/TypeScript/tsc/internal/scanner"
	"github.com/microsoft/TypeScript/tsc/internal/shim"
)

// How messages write types and symbols. TypeScript makes a tree of nodes out of a type and prints
// that. This makes the text right away, with the same choices as nodebuilderimpl.go.

// said is the text of a type. A reference has its name and its arguments apart, since
// what's inside of a generic function or class goes after the name.
type said struct {
	text  string
	level ast.TypePrecedence
	name  string
	args  string
}

type wording struct {
	c       *Checker
	flags   nodebuilder.Flags
	at      *ast.Node
	length  int
	cut     bool
	visited map[TypeId]bool
	depths  map[string]int
	infers  []*Type
	mapped  []*ast.Symbol
	named   map[ast.SymbolId]bool
	chained bool
	extends bool
}

func newWording(c *Checker, at *ast.Node, flags nodebuilder.Flags) *wording {
	return &wording{c: c, at: at, flags: flags, visited: make(map[TypeId]bool), depths: make(map[string]int), named: make(map[ast.SymbolId]bool), chained: true}
}

func plain(text string) *said {
	return &said{text: text, level: ast.TypePrecedenceNonArray}
}

func leveled(text string, level ast.TypePrecedence) *said {
	return &said{text: text, level: level}
}

func reference(name string, args string) *said {
	return &said{text: name + args, level: ast.TypePrecedenceNonArray, name: name, args: args}
}

func (s *said) in(level ast.TypePrecedence) string {
	if s.level < level {
		return "(" + s.text + ")"
	}
	return s.text
}

func (w *wording) word(text string, length int) *said {
	w.length += length
	return plain(text)
}

func (w *wording) tooLong() bool {
	if !w.cut {
		limit := defaultMaximumTruncationLength
		if w.flags&nodebuilder.FlagsNoTruncation != 0 {
			limit = noTruncationMaximumTruncationLength
		}
		w.cut = w.length > limit
	}
	return w.cut
}

func (w *wording) elided() *said {
	w.length += 3
	if w.flags&nodebuilder.FlagsNoTruncation == 0 {
		return plain("...")
	}
	return plain("any")
}

func escapeText(text string, quote int) string {
	out := ""
	from := 0
	for i := 0; i < len(text); i++ {
		c := int(text[i])
		if c > 31 && c != quote && c != '\\' && c != 0x85 && c != 0x2028 && c != 0x2029 && !(quote == '`' && c == '$' && i+1 < len(text) && text[i+1] == '{') || quote == '`' && c == '\n' {
			continue
		}
		out += text[from:i]
		from = i + 1
		switch c {
		case '\n':
			out += "\\n"
		case '\r':
			out += "\\r"
		case '\t':
			out += "\\t"
		case '\v':
			out += "\\v"
		case '\f':
			out += "\\f"
		case '\b':
			out += "\\b"
		case 0:
			out += "\\0"
		default:
			if c > 31 && c < 128 {
				out += "\\" + text[i:i+1]
			} else {
				out += "\\u" + shim.Hex4(c)
			}
		}
	}
	return out + text[from:]
}

func quoted(text string) string { return "\"" + escapeText(text, '"') + "\"" }

func quotedOnce(text string) string { return "'" + escapeText(text, '\'') + "'" }

func (c *Checker) valueToString(value any) string {
	switch v := value.(type) {
	case string:
		return quoted(v)
	case jsnum.Number:
		return v.String()
	case bool:
		return core.IfElse(v, "true", "false")
	case jsnum.PseudoBigInt:
		return v.String() + "n"
	}
	return ""
}

func (c *Checker) typeToString(t *Type, enclosingDeclaration *ast.Node) string {
	return c.typeToStringEx(t, enclosingDeclaration, TypeFormatFlagsAllowUniqueESSymbolType|TypeFormatFlagsUseAliasDefinedOutsideCurrentScope, nil)
}

func (c *Checker) typeToStringEx(t *Type, enclosingDeclaration *ast.Node, flags TypeFormatFlags, vc *VerbosityContext) string {
	if c.serializationLevel >= maxSerializationLevel {
		return "?"
	}
	noTruncation := c.compilerOptions.NoErrorTruncation == core.TSTrue || (flags&TypeFormatFlagsNoTruncation != 0)
	combined := nodebuilder.Flags(flags&TypeFormatFlagsNodeBuilderFlagsMask) | nodebuilder.FlagsIgnoreErrors
	limit := defaultMaximumTruncationLength * 2
	if noTruncation {
		combined |= nodebuilder.FlagsNoTruncation
		limit = noTruncationMaximumTruncationLength * 2
	}
	c.serializationLevel++
	result := newWording(c, enclosingDeclaration, combined).typeText(t).text
	c.serializationLevel--
	if t == c.unresolvedType {
		return "/*unresolved*/ any"
	}
	if len(result) >= limit {
		return result[0:limit-3] + "..."
	}
	return result
}

func (c *Checker) symbolToString(symbol *ast.Symbol) string {
	return c.symbolToStringEx(symbol, nil, ast.SymbolFlagsAll, SymbolFormatFlagsAllowAnyNodeKind)
}

func (c *Checker) symbolToStringEx(symbol *ast.Symbol, enclosingDeclaration *ast.Node, meaning ast.SymbolFlags, flags SymbolFormatFlags) string {
	combined := nodebuilder.FlagsIgnoreErrors
	if flags&SymbolFormatFlagsUseOnlyExternalAliasing != 0 {
		combined |= nodebuilder.FlagsUseOnlyExternalAliasing
	}
	if flags&SymbolFormatFlagsWriteTypeParametersOrArguments != 0 {
		combined |= nodebuilder.FlagsWriteTypeParametersInQualifiedName
	}
	if flags&SymbolFormatFlagsUseAliasDefinedOutsideCurrentScope != 0 {
		combined |= nodebuilder.FlagsUseAliasDefinedOutsideCurrentScope
	}
	w := newWording(c, enclosingDeclaration, combined)
	w.chained = flags&SymbolFormatFlagsDoNotIncludeSymbolChain == 0
	if flags&SymbolFormatFlagsAllowAnyNodeKind == 0 {
		return w.entityText(w.chainOf(symbol, meaning, false))
	}
	if flags&SymbolFormatFlagsWriteComputedProps != 0 {
		if symbol.ValueDeclaration() != nil {
			name := ast.GetNameOfDeclaration(symbol.ValueDeclaration())
			if name != nil && ast.IsComputedPropertyName(name) {
				return scanner.DeclarationNameToString(name)
			}
		}
		if nameType := w.nameTypeOf(symbol); nameType != nil && nameType.flags&(TypeFlagsEnumLiteral|TypeFlagsUniqueESSymbol) != 0 {
			w.at = nameType.symbol.ValueDeclaration()
			return "[" + w.expressionText(nameType.symbol, meaning) + "]"
		}
	}
	return w.expressionText(symbol, meaning)
}

func (c *Checker) signatureToString(signature *Signature) string {
	return c.signatureToStringEx(signature, nil, TypeFormatFlagsNone, nil)
}

func (c *Checker) signatureToStringEx(signature *Signature, enclosingDeclaration *ast.Node, flags TypeFormatFlags, vc *VerbosityContext) string {
	combined := nodebuilder.Flags(flags&TypeFormatFlagsNodeBuilderFlagsMask) | nodebuilder.FlagsIgnoreErrors | nodebuilder.FlagsWriteTypeParametersInQualifiedName
	w := newWording(c, enclosingDeclaration, combined)
	isConstructor := signature.flags&SignatureFlagsConstruct != 0 && flags&TypeFormatFlagsWriteCallStyleSignature == 0
	between := ": "
	if flags&TypeFormatFlagsWriteArrowStyleSignature != 0 {
		between = " => "
	}
	return core.IfElse(isConstructor, "new ", "") + w.signatureText(signature, between)
}

func (c *Checker) typePredicateToString(typePredicate *TypePredicate) string {
	return c.typePredicateToStringEx(typePredicate, nil, TypeFormatFlagsUseAliasDefinedOutsideCurrentScope)
}

func (c *Checker) typePredicateToStringEx(typePredicate *TypePredicate, enclosingDeclaration *ast.Node, flags TypeFormatFlags) string {
	combined := nodebuilder.Flags(flags&TypeFormatFlagsNodeBuilderFlagsMask) | nodebuilder.FlagsIgnoreErrors | nodebuilder.FlagsWriteTypeParametersInQualifiedName
	return newWording(c, enclosingDeclaration, combined).predicateText(typePredicate)
}

// ---- Types

func (w *wording) typeText(t *Type) *said {
	inAlias := w.flags & nodebuilder.FlagsInTypeAlias
	w.flags &^= nodebuilder.FlagsInTypeAlias
	c := w.c
	if t == nil {
		return w.word("any", 3)
	}
	t = getNonDistributedTypeParameter(t)
	if w.flags&nodebuilder.FlagsNoTypeReduction == 0 {
		t = c.getReducedType(t)
	}
	if t.flags&TypeFlagsAny != 0 {
		if t.alias != nil {
			return w.symbolType(t.alias.Symbol(), ast.SymbolFlagsType, w.arguments(t.alias.TypeArguments()))
		}
		return w.word(core.IfElse(t == c.intrinsicMarkerType, "intrinsic", "any"), 3)
	}
	if t.flags&TypeFlagsUnknown != 0 {
		return plain("unknown")
	}
	if t.flags&TypeFlagsString != 0 {
		return w.word("string", 6)
	}
	if t.flags&TypeFlagsNumber != 0 {
		return w.word("number", 6)
	}
	if t.flags&TypeFlagsBigInt != 0 {
		return w.word("bigint", 6)
	}
	if t.flags&TypeFlagsBoolean != 0 && t.alias == nil {
		return w.word("boolean", 7)
	}
	if t.flags&TypeFlagsEnumLike != 0 {
		if t.symbol.Flags()&ast.SymbolFlagsEnumMember != 0 {
			parentSymbol := c.getParentOfSymbol(t.symbol)
			parentName := w.symbolType(parentSymbol, ast.SymbolFlagsType, "")
			if c.getDeclaredTypeOfSymbol(parentSymbol) == t {
				return parentName
			}
			memberName := ast.SymbolName(t.symbol)
			if scanner.IsIdentifierText(memberName, core.LanguageVariantStandard) {
				return reference(parentName.name+"."+memberName, "")
			}
			return leveled("(typeof "+parentName.name+")["+quoted(memberName)+"]", ast.TypePrecedencePostfix)
		}
		return w.symbolType(t.symbol, ast.SymbolFlagsType, "")
	}
	if t.flags&TypeFlagsStringLiteral != 0 {
		text := t.AsLiteralType().value.(string)
		return w.word(quoted(text), len(text)+2)
	}
	if t.flags&TypeFlagsNumberLiteral != 0 {
		text := t.AsLiteralType().value.(jsnum.Number).String()
		return w.word(text, len(text))
	}
	if t.flags&TypeFlagsBigIntLiteral != 0 {
		text := pseudoBigIntToString(getBigIntLiteralValue(t))
		return w.word(text+"n", len(text)+1)
	}
	if t.flags&TypeFlagsBooleanLiteral != 0 {
		if t.AsLiteralType().value.(bool) {
			return w.word("true", 4)
		}
		return w.word("false", 5)
	}
	if t.flags&TypeFlagsUniqueESSymbol != 0 {
		if w.flags&nodebuilder.FlagsAllowUniqueESSymbolType == 0 && c.IsValueSymbolAccessible(t.symbol, w.at) {
			w.length += 6
			return w.symbolType(t.symbol, ast.SymbolFlagsValue, "")
		}
		w.length += 13
		return leveled("unique symbol", ast.TypePrecedenceTypeOperator)
	}
	if t.flags&TypeFlagsVoid != 0 {
		return w.word("void", 4)
	}
	if t.flags&TypeFlagsUndefined != 0 {
		return w.word("undefined", 9)
	}
	if t.flags&TypeFlagsNull != 0 {
		return w.word("null", 4)
	}
	if t.flags&TypeFlagsNever != 0 {
		return w.word("never", 5)
	}
	if t.flags&TypeFlagsESSymbol != 0 {
		return w.word("symbol", 6)
	}
	if t.flags&TypeFlagsNonPrimitive != 0 {
		return w.word("object", 6)
	}
	if isThisTypeParameter(t) {
		return w.word("this", 4)
	}
	if inAlias == 0 && t.alias != nil && (w.flags&nodebuilder.FlagsUseAliasDefinedOutsideCurrentScope != 0 || c.IsTypeSymbolAccessible(t.alias.Symbol(), w.at)) {
		sym := t.alias.Symbol()
		args := w.list(t.alias.TypeArguments(), false)
		if isReservedMemberName(sym.Name()) && sym.Flags()&ast.SymbolFlagsClass == 0 {
			return reference("", w.angled(args))
		}
		if len(args) == 1 && sym == c.globalArrayType.symbol {
			return leveled(args[0].in(ast.TypePrecedencePostfix)+"[]", ast.TypePrecedencePostfix)
		}
		return w.symbolType(sym, ast.SymbolFlagsType, w.angled(args))
	}
	if t.objectFlags&ObjectFlagsReference != 0 {
		if c.isArrayOrTupleType(t) {
			return w.visit(t, 1)
		}
		if t.AsTypeReference().node != nil {
			return w.visit(t, 2)
		}
		return w.referenceText(t)
	}
	if t.flags&TypeFlagsTypeParameter != 0 || t.objectFlags&ObjectFlagsClassOrInterface != 0 {
		if t.flags&TypeFlagsTypeParameter != 0 && core.Some(w.infers, func(i *Type) bool { return i == t }) {
			w.length += len(ast.SymbolName(t.symbol)) + 6
			constraint := c.getConstraintOfTypeParameter(t)
			text := "infer " + ast.SymbolName(t.symbol)
			if constraint != nil {
				inferred := c.getInferredTypeParameterConstraint(t, true)
				if !(inferred != nil && c.isTypeIdenticalTo(constraint, inferred)) {
					w.length += 9
					return leveled(text+" extends "+w.typeText(constraint).text, ast.TypePrecedenceFunction)
				}
			}
			return leveled(text, ast.TypePrecedenceTypeOperator)
		}
		if t.symbol != nil {
			return w.symbolType(t.symbol, ast.SymbolFlagsType, "")
		}
		if (t == c.markerSuperTypeForCheck || t == c.markerSubTypeForCheck) && c.varianceTypeParameter != nil && c.varianceTypeParameter.symbol != nil {
			return plain(core.IfElse(t == c.markerSubTypeForCheck, "sub-", "super-") + ast.SymbolName(c.varianceTypeParameter.symbol))
		}
		return plain("?")
	}
	if t.flags&TypeFlagsUnion != 0 && t.AsUnionType().origin != nil {
		t = t.AsUnionType().origin
	}
	if t.flags&(TypeFlagsUnion|TypeFlagsIntersection) != 0 {
		isUnion := t.flags&TypeFlagsUnion != 0
		var types []*Type
		if isUnion {
			types = c.formatUnionTypes(t.AsUnionType().types, false)
		} else {
			types = t.AsIntersectionType().types
		}
		if len(types) == 1 {
			return w.typeText(types[0])
		}
		parts := core.Map(w.list(types, true), func(s *said) string { return s.in(ast.TypePrecedenceTypeOperator) })
		if isUnion {
			return leveled(strings.Join(parts, " | "), ast.TypePrecedenceUnion)
		}
		return leveled(strings.Join(parts, " & "), ast.TypePrecedenceIntersection)
	}
	if t.objectFlags&(ObjectFlagsAnonymous|ObjectFlagsMapped) != 0 {
		return w.anonymousText(t)
	}
	if t.flags&TypeFlagsIndex != 0 {
		w.length += 6
		return leveled("keyof "+w.typeText(t.Target()).in(ast.TypePrecedenceTypeOperator), ast.TypePrecedenceTypeOperator)
	}
	if t.flags&TypeFlagsTemplateLiteral != 0 {
		texts := t.AsTemplateLiteralType().texts
		text := "`" + escapeText(texts[0], '`')
		for i, part := range t.AsTemplateLiteralType().types {
			text += "${" + w.typeText(part).text + "}" + escapeText(texts[i+1], '`')
		}
		return w.word(text+"`", 2)
	}
	if t.flags&TypeFlagsStringMapping != 0 {
		inner := w.typeText(t.Target()).text
		return w.symbolType(t.AsStringMappingType().symbol, ast.SymbolFlagsType, "<"+inner+">")
	}
	if t.flags&TypeFlagsIndexedAccess != 0 {
		object := w.typeText(t.AsIndexedAccessType().objectType).in(ast.TypePrecedencePostfix)
		index := w.typeText(t.AsIndexedAccessType().indexType).text
		w.length += 2
		return leveled(object+"["+index+"]", ast.TypePrecedencePostfix)
	}
	if t.flags&TypeFlagsConditional != 0 {
		return w.visit(t, 3)
	}
	if t.flags&TypeFlagsSubstitution != 0 {
		inner := w.typeText(t.AsSubstitutionType().baseType)
		if c.isNoInferType(t) {
			if s := c.getGlobalTypeAliasSymbol("NoInfer", 1, false); s != nil {
				return w.symbolType(s, ast.SymbolFlagsType, "<"+inner.text+">")
			}
		}
		return inner
	}
	return plain("?")
}

func (w *wording) angled(args []*said) string {
	if len(args) == 0 {
		return ""
	}
	return "<" + strings.Join(core.Map(args, func(s *said) string { return s.text }), ", ") + ">"
}

func (w *wording) arguments(types []*Type) string { return w.angled(w.list(types, false)) }

func (w *wording) more(count int) *said {
	return plain("... " + shim.Number(count) + " more ...")
}

func (w *wording) list(types []*Type, isBare bool) []*said {
	var result []*said
	if len(types) == 0 {
		return result
	}
	if w.tooLong() {
		if !isBare {
			return append(result, plain("..."))
		} else if len(types) > 2 {
			return append(result, w.typeText(types[0]), w.more(len(types)-2), w.typeText(types[len(types)-1]))
		}
	}
	var shown []*Type
	for i, t := range types {
		if w.tooLong() && i+3 < len(types)-1 {
			result = append(result, w.more(len(types)-i-1), w.typeText(types[len(types)-1]))
			break
		}
		w.length += 2
		result = append(result, w.typeText(t))
		shown = append(shown, t)
	}
	if w.flags&nodebuilder.FlagsUseFullyQualifiedType == 0 {
		flags := w.flags
		w.flags |= nodebuilder.FlagsUseFullyQualifiedType
		names := make([]string, len(shown))
		for i := range shown {
			names[i] = result[i].name
			if strings.Contains(names[i], ".") || strings.Contains(names[i], "(") {
				names[i] = ""
			}
		}
		for i, t := range shown {
			if names[i] == "" {
				continue
			}
			for j, other := range shown {
				if names[j] == names[i] && t != other && (t.symbol == nil || t.symbol != other.symbol) && (t.alias == nil || other.alias == nil || t.alias.Symbol() != other.alias.Symbol()) {
					result[i] = w.typeText(t)
					break
				}
			}
		}
		w.flags = flags
	}
	return result
}

// visit writes a type that can have itself inside.
func (w *wording) visit(t *Type, how int) *said {
	if w.tooLong() {
		return w.elided()
	}
	c := w.c
	id := t.id
	isList := c.isArrayOrTupleType(t)
	if isList {
		id = c.createTypeReference(t.Target(), c.getTypeArguments(t)).id
	}
	if w.visited[id] {
		return w.elided()
	}
	key := ""
	if t.objectFlags&ObjectFlagsReference != 0 && t.AsTypeReference().node != nil {
		key = "n" + shim.Number(int(ast.GetNodeId(t.AsTypeReference().node)))
	} else if t.flags&TypeFlagsConditional != 0 {
		key = "n" + shim.Number(int(ast.GetNodeId(t.AsConditionalType().root.node.AsNode())))
	} else if !isList && t.symbol != nil {
		isConstructor := t.objectFlags&ObjectFlagsAnonymous != 0 && t.symbol.Flags()&ast.SymbolFlagsClass != 0
		key = core.IfElse(isConstructor, "c", "s") + shim.Number(int(ast.GetSymbolId(t.symbol)))
	}
	depth := 0
	if key != "" {
		depth = w.depths[key]
		if depth > 10 {
			return w.elided()
		}
		w.depths[key] = depth + 1
	}
	w.visited[id] = true
	var result *said
	switch how {
	case 1:
		result = w.listText(t)
	case 2:
		result = w.referenceText(t)
	case 3:
		result = w.conditionalText(t)
	case 4:
		result = w.typeText(t)
	default:
		result = w.objectText(t)
	}
	w.visited[id] = false
	if key != "" {
		w.depths[key] = depth
	}
	return result
}

func (w *wording) listText(t *Type) *said {
	c := w.c
	args := c.getTypeArguments(t)
	target := t.Target()
	if target == c.globalArrayType || target == c.globalReadonlyArrayType {
		isArray := target == c.globalArrayType
		element := w.typeText(args[0])
		if w.flags&nodebuilder.FlagsWriteArrayAsGenericType != 0 {
			return reference(core.IfElse(isArray, "Array", "ReadonlyArray"), "<"+element.text+">")
		}
		text := element.in(ast.TypePrecedencePostfix) + "[]"
		if isArray {
			return leveled(text, ast.TypePrecedencePostfix)
		}
		return leveled("readonly "+text, ast.TypePrecedenceTypeOperator)
	}
	infos := target.AsTupleType().elementInfos
	var items []*Type
	for i := 0; i < c.getTypeReferenceArity(t) && i < len(args); i++ {
		items = append(items, c.removeMissingType(args[i], i < len(infos) && infos[i].flags&ElementFlagsOptional != 0))
	}
	var parts []string
	for i, item := range w.list(items, false) {
		flags := infos[i].flags
		text := item.text
		if flags&ElementFlagsRest != 0 {
			text = item.in(ast.TypePrecedencePostfix) + "[]"
		}
		if infos[i].labeledDeclaration != nil {
			label := c.getTupleElementLabel(infos[i], nil, i)
			text = label + core.IfElse(flags&ElementFlagsOptional != 0, "?: ", ": ") + text
		} else if flags&ElementFlagsOptional != 0 {
			text = item.in(ast.TypePrecedencePostfix) + "?"
		}
		parts = append(parts, core.IfElse(flags&ElementFlagsVariable != 0, "...", "")+text)
	}
	text := "[" + strings.Join(parts, ", ") + "]"
	if target.AsTupleType().readonly {
		return leveled("readonly "+text, ast.TypePrecedenceTypeOperator)
	}
	return plain(text)
}

func (w *wording) ownerOf(typeParameter *Type) *ast.Symbol {
	declaration := ast.GetDeclarationOfKind(typeParameter.symbol, ast.KindTypeParameter)
	if declaration == nil || declaration.Parent == nil {
		return nil
	}
	return w.c.getSymbolOfNode(declaration.Parent)
}

func (w *wording) joined(root *said, ref *said) *said {
	if root == nil {
		return ref
	}
	return reference(root.name+"."+ref.name, ref.args)
}

func (w *wording) referenceText(t *Type) *said {
	c := w.c
	args := c.getTypeArguments(t)
	outer := t.Target().AsInterfaceType().OuterTypeParameters()
	flags := w.flags
	var result *said
	i := 0
	for i < len(outer) {
		start := i
		parent := w.ownerOf(outer[i])
		i++
		for i < len(outer) && w.ownerOf(outer[i]) == parent {
			i++
		}
		same := true
		for j := start; j < i; j++ {
			same = same && outer[j] == args[j]
		}
		if !same && parent != nil {
			inner := w.arguments(args[start:i])
			w.flags |= nodebuilder.FlagsForbidIndexedAccessSymbolReferences
			result = w.joined(result, w.symbolType(parent, ast.SymbolFlagsType, inner))
			w.flags = flags
		}
	}
	text := ""
	if len(args) > 0 {
		params := t.Target().AsInterfaceType().TypeParameters()
		count := min(len(params), len(args))
		if c.isReferenceToType(t, c.getGlobalIterableType()) || c.isReferenceToType(t, c.getGlobalIterableIteratorType()) || c.isReferenceToType(t, c.getGlobalAsyncIterableType()) || c.isReferenceToType(t, c.getGlobalAsyncIterableIteratorType()) {
			node := t.AsTypeReference().node
			if node == nil || !ast.IsTypeReferenceNode(node) || len(node.TypeArguments()) < count {
				for count > 0 {
					defaultType := c.getDefaultFromTypeParameter(params[count-1])
					if defaultType == nil || !c.isTypeIdenticalTo(args[count-1], defaultType) {
						break
					}
					count--
				}
			}
		}
		if i < count {
			text = w.arguments(args[i:count])
		}
	}
	w.flags |= nodebuilder.FlagsForbidIndexedAccessSymbolReferences
	last := w.symbolType(t.symbol, ast.SymbolFlagsType, text)
	w.flags = flags
	return w.joined(result, last)
}

func (w *wording) branchText(t *Type) string {
	if t.flags&TypeFlagsUnion != 0 {
		if w.visited[t.id] {
			return w.elided().text
		}
		return w.visit(t, 4).text
	}
	return w.typeText(t).text
}

func (w *wording) conditionalText(t *Type) *said {
	if w.tooLong() {
		return w.elided()
	}
	d := t.AsConditionalType()
	check := w.typeText(d.checkType).in(ast.TypePrecedenceUnion)
	w.length += 15
	infers := w.infers
	w.infers = d.root.inferTypeParameters
	extends := w.typeText(d.extendsType).in(ast.TypePrecedenceFunction)
	w.infers = infers
	yes := w.branchText(w.c.getTrueTypeFromConditionalType(t))
	no := w.branchText(w.c.getFalseTypeFromConditionalType(t))
	return leveled(check+" extends "+extends+" ? "+yes+" : "+no, ast.TypePrecedenceConditional)
}

func (w *wording) isTypeofFunction(symbol *ast.Symbol, id TypeId) bool {
	isStatic := symbol.Flags()&ast.SymbolFlagsMethod != 0 && scanner.IsIdentifierText(symbol.Name(), core.LanguageVariantStandard) && core.Some(symbol.Declarations(), func(declaration *ast.Node) bool {
		return ast.IsStatic(declaration) && !w.c.isLateBindableIndexSignature(ast.GetNameOfDeclaration(declaration))
	})
	isOuter := false
	if symbol.Flags()&ast.SymbolFlagsFunction != 0 {
		isOuter = symbol.Parent() != nil || core.Some(symbol.Declarations(), func(declaration *ast.Node) bool {
			return declaration.Parent.Kind == ast.KindSourceFile || declaration.Parent.Kind == ast.KindModuleBlock
		})
	}
	return (isStatic || isOuter) && (w.flags&nodebuilder.FlagsUseTypeOfFunction != 0 || w.visited[id]) &&
		(w.flags&nodebuilder.FlagsUseStructuralFallback == 0 || w.c.IsValueSymbolAccessible(symbol, w.at))
}

func (w *wording) anonymousText(t *Type) *said {
	c := w.c
	symbol := t.symbol
	if symbol == nil {
		return w.objectText(t)
	}
	if t.objectFlags&ObjectFlagsInstantiationExpressionType != 0 {
		return w.visit(t, 0)
	}
	meaning := ast.SymbolFlagsValue
	if isClassInstanceSide(c, t) {
		meaning = ast.SymbolFlagsType
	}
	if symbol.Flags()&ast.SymbolFlagsClass != 0 && c.getBaseTypeVariableOfClass(symbol) == nil && w.flags&nodebuilder.FlagsWriteClassExpressionAsTypeLiteral == 0 ||
		symbol.Flags()&(ast.SymbolFlagsEnum|ast.SymbolFlagsValueModule) != 0 || w.isTypeofFunction(symbol, t.id) {
		return w.symbolType(symbol, meaning, "")
	}
	if w.visited[t.id] {
		if alias := getTypeAliasForTypeLiteral(c, t); alias != nil {
			return w.symbolType(alias, ast.SymbolFlagsType, "")
		}
		return w.elided()
	}
	return w.visit(t, 0)
}

func (w *wording) objectText(t *Type) *said {
	c := w.c
	if c.isGenericMappedType(t) || (t.objectFlags&ObjectFlagsMapped != 0 && t.AsMappedType().containsError) {
		return w.mappedText(t)
	}
	resolved := c.resolveStructuredTypeMembers(t)
	calls := resolved.CallSignatures()
	news := resolved.ConstructSignatures()
	properties := resolved.getProperties()
	infos := resolved.getIndexInfos()
	if len(properties) == 0 && len(infos) == 0 {
		if len(calls) == 0 && len(news) == 0 {
			return w.word("{}", 2)
		}
		if len(calls) == 1 && len(news) == 0 {
			return leveled(w.signatureText(calls[0], " => "), ast.TypePrecedenceFunction)
		}
		if len(news) == 1 && len(calls) == 0 {
			return leveled(core.IfElse(news[0].flags&SignatureFlagsAbstract != 0, "abstract new ", "new ")+w.signatureText(news[0], " => "), ast.TypePrecedenceFunction)
		}
	}
	var abstract []*Type
	for _, s := range news {
		if s.flags&SignatureFlagsAbstract != 0 {
			abstract = append(abstract, c.getOrCreateTypeFromSignature(s))
		}
	}
	if len(abstract) > 0 {
		return w.typeText(c.getIntersectionType(abstract))
	}
	flags := w.flags
	w.flags |= nodebuilder.FlagsInObjectTypeLiteral
	parts := w.members(t, calls, news, infos, properties)
	w.flags = flags
	w.length += 2
	if len(parts) == 0 {
		return plain("{}")
	}
	return plain("{ " + strings.Join(parts, " ") + " }")
}

func (w *wording) members(t *Type, calls []*Signature, news []*Signature, infos []*IndexInfo, properties []*ast.Symbol) []string {
	var parts []string
	if w.tooLong() {
		return append(parts, "...;")
	}
	for _, s := range calls {
		parts = append(parts, w.signatureText(s, ": ")+";")
	}
	for _, s := range news {
		parts = append(parts, "new "+w.signatureText(s, ": ")+";")
	}
	for _, info := range infos {
		name := getNameFromIndexInfo(info)
		key := w.typeText(info.keyType).text
		value := ""
		if t.objectFlags&ObjectFlagsReverseMapped != 0 {
			value = w.elided().text
		} else {
			value = w.typeText(info.valueType).text
		}
		w.length += len(name) + 4
		if info.isReadonly {
			w.length += 9
		}
		parts = append(parts, core.IfElse(info.isReadonly, "readonly [", "[")+name+": "+key+"]: "+value+";")
	}
	for i, p := range properties {
		if w.tooLong() && i+3 < len(properties)-1 {
			parts = append(parts, w.more(len(properties)-i-1).text+";")
			return w.property(properties[len(properties)-1], parts)
		}
		parts = w.property(p, parts)
	}
	return parts
}

func (w *wording) isPlaceholder(p *ast.Symbol) bool {
	if p.CheckFlags()&ast.CheckFlagsReverseMapped == 0 {
		return false
	}
	if core.Some(w.mapped, func(m *ast.Symbol) bool { return m == p }) {
		return true
	}
	links := &w.c.ReverseMappedSymbolLinks
	if len(w.mapped) > 0 {
		last := w.mapped[len(w.mapped)-1]
		if links.Has(last) {
			t := links.TryGet(last).propertyType
			if t != nil && t.objectFlags&ObjectFlagsAnonymous == 0 {
				return true
			}
		}
	}
	return len(w.mapped) >= 3
}

func (w *wording) property(p *ast.Symbol, parts []string) []string {
	c := w.c
	hidden := w.isPlaceholder(p)
	t := c.anyType
	if !hidden {
		t = c.getNonMissingTypeOfSymbol(p)
	}
	at := w.at
	if p.ValueDeclaration() != nil {
		w.at = p.ValueDeclaration()
	} else if len(p.Declarations()) > 0 {
		w.at = p.Declarations()[0]
	}
	name := w.propertyName(p, at)
	w.at = at
	w.length += len(ast.SymbolName(p)) + 1
	if p.Flags()&ast.SymbolFlagsAccessor != 0 {
		writeType := c.getWriteTypeOfSymbol(p)
		if !c.isErrorType(t) && !c.isErrorType(writeType) {
			inClass := p.Parent() != nil && p.Parent().Flags()&ast.SymbolFlagsClass != 0
			if t != writeType || inClass && ast.GetDeclarationOfKind(p, ast.KindPropertyDeclaration) == nil {
				mapper := c.valueSymbolLinks.Get(p).mapper
				if d := ast.GetDeclarationOfKind(p, ast.KindGetAccessor); d != nil {
					s := c.getSignatureFromDeclaration(d)
					if mapper != nil {
						s = c.instantiateSignature(s, mapper)
					}
					parts = append(parts, "get "+name+w.signatureText(s, ": ")+";")
				}
				if d := ast.GetDeclarationOfKind(p, ast.KindSetAccessor); d != nil {
					s := c.getSignatureFromDeclaration(d)
					if mapper != nil {
						s = c.instantiateSignature(s, mapper)
					}
					parts = append(parts, "set "+name+w.signatureText(s, "")+";")
				}
				return parts
			}
		}
	}
	isOptional := p.Flags()&ast.SymbolFlagsOptional != 0
	mark := core.IfElse(isOptional, "?", "")
	if p.Flags()&(ast.SymbolFlagsFunction|ast.SymbolFlagsMethod) != 0 && len(c.getPropertiesOfObjectType(t)) == 0 && !c.isReadonlySymbol(p) {
		signatures := c.getSignaturesOfType(c.filterType(t, func(t *Type) bool { return t.flags&TypeFlagsUndefined == 0 }), SignatureKindCall)
		for _, s := range signatures {
			parts = append(parts, name+mark+w.signatureText(s, ": ")+";")
		}
		if len(signatures) != 0 || !isOptional {
			return parts
		}
	}
	text := ""
	if hidden {
		text = w.elided().text
	} else {
		isMapped := p.CheckFlags()&ast.CheckFlagsReverseMapped != 0
		if isMapped {
			w.mapped = append(w.mapped, p)
		}
		text = w.declaredText(p.ValueDeclaration(), t, p)
		if isMapped {
			w.mapped = w.mapped[:len(w.mapped)-1]
		}
	}
	front := ""
	if c.isReadonlySymbol(p) {
		front = "readonly "
		w.length += 9
	}
	return append(parts, front+name+mark+": "+text+";")
}

func (w *wording) declaredText(declaration *ast.Node, t *Type, symbol *ast.Symbol) string {
	if declaration == nil && len(symbol.Declarations()) > 0 {
		declaration = symbol.Declarations()[0]
	}
	if declaration != nil && ast.IsParameterDeclaration(declaration) && w.c.requiresAddingImplicitUndefined(declaration, symbol, w.at) {
		t = w.c.getOptionalType(t, false)
	}
	flags := w.flags
	if t.flags&TypeFlagsUniqueESSymbol != 0 && t.symbol == symbol && w.at == nil {
		w.flags |= nodebuilder.FlagsAllowUniqueESSymbolType
	}
	text := w.typeText(t).text
	w.flags = flags
	return text
}

func (w *wording) mappedText(t *Type) *said {
	c := w.c
	mapped := t.AsMappedType()
	declaration := mapped.declaration
	constraint := ""
	if c.isMappedTypeWithKeyofConstraintDeclaration(t) {
		constraint = "keyof " + w.typeText(c.getModifiersTypeFromMappedType(t)).in(ast.TypePrecedenceTypeOperator)
	} else {
		constraint = w.typeText(c.getConstraintTypeFromMappedType(t)).text
	}
	text := "{ "
	if declaration.ReadonlyToken != nil {
		text += core.IfElse(declaration.ReadonlyToken.Kind == ast.KindMinusToken, "-readonly ", core.IfElse(declaration.ReadonlyToken.Kind == ast.KindPlusToken, "+readonly ", "readonly "))
	}
	text += "[" + ast.SymbolName(c.getTypeParameterFromMappedType(t).symbol) + " in " + constraint
	if declaration.NameType != nil {
		text += " as " + w.typeText(c.getNameTypeFromMappedType(t)).text
	}
	text += "]"
	if declaration.QuestionToken != nil {
		text += core.IfElse(declaration.QuestionToken.Kind == ast.KindMinusToken, "-?", core.IfElse(declaration.QuestionToken.Kind == ast.KindPlusToken, "+?", "?"))
	}
	text += ": " + w.typeText(c.removeMissingType(c.getTemplateTypeFromMappedType(t), getMappedTypeModifiers(t)&MappedTypeModifiersIncludeOptional != 0)).text + "; }"
	return w.word(text, 10)
}

// ---- Signatures

func (w *wording) typeParameterText(t *Type) string {
	c := w.c
	flags := w.flags
	constraint := c.getConstraintOfTypeParameter(t)
	text := ""
	if constraint != nil {
		text = " extends " + w.typeText(constraint).text
	}
	w.flags &^= nodebuilder.FlagsWriteTypeParametersInQualifiedName
	modifiers := c.getTypeParameterModifiers(t)
	front := core.IfElse(modifiers&ast.ModifierFlagsConst != 0, "const ", "") + core.IfElse(modifiers&ast.ModifierFlagsIn != 0, "in ", "") + core.IfElse(modifiers&ast.ModifierFlagsOut != 0, "out ", "")
	front += w.entityText(w.chainOf(t.symbol, ast.SymbolFlagsType, false))
	if d := c.getDefaultFromTypeParameter(t); d != nil {
		text += " = " + w.typeText(d).text
	}
	w.flags = flags
	return front + text
}

func (w *wording) signatureText(s *Signature, between string) string {
	c := w.c
	expanded := c.getExpandedParameters(s, true)[0]
	w.length += 3
	text := ""
	if w.flags&nodebuilder.FlagsWriteTypeArgumentsOfSignature != 0 && s.target != nil && s.mapper != nil && len(s.target.TypeParameters()) != 0 {
		text = "<" + strings.Join(core.Map(s.target.TypeParameters(), func(p *Type) string { return w.typeText(c.instantiateType(p, s.mapper)).text }), ", ") + ">"
	} else if len(s.TypeParameters()) != 0 {
		text = "<" + strings.Join(core.Map(s.TypeParameters(), func(p *Type) string { return w.typeParameterText(p) }), ", ") + ">"
	}
	flags := w.flags
	w.flags &^= nodebuilder.FlagsSuppressAnyReturnType
	for i, p := range expanded {
		if i != len(expanded)-1 && p.CheckFlags()&ast.CheckFlagsRestParameter != 0 {
			expanded = s.parameters
			break
		}
	}
	var parts []string
	if s.ThisParameter() != nil && w.flags&nodebuilder.FlagsOmitThisParameter == 0 {
		parts = append(parts, w.parameterText(s.ThisParameter()))
	}
	for _, p := range expanded {
		parts = append(parts, w.parameterText(p))
	}
	w.flags = flags
	text += "(" + strings.Join(parts, ", ") + ")"
	if between == "" {
		return text
	}
	return text + between + w.returnText(s)
}

func (w *wording) returnText(s *Signature) string {
	if predicate := w.c.getTypePredicateOfSignature(s); predicate != nil {
		return w.predicateText(predicate)
	}
	return w.typeText(w.c.getReturnTypeOfSignature(s)).text
}

func (w *wording) predicateText(p *TypePredicate) string {
	text := ""
	if p.kind == TypePredicateKindAssertsIdentifier || p.kind == TypePredicateKindAssertsThis {
		text = "asserts "
	}
	if p.kind == TypePredicateKindIdentifier || p.kind == TypePredicateKindAssertsIdentifier {
		text += p.parameterName
	} else {
		text += "this"
	}
	if p.t != nil {
		text += " is " + w.typeText(p.t).text
	}
	return text
}

func (w *wording) parameterText(p *ast.Symbol) string {
	declaration := getEffectiveParameterDeclaration(p)
	text := w.declaredText(declaration, w.c.getTypeOfSymbol(p), p)
	name := ast.SymbolName(p)
	isRest := p.CheckFlags()&ast.CheckFlagsRestParameter != 0
	isOptional := p.CheckFlags()&ast.CheckFlagsOptionalParameter != 0
	if declaration != nil {
		isRest = isRest || isRestParameter(declaration)
		isOptional = isOptional || w.c.isOptionalParameter(declaration)
		if n := declaration.Name(); n != nil {
			name = bindingText(n)
		}
	}
	w.length += len(p.Name()) + 3
	return core.IfElse(isRest, "...", "") + name + core.IfElse(isOptional, "?: ", ": ") + text
}

func bindingText(name *ast.Node) string {
	if !ast.IsBindingPattern(name) {
		return scanner.DeclarationNameToString(name)
	}
	var parts []string
	for _, e := range name.Elements() {
		text := ""
		if e.Name() != nil {
			element := e.AsBindingElement()
			if element.DotDotDotToken != nil {
				text = "..."
			}
			if element.PropertyName != nil {
				text += scanner.DeclarationNameToString(element.PropertyName) + ": "
			}
			text += bindingText(e.Name())
		}
		parts = append(parts, text)
	}
	inside := strings.Join(parts, ", ")
	if name.Kind == ast.KindArrayBindingPattern {
		return "[" + inside + "]"
	}
	if inside == "" {
		return "{}"
	}
	return "{ " + inside + " }"
}

func getEffectiveParameterDeclaration(symbol *ast.Symbol) *ast.Node {
	return ast.GetDeclarationOfKind(symbol, ast.KindParameter)
}

// ---- Names

func (w *wording) nameTypeOf(symbol *ast.Symbol) *Type {
	if !w.c.valueSymbolLinks.Has(symbol) {
		return nil
	}
	return w.c.valueSymbolLinks.Get(symbol).getNameType()
}

func isStringNamed(c *Checker, d *ast.Node) bool {
	name := ast.GetNameOfDeclaration(d)
	if name == nil {
		return false
	}
	if ast.IsComputedPropertyName(name) {
		return c.checkExpression(name.Expression()).flags&TypeFlagsStringLike != 0
	}
	return ast.IsStringLiteral(name)
}

func isOnceQuoted(d *ast.Node) bool {
	name := ast.GetNameOfDeclaration(d)
	return name != nil && ast.IsStringLiteral(name) && name.AsStringLiteral().TokenFlags&ast.TokenFlagsSingleQuote != 0
}

func (w *wording) propertyName(p *ast.Symbol, at *ast.Node) string {
	c := w.c
	if p.ValueDeclaration() != nil {
		name := p.ValueDeclaration().Name()
		if name != nil && ast.IsPrivateIdentifier(name) {
			return name.Text()
		}
	}
	isString := len(p.Declarations()) != 0 && core.Every(p.Declarations(), func(d *ast.Node) bool { return isStringNamed(c, d) })
	isOnce := len(p.Declarations()) != 0 && core.Every(p.Declarations(), isOnceQuoted)
	name := p.Name()
	if t := w.nameTypeOf(p); t != nil {
		if t.flags&TypeFlagsEnumLiteral != 0 && at != nil {
			owner := t.symbol.Parent()
			if owner == nil {
				owner = t.symbol
			}
			if c.IsSymbolAccessibleByFlags(owner, at, ast.SymbolFlagsValue) {
				before := w.at
				w.at = at
				text := "[" + w.expressionText(t.symbol, ast.SymbolFlagsValue) + "]"
				w.at = before
				return text
			}
		}
		if t.flags&TypeFlagsStringOrNumberLiteral != 0 {
			if t.flags&TypeFlagsNumberLiteral != 0 {
				name = t.AsLiteralType().value.(jsnum.Number).String()
			} else {
				name = t.AsLiteralType().value.(string)
			}
			if strings.HasPrefix(name, "-") && !isString && jsnum.IsNumericLiteralName(name) {
				return "[" + name + "]"
			}
		} else if t.flags&TypeFlagsUniqueESSymbol != 0 {
			return "[" + w.expressionText(t.AsUniqueESSymbolType().symbol, ast.SymbolFlagsValue) + "]"
		}
	}
	if !(name == "new" && p.Flags()&ast.SymbolFlagsMethod != 0) {
		if scanner.IsIdentifierText(name, core.LanguageVariantStandard) {
			return name
		}
		if !isString && !strings.HasPrefix(name, "-") && jsnum.IsNumericLiteralName(name) {
			return name
		}
	}
	return core.IfElse(isOnce, quotedOnce(name), quoted(name))
}

func (w *wording) nameFromType(symbol *ast.Symbol) string {
	t := w.nameTypeOf(symbol)
	if t == nil {
		return ""
	}
	if t.flags&TypeFlagsStringOrNumberLiteral != 0 {
		name := ""
		if t.flags&TypeFlagsNumberLiteral != 0 {
			name = t.AsLiteralType().value.(jsnum.Number).String()
		} else {
			name = t.AsLiteralType().value.(string)
		}
		isNumber := jsnum.IsNumericLiteralName(name)
		if !isNumber && !scanner.IsIdentifierText(name, core.LanguageVariantStandard) {
			return quoted(name)
		}
		if isNumber && strings.HasPrefix(name, "-") {
			return "[" + name + "]"
		}
		return name
	}
	if t.flags&TypeFlagsUniqueESSymbol != 0 {
		return "[" + w.writtenName(t.AsUniqueESSymbolType().symbol, false) + "]"
	}
	return ""
}

func isTopOfNames(node *ast.Node) bool {
	return node.Kind == ast.KindSourceFile || ast.IsAmbientModule(node)
}

func (w *wording) writtenName(symbol *ast.Symbol, isFirst bool) string {
	declarations := symbol.Declarations()
	if symbol.Name() == ast.InternalSymbolNameDefault && w.flags&nodebuilder.FlagsUseAliasDefinedOutsideCurrentScope == 0 &&
		(!isFirst || len(declarations) == 0 || w.at != nil && ast.FindAncestor(declarations[0], isTopOfNames) != ast.FindAncestor(w.at, isTopOfNames)) {
		return "default"
	}
	if len(declarations) > 0 {
		var name *ast.Node
		for _, d := range declarations {
			name = ast.GetNameOfDeclaration(d)
			if name != nil {
				break
			}
		}
		if name != nil {
			if ast.IsComputedPropertyName(name) && symbol.CheckFlags()&ast.CheckFlagsLate == 0 {
				if t := w.nameTypeOf(symbol); t != nil && t.flags&TypeFlagsStringOrNumberLiteral != 0 {
					if text := w.nameFromType(symbol); text != "" {
						return text
					}
				}
			}
			return scanner.DeclarationNameToString(name)
		}
		d := declarations[0]
		if d.Parent != nil && d.Parent.Kind == ast.KindVariableDeclaration {
			return scanner.DeclarationNameToString(d.Parent.Name())
		}
		if ast.IsClassExpression(d) {
			return "(Anonymous class)"
		}
		if ast.IsFunctionExpression(d) || ast.IsArrowFunction(d) {
			return "(Anonymous function)"
		}
	}
	if text := w.nameFromType(symbol); text != "" {
		return text
	}
	return ast.EscapeInternalSymbolName(symbol.Name())
}

func (w *wording) chainOf(symbol *ast.Symbol, meaning ast.SymbolFlags, hasModule bool) []*ast.Symbol {
	if symbol.Flags()&ast.SymbolFlagsTypeParameter == 0 && w.chained && (w.at != nil || w.flags&nodebuilder.FlagsUseFullyQualifiedType != 0) {
		return w.chainUp(symbol, meaning, true, hasModule)
	}
	return []*ast.Symbol{symbol}
}

func isModuleSymbol(symbol *ast.Symbol) bool {
	return core.Some(symbol.Declarations(), hasNonGlobalAugmentationExternalModuleSymbol)
}

func (w *wording) chainUp(symbol *ast.Symbol, meaning ast.SymbolFlags, isEnd bool, hasModule bool) []*ast.Symbol {
	c := w.c
	chain := c.getAccessibleSymbolChain(symbol, w.at, meaning, w.flags&nodebuilder.FlagsUseOnlyExternalAliasing != 0)
	qualifier := meaning
	if len(chain) > 1 {
		qualifier = getQualifiedLeftMeaning(meaning)
	}
	if len(chain) == 0 || c.needsQualification(chain[0], w.at, qualifier) {
		root := symbol
		if len(chain) > 0 {
			root = chain[0]
		}
		for _, parent := range c.getContainersOfSymbol(root, w.at, meaning) {
			parentChain := w.chainUp(parent, getQualifiedLeftMeaning(meaning), false, hasModule)
			if len(parentChain) == 0 {
				continue
			}
			if parent.Exports() != nil {
				exported := parent.Exports().Get(ast.InternalSymbolNameExportEquals)
				if exported != nil && c.getSymbolIfSameReference(exported, symbol) != nil {
					chain = parentChain
					break
				}
			}
			if len(chain) == 0 {
				next := c.getAliasForSymbolInContainer(parent, symbol)
				if next == nil {
					next = symbol
				}
				chain = append(chain, next)
			}
			var whole []*ast.Symbol
			whole = append(whole, parentChain...)
			chain = append(whole, chain...)
			break
		}
	}
	if len(chain) > 0 {
		return chain
	}
	if isEnd || symbol.Flags()&(ast.SymbolFlagsTypeLiteral|ast.SymbolFlagsObjectLiteral) == 0 {
		if !isEnd && !hasModule && isModuleSymbol(symbol) {
			return nil
		}
		return []*ast.Symbol{symbol}
	}
	return nil
}

func (w *wording) entityText(chain []*ast.Symbol) string {
	text := ""
	for i, symbol := range chain {
		if i > 0 {
			text += "."
		}
		text += w.writtenName(symbol, i == 0)
	}
	return text
}

func (w *wording) moduleName(symbol *ast.Symbol) string {
	for _, d := range symbol.Declarations() {
		if ast.IsModuleWithStringLiteralName(d) {
			return d.Name().Text()
		}
	}
	file := ast.GetSourceFileOfModule(symbol)
	if file == nil {
		return shim.Unquoted(symbol.Name())
	}
	if w.at == nil {
		return shim.WithoutExtension(string(file.FileName()))
	}
	return shim.PathBetween(string(ast.GetSourceFileOfNode(w.at).FileName()), string(file.FileName()))
}

func (w *wording) symbolType(symbol *ast.Symbol, meaning ast.SymbolFlags, args string) *said {
	chain := w.chainOf(symbol, meaning, w.flags&nodebuilder.FlagsUseAliasDefinedOutsideCurrentScope == 0)
	isTypeof := meaning == ast.SymbolFlagsValue
	first := 0
	text := ""
	if isModuleSymbol(chain[0]) {
		name := w.moduleName(chain[0])
		w.length += len(name) + 10
		text = "import(" + quoted(name) + ")"
		first = 1
	}
	isIndexed := false
	for i := first; i < len(chain); i++ {
		s := chain[i]
		if i == 0 {
			text = w.writtenName(s, true)
			w.length += len(text) + 1
			continue
		}
		parent := chain[i-1]
		name := w.exportedName(parent, s)
		if name == "" {
			name = w.writtenName(s, false)
		}
		w.length += len(name) + 1
		isMember := false
		if w.flags&nodebuilder.FlagsForbidIndexedAccessSymbolReferences == 0 {
			if members := w.c.getMembersOfSymbol(parent); members != nil {
				found := members.Get(s.Name())
				isMember = found != nil && w.c.getSymbolIfSameReference(found, s) != nil
			}
		}
		if isMember || isIndexed {
			text += "[" + quoted(name) + "]"
			isIndexed = true
		} else if !scanner.IsIdentifierText(name, core.LanguageVariantStandard) && !strings.HasPrefix(name, "(") {
			text = "(typeof " + text + ")[" + quoted(name) + "]"
			isIndexed = true
		} else {
			text += "." + name
		}
	}
	if isIndexed {
		return leveled(text, ast.TypePrecedencePostfix)
	}
	if isTypeof {
		return leveled("typeof "+text+args, ast.TypePrecedenceTypeOperator)
	}
	return reference(text, args)
}

func (w *wording) exportedName(parent *ast.Symbol, symbol *ast.Symbol) string {
	c := w.c
	exports := c.getExportsOfSymbol(parent)
	if exports == nil {
		return ""
	}
	if symbol.Name() != ast.InternalSymbolNameExportEquals && !isLateBoundName(symbol.Name()) {
		found := exports.Get(symbol.Name())
		if found != nil && c.getSymbolIfSameReference(found, symbol) != nil {
			return symbol.Name()
		}
	}
	result := ""
	for name, found := range exports.All() {
		if result == "" && name != ast.InternalSymbolNameExportEquals && !isLateBoundName(name) && c.getSymbolIfSameReference(found, symbol) != nil {
			result = name
		}
	}
	return result
}

func (w *wording) chainArguments(chain []*ast.Symbol, index int) string {
	c := w.c
	if w.flags&nodebuilder.FlagsWriteTypeParametersInQualifiedName == 0 || index >= len(chain)-1 {
		return ""
	}
	symbol := chain[index]
	id := ast.GetSymbolId(symbol)
	if w.named[id] {
		return ""
	}
	w.named[id] = true
	target := symbol
	if symbol.Flags()&ast.SymbolFlagsAlias != 0 && !c.canGetTypeParametersOfClassOrInterface(symbol) {
		target = c.resolveAlias(symbol)
	}
	if c.canGetTypeParametersOfClassOrInterface(target) {
		next := chain[index+1]
		if next.CheckFlags()&ast.CheckFlagsInstantiated != 0 {
			mapper := c.valueSymbolLinks.Get(next).mapper
			var args []*Type
			for _, p := range c.getOuterTypeParametersOfClassOrInterface(target) {
				args = append(args, p)
			}
			for _, p := range c.getLocalTypeParametersOfClassOrInterfaceOrTypeAlias(target) {
				args = append(args, p)
			}
			if mapper != nil {
				args = core.Map(args, func(p *Type) *Type { return mapper.Map(p) })
			}
			return w.arguments(args)
		}
	}
	if symbol.Flags()&(ast.SymbolFlagsClass|ast.SymbolFlagsInterface|ast.SymbolFlagsTypeAlias) != 0 {
		params := c.getLocalTypeParametersOfClassOrInterfaceOrTypeAlias(symbol)
		if len(params) > 0 {
			return "<" + strings.Join(core.Map(params, func(p *Type) string { return w.typeParameterText(p) }), ", ") + ">"
		}
	}
	return ""
}

func (w *wording) expressionText(symbol *ast.Symbol, meaning ast.SymbolFlags) string {
	chain := w.chainOf(symbol, meaning, false)
	text := ""
	for i, s := range chain {
		args := w.chainArguments(chain, i)
		name := w.writtenName(s, i == 0)
		if (strings.HasPrefix(name, "\"") || strings.HasPrefix(name, "'")) && isModuleSymbol(s) {
			text = quoted(w.moduleName(s))
			continue
		}
		if i == 0 {
			text = name + args
		} else if scanner.IsIdentifierText(name, core.LanguageVariantStandard) || strings.HasPrefix(name, "#") {
			text += "." + name + args
		} else if strings.HasPrefix(name, "[") {
			text += name + args
		} else {
			text += "[" + name + "]" + args
		}
	}
	return text
}
