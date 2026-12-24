package checker

import (
	"slices"
	"strings"

	"github.com/microsoft/TypeScript/tsc/internal/ast"
	"github.com/microsoft/TypeScript/tsc/internal/collections"
	"github.com/microsoft/TypeScript/tsc/internal/core"
	"github.com/microsoft/TypeScript/tsc/internal/diagnostics"
	"github.com/microsoft/TypeScript/tsc/internal/module"
	"github.com/microsoft/TypeScript/tsc/internal/parser"
	"github.com/microsoft/TypeScript/tsc/internal/scanner"
	"github.com/microsoft/TypeScript/tsc/internal/shim"
	"github.com/microsoft/TypeScript/tsc/internal/tsoptions"
	"github.com/microsoft/TypeScript/tsc/internal/tspath"
)

// Project is all the files that are checked together. It stands in for the program of TypeScript,
// and knows what's needed to check: no JavaScript, no references to other projects.
type Project struct {
	options  *core.CompilerOptions
	files    []*ast.SourceFile
	byPath   map[string]*ast.SourceFile
	missing  map[string]bool
	libPath  string
	libs     map[string]bool
	metas    map[string]ast.SourceFileMetaData
	packages map[string]*jsonValue // what a package.json says, by its directory
	resolved map[string]*module.ResolvedModule
	problems map[string][]*ast.Diagnostic // what's wrong with what a file asks for
	needs    map[string][]string          // the files that a file asks for
	placed   map[string]bool
}

func NewProject(options *core.CompilerOptions, libPath string) *Project {
	return &Project{options: options, libPath: libPath, byPath: make(map[string]*ast.SourceFile), missing: make(map[string]bool),
		libs: make(map[string]bool), metas: make(map[string]ast.SourceFileMetaData), packages: make(map[string]*jsonValue),
		resolved: make(map[string]*module.ResolvedModule), problems: make(map[string][]*ast.Diagnostic), needs: make(map[string][]string), placed: make(map[string]bool)}
}

// parseAll reads files with the parser of ../ts_parser, which gives them without what's below.
func parseAll(paths []string) []*ast.SourceFile { return nil }

func (p *Project) libPathOf(name string) string {
	path := p.libPath + "/lib." + name + ".d.ts"
	if name == "" {
		path = p.libPath + "/lib.d.ts"
	}
	p.libs[path] = true
	return path
}

// LibPaths gives what comes with TypeScript itself.
func (p *Project) LibPaths() []string {
	if p.options.NoLib.IsTrue() {
		return nil
	}
	if p.options.Lib != nil {
		var out []string
		for _, name := range p.options.Lib {
			out = append(out, p.libPathOf(strings.TrimSuffix(strings.TrimPrefix(name, "lib."), ".d.ts")))
		}
		return out
	}
	target := p.options.GetEmitScriptTarget()
	switch {
	case target == core.ScriptTargetESNext:
		return []string{p.libPathOf("esnext.full")}
	case target == core.ScriptTargetES5:
		return []string{p.libPathOf("")}
	case target == core.ScriptTargetES2015:
		return []string{p.libPathOf("es6")}
	default:
		return []string{p.libPathOf("es" + shim.Number(2015+int(target)-int(core.ScriptTargetES2015)) + ".full")}
	}
}

// Load reads files and everything that they need: first what was asked for, then what that asks for
// and so on, so that many can be read at once.
func (p *Project) Load(paths []string) {
	p.loadMore(paths)
	for _, path := range paths {
		p.place(path)
	}
}

func (p *Project) loadMore(paths []string) {
	wave := p.unread(paths)
	for len(wave) > 0 {
		var next []string
		for i, file := range parseAll(wave) {
			p.byPath[wave[i]] = file
			needs := p.needsOf(wave[i], file)
			p.needs[wave[i]] = needs
			next = append(next, needs...)
		}
		wave = p.unread(next)
	}
}

func (p *Project) unread(paths []string) []string {
	var out []string
	seen := make(map[string]bool)
	for _, path := range paths {
		if !seen[path] && p.byPath[path] == nil && p.exists(path) {
			out = append(out, path)
		}
		seen[path] = true
	}
	return out
}

func (p *Project) exists(path string) bool {
	if p.byPath[path] != nil {
		return true
	}
	if !p.missing[path] {
		if shim.Exists(path) {
			return true
		}
		p.missing[path] = true
	}
	return false
}

// place puts a file after all that it needs.
func (p *Project) place(path string) {
	if p.placed[path] || p.byPath[path] == nil {
		return
	}
	p.placed[path] = true
	for _, needed := range p.needs[path] {
		p.place(needed)
	}
	p.files = append(p.files, p.byPath[path])
}

func (p *Project) needsOf(path string, file *ast.SourceFile) []string {
	var needs []string
	delete(p.problems, path)
	name := tspath.RootedFilePath(path)
	meta := p.metaOf(name)
	p.metas[path] = meta
	ast.SetExternalModuleIndicator(file, ast.GetExternalModuleIndicatorOptions(name, p.options, meta))
	if len(file.Imports()) == 0 && len(file.ModuleAugmentations) == 0 {
		parser.CollectReferences(file)
	}
	directory := name.Directory()
	asking := path
	for _, r := range file.LibReferenceDirectives {
		needs = append(needs, p.libPathOf(r.FileName))
	}
	for _, r := range file.ReferencedFiles {
		path := join(string(directory), r.FileName)
		if found := p.withExtension(path); found != "" {
			path = found
		}
		if p.exists(path) {
			needs = append(needs, path)
		} else {
			p.problems[asking] = append(p.problems[asking], ast.NewDiagnostic(file, r.TextRange, diagnostics.File_0_not_found, path))
		}
	}
	for _, r := range file.TypeReferenceDirectives {
		if found := p.typesOf(r.FileName, string(directory)); found != "" {
			needs = append(needs, found)
		} else {
			p.problems[path] = append(p.problems[path], ast.NewDiagnostic(file, r.TextRange, diagnostics.Cannot_find_type_definition_file_for_0, r.FileName))
		}
	}
	for _, i := range file.Imports() {
		if m := p.resolve(file, i.Text()); m != nil && m.Extension != tspath.ExtensionJs {
			needs = append(needs, string(m.ResolvedFileName))
		}
	}
	for _, i := range file.ModuleAugmentations {
		if i.Kind == ast.KindStringLiteral {
			if m := p.resolve(file, i.Text()); m != nil && m.Extension != tspath.ExtensionJs {
				needs = append(needs, string(m.ResolvedFileName))
			}
		}
	}
	return needs
}

// typesOf finds the types of a package that is asked for by name.
func (p *Project) typesOf(name string, from string) string {
	if tspath.PathIsRelative(name) {
		if found := p.withExtension(join(from, name)); found != "" {
			return found
		}
		return p.inPackage(join(from, name), "", false)
	}
	packageName, rest := packageAndRest(name)
	for _, directory := range parentsOf(from) {
		if found := p.inPackage(directory+"/node_modules/@types/"+module.MangleScopedPackageName(packageName), rest, false); found != "" {
			return shim.FullPath(found)
		}
		if found := p.inPackage(directory+"/node_modules/"+packageName, rest, false); found != "" {
			return shim.FullPath(found)
		}
	}
	return ""
}

// AllTypes gives the packages of `types`, or with "*" every one there is in @types.
func (p *Project) AllTypes(root string) []string {
	var out []string
	add := func(found string) {
		if found != "" {
			out = append(out, found)
		}
	}
	for _, name := range p.options.Types {
		if name != "*" {
			add(p.typesOf(name, root))
			continue
		}
		for _, directory := range parentsOf(root) {
			for _, found := range shim.ReadDirectory(directory + "/node_modules/@types") {
				if !strings.HasPrefix(found, ".") {
					add(p.typesOf(found, directory))
				}
			}
		}
	}
	return out
}

func parentsOf(directory string) []string {
	var out []string
	for directory != "" && directory != "/" {
		out = append(out, directory)
		directory = directory[:max(strings.LastIndexByte(directory, '/'), 0)]
	}
	return out
}

func join(directory string, path string) string {
	if strings.HasPrefix(path, "/") {
		return path
	}
	parts := strings.Split(directory, "/")
	for _, part := range strings.Split(path, "/") {
		switch part {
		case ".", "":
		case "..":
			if len(parts) > 1 {
				parts = parts[:len(parts)-1]
			}
		default:
			parts = append(parts, part)
		}
	}
	return strings.Join(parts, "/")
}

// ---- Finding modules --------------------------------------------------------------------------

func (p *Project) resolve(file *ast.SourceFile, name string) *module.ResolvedModule {
	from := string(file.FileName().Directory())
	key := from + "|" + name
	if m, ok := p.resolved[key]; ok {
		return m
	}
	m := p.find(from, name)
	p.resolved[key] = m
	return m
}

func (p *Project) find(from string, name string) *module.ResolvedModule {
	if tspath.PathIsRelative(name) || strings.HasPrefix(name, "/") {
		path := join(from, name)
		if !strings.HasSuffix(name, "/") && name != "." && name != ".." {
			if found := p.withExtension(path); found != "" {
				return found2(found, tsExtensionOf(name) != "", false)
			}
		}
		if found := p.inPackage(path, "", true); found != "" {
			return found2(found, false, false)
		}
		return p.untyped(path)
	}
	if p.options.Paths != nil {
		best := -1
		var targets []string
		star := ""
		for pattern, to := range p.options.Paths.Entries() {
			before, after, has := strings.Cut(pattern, "*")
			if !has && pattern == name {
				best, targets, star = 1000000, to, ""
			} else if has && len(before) > best && len(name) >= len(before)+len(after) && strings.HasPrefix(name, before) && strings.HasSuffix(name, after) {
				best, targets, star = len(before), to, name[len(before):len(name)-len(after)]
			}
		}
		for _, target := range targets {
			before, after, has := strings.Cut(target, "*")
			if has {
				target = before + star + after
			}
			path := join(string(p.options.PathsBasePath), target)
			if found := p.withExtension(path); found != "" {
				return found2(found, false, false)
			}
			if found := p.inPackage(path, "", true); found != "" {
				return found2(found, false, false)
			}
		}
	}
	if strings.HasPrefix(name, "node:") {
		return nil
	}
	packageName, rest := packageAndRest(name)
	var untyped *module.ResolvedModule
	for _, directory := range parentsOf(from) {
		if strings.HasSuffix(directory, "/node_modules") {
			continue
		}
		if found := p.inPackage(directory+"/node_modules/"+packageName, rest, true); found != "" {
			return found2(shim.FullPath(found), false, true)
		}
		if rest == "" {
			if found := p.withExtension(directory + "/node_modules/" + packageName); found != "" {
				return found2(shim.FullPath(found), false, true)
			}
		}
		if untyped == nil && p.packageOf(directory+"/node_modules/"+packageName) != nil {
			untyped = p.untyped(directory + "/node_modules/" + name)
		}
		mangled := module.MangleScopedPackageName(packageName)
		if found := p.inPackage(directory+"/node_modules/@types/"+mangled, rest, true); found != "" {
			return found2(shim.FullPath(found), false, true)
		}
		if rest == "" {
			if found := p.withExtension(directory + "/node_modules/@types/" + mangled); found != "" {
				return found2(shim.FullPath(found), false, true)
			}
		}
	}
	if untyped != nil {
		untyped.IsExternalLibraryImport = true
	}
	return untyped
}

// packageAndRest splits what's imported into the package and what's in there.
func packageAndRest(name string) (string, string) {
	at := strings.IndexByte(name, '/')
	if strings.HasPrefix(name, "@") && at >= 0 {
		if next := strings.IndexByte(name[at+1:], '/'); next >= 0 {
			at += next + 1
		} else {
			at = -1
		}
	}
	if at >= 0 {
		return name[:at], name[at+1:]
	}
	return name, ""
}

func found2(path string, withTs bool, external bool) *module.ResolvedModule {
	return &module.ResolvedModule{ResolvedFileName: tspath.RootedFilePath(path), ResolvedPath: tspath.PathKey(path),
		Extension: tspath.TryExtractTSExtension(path), ResolvedUsingTsExtension: withTs, IsExternalLibraryImport: external}
}

// untyped is a module of JavaScript, which has no types.
func (p *Project) untyped(path string) *module.ResolvedModule {
	for _, end := range []string{"", ".js", ".jsx", ".mjs", ".cjs", "/index.js"} {
		if (end != "" || strings.HasSuffix(path, "js") || strings.HasSuffix(path, ".jsx")) && shim.Exists(path+end) {
			m := found2(path+end, false, false)
			m.Extension = tspath.ExtensionJs
			return m
		}
	}
	return nil
}

func tsExtensionOf(name string) string {
	for _, end := range []string{".d.ts", ".d.mts", ".d.cts", ".ts", ".tsx", ".mts", ".cts"} {
		if strings.HasSuffix(name, end) {
			return end
		}
	}
	return ""
}

func (p *Project) has(path string) bool {
	return p.byPath[path] != nil || shim.Exists(path)
}

func (p *Project) withExtension(path string) string {
	if tsExtensionOf(path) != "" && p.has(path) {
		return path
	}
	for _, end := range []string{".ts", ".tsx", ".d.ts"} {
		if p.has(path + end) {
			return path + end
		}
	}
	for _, pair := range [][]string{{".js", ".ts", ".tsx", ".d.ts"}, {".jsx", ".tsx", ".ts", ".d.ts"}, {".mjs", ".mts", ".d.mts"}, {".cjs", ".cts", ".d.cts"}} {
		if strings.HasSuffix(path, pair[0]) {
			for _, end := range pair[1:] {
				if with := path[:len(path)-len(pair[0])] + end; p.has(with) {
					return with
				}
			}
		}
	}
	if dot := strings.LastIndexByte(path, '.'); dot > strings.LastIndexByte(path, '/') {
		if with := path[:dot] + ".d" + path[dot:] + ".ts"; p.has(with) {
			return with
		}
	}
	return ""
}

func (p *Project) packageOf(directory string) *jsonValue {
	if v, ok := p.packages[directory]; ok {
		return v
	}
	var v *jsonValue
	if path := directory + "/package.json"; shim.Exists(path) {
		v = parseJson(shim.ReadFile(path))
	}
	p.packages[directory] = v
	return v
}

func (p *Project) inPackage(directory string, rest string, index bool) string {
	pkg := p.packageOf(directory)
	if pkg != nil {
		if exports := pkg.get("exports"); exports != nil && p.options.GetResolvePackageJsonExports() {
			target := exportsTarget(exports, rest)
			if target == "" {
				return ""
			}
			return p.withExtension(join(directory, target))
		}
		if rest == "" {
			for _, field := range []string{"typings", "types", "main"} {
				if v := pkg.get(field); v != nil && v.text != "" {
					path := join(directory, v.text)
					if found := p.withExtension(path); found != "" {
						return found
					}
					if found := p.withExtension(path + "/index"); found != "" {
						return found
					}
				}
			}
		}
	}
	if rest != "" {
		directory += "/" + rest
		if found := p.withExtension(directory); found != "" {
			return found
		}
		return p.inPackage(directory, "", true)
	}
	return p.withExtension(directory + "/index")
}

func exportsTarget(exports *jsonValue, rest string) string {
	key := "."
	if rest != "" {
		key = "./" + rest
	}
	if exports.kind != '{' || len(exports.keys) > 0 && !strings.HasPrefix(exports.keys[0], ".") {
		if rest != "" {
			return ""
		}
		return conditional(exports, "")
	}
	if v := exports.get(key); v != nil {
		return conditional(v, "")
	}
	best := -1
	var target *jsonValue
	star := ""
	for i, pattern := range exports.keys {
		before, after, has := strings.Cut(pattern, "*")
		if has && len(before) > best && len(key) >= len(before)+len(after) && strings.HasPrefix(key, before) && strings.HasSuffix(key, after) {
			best, target, star = len(before), exports.items[i], key[len(before):len(key)-len(after)]
		}
	}
	if target == nil {
		return ""
	}
	return conditional(target, star)
}

func conditional(v *jsonValue, star string) string {
	switch v.kind {
	case '"':
		return strings.ReplaceAll(v.text, "*", star)
	case '[':
		for _, item := range v.items {
			if found := conditional(item, star); found != "" {
				return found
			}
		}
	case '{':
		for i, key := range v.keys {
			if key == "types" || key == "import" || key == "node" || key == "default" {
				if found := conditional(v.items[i], star); found != "" {
					return found
				}
			}
		}
	}
	return ""
}

func (p *Project) Problems() []*ast.Diagnostic {
	var out []*ast.Diagnostic
	for _, file := range p.files {
		out = append(out, p.problems[string(file.FileName())]...)
	}
	return out
}

// ---- When files change ----------------------------------------------------------------------------

// Renew takes in files that have been read again, and gives the ones that find something else now
// than they did. With look, everything is looked for again, as files have come or gone.
func (p *Project) Renew(roots []string, changed []string, files []*ast.SourceFile, look bool) []string {
	for i, path := range changed {
		if files[i] == nil {
			delete(p.byPath, path)
		} else {
			p.byPath[path] = files[i]
		}
	}
	asking := changed
	if look {
		clear(p.missing)
		clear(p.packages)
		clear(p.resolved)
		asking = nil
		for _, file := range p.files {
			asking = append(asking, string(file.FileName()))
		}
	}
	var different []string
	var next []string
	for _, path := range asking {
		file := p.byPath[path]
		if file == nil {
			continue
		}
		before := p.needs[path]
		needs := p.needsOf(path, file)
		p.needs[path] = needs
		if !slices.Equal(before, needs) {
			different = append(different, path)
		}
		next = append(next, needs...)
	}
	p.files = nil
	clear(p.placed)
	p.loadMore(next)
	p.Load(roots)
	for path := range p.byPath {
		if !p.placed[path] {
			delete(p.byPath, path)
		}
	}
	return different
}

func (p *Project) FileAt(path string) *ast.SourceFile { return p.byPath[path] }

// Reached gives the files that need one of some, and those themselves.
func (p *Project) Reached(from []string) []string {
	users := make(map[string][]string)
	for _, file := range p.files {
		path := string(file.FileName())
		for _, needed := range p.needs[path] {
			users[needed] = append(users[needed], path)
		}
	}
	seen := make(map[string]bool)
	var out []string
	add := func(path string) {
		if !seen[path] {
			seen[path] = true
			out = append(out, path)
		}
	}
	for _, path := range from {
		add(path)
	}
	for i := 0; i < len(out); i++ {
		for _, user := range users[out[i]] {
			add(user)
		}
	}
	return out
}

// IsShared says whether files that don't ask for a file have to do with it anyway.
func (p *Project) IsShared(file *ast.SourceFile) bool {
	if !ast.IsExternalModule(file) || len(file.ModuleAugmentations) > 0 {
		return true
	}
	for _, statement := range file.Statements.Nodes {
		if ast.IsAmbientModule(statement) {
			return true
		}
	}
	return false
}

// HidesBody says whether nobody can tell from outside of a function what's in it: what it gives is
// written down, or it can't give anything.
func HidesBody(node *ast.Node) bool {
	switch node.Kind {
	case ast.KindSetAccessor:
		return true
	case ast.KindConstructor:
		// A property without a type gets that from what the constructor puts there.
		for _, member := range node.Parent.Members() {
			if member.Kind == ast.KindPropertyDeclaration && member.Type() == nil && member.Initializer() == nil {
				return false
			}
		}
		return true
	case ast.KindGetAccessor, ast.KindArrowFunction, ast.KindFunctionExpression:
		return node.Type() != nil
	case ast.KindFunctionDeclaration, ast.KindMethodDeclaration:
		if node.Type() != nil {
			return true
		}
		if ast.GetFunctionFlags(node)&ast.FunctionFlagsGenerator != 0 || ast.IsObjectLiteralExpression(node.Parent) {
			return false
		}
		return !ast.ForEachReturnStatement(node.Body(), func(stmt *ast.Node) bool { return stmt.Expression() != nil })
	}
	return false
}

// SkipsChecking says whether nobody wants to hear about a file.
func (p *Project) SkipsChecking(file *ast.SourceFile) bool {
	return p.options.NoCheck.IsTrue() || p.options.SkipLibCheck.IsTrue() && file.IsDeclarationFile ||
		p.options.SkipDefaultLibCheck.IsTrue() && p.libs[string(file.FileName())]
}

// CheckFile gives what's wrong in a file, except for what comes after a comment that says not to.
func (p *Project) CheckFile(c *Checker, file *ast.SourceFile) []*ast.Diagnostic {
	if p.SkipsChecking(file) {
		return nil
	}
	bindOnce(file)
	var found []*ast.Diagnostic
	found = append(found, file.BindDiagnostics()...)
	found = append(found, c.GetDiagnostics(nil, file)...)
	if len(file.CommentDirectives) == 0 {
		return found
	}
	byLine := make(map[int]int)
	used := make([]bool, len(file.CommentDirectives))
	for i, directive := range file.CommentDirectives {
		byLine[scanner.GetECMALineOfPosition(file, directive.Loc.Pos())] = i + 1
	}
	starts := scanner.GetECMALineStarts(file)
	var kept []*ast.Diagnostic
	for _, d := range found {
		isIgnored := false
		if d.File() == file {
			for line := scanner.GetECMALineOfPosition(file, d.Pos()) - 1; line >= 0; line-- {
				if at := byLine[line]; at > 0 {
					isIgnored = true
					used[at-1] = true
					break
				}
				if !isCommentOrBlank(file.Text(), int(starts[line])) {
					break
				}
			}
		}
		if !isIgnored {
			kept = append(kept, d)
		}
	}
	for i, directive := range file.CommentDirectives {
		if !used[i] && directive.Kind == ast.CommentDirectiveKindExpectError {
			kept = append(kept, ast.NewDiagnostic(file, directive.Loc, diagnostics.Unused_ts_expect_error_directive))
		}
	}
	return kept
}

// Tidied puts errors in order, each of them once.
func Tidied(found []*ast.Diagnostic) []*ast.Diagnostic {
	slices.SortStableFunc(found, ast.CompareDiagnostics)
	var out []*ast.Diagnostic
	for _, d := range found {
		if len(out) == 0 || !ast.EqualDiagnosticsNoRelatedInfo(out[len(out)-1], d) {
			out = append(out, d)
		}
	}
	return out
}

func isCommentOrBlank(text string, at int) bool {
	for at < len(text) && (text[at] == ' ' || text[at] == '\t') {
		at++
	}
	return at == len(text) || text[at] == '\r' || text[at] == '\n' || at+1 < len(text) && text[at] == '/' && text[at+1] == '/'
}

// ---- What the checker asks ----------------------------------------------------------------------

func (p *Project) metaOf(name tspath.RootedFilePath) ast.SourceFileMetaData {
	for _, directory := range parentsOf(string(name.Directory())) {
		if pkg := p.packageOf(directory); pkg != nil {
			kind := ""
			if v := pkg.get("type"); v != nil {
				kind = v.text
			}
			meta := ast.SourceFileMetaData{PackageJsonType: kind, PackageJsonDirectory: tspath.RootedDirectoryPath(directory)}
			meta.ImpliedNodeFormat = impliedFormat(p.options, string(name), kind)
			return meta
		}
	}
	return ast.SourceFileMetaData{ImpliedNodeFormat: impliedFormat(p.options, string(name), "")}
}

func impliedFormat(options *core.CompilerOptions, name string, kind string) core.ResolutionMode {
	if strings.HasSuffix(name, ".mts") || strings.HasSuffix(name, ".mjs") {
		return core.ResolutionModeESM
	}
	if strings.HasSuffix(name, ".cts") || strings.HasSuffix(name, ".cjs") {
		return core.ResolutionModeCommonJS
	}
	m := options.GetModuleResolutionKind()
	if core.ModuleResolutionKindNode16 <= m && m <= core.ModuleResolutionKindNodeNext || strings.Contains(name, "/node_modules/") {
		if kind == "module" {
			return core.ResolutionModeESM
		}
		return core.ResolutionModeCommonJS
	}
	return core.ResolutionModeNone
}

func (p *Project) metaOfFile(file *ast.SourceFile) ast.SourceFileMetaData {
	return p.metas[string(file.FileName())]
}

func (p *Project) Options() *core.CompilerOptions { return p.options }
func (p *Project) SourceFiles() []*ast.SourceFile { return p.files }

// BindSourceFiles binds what every file can see. Whoever imports another one binds it then.
func (p *Project) BindSourceFiles() {
	for _, file := range p.files {
		if file.IsDeclarationFile || !ast.IsExternalModule(file) || len(file.ModuleAugmentations) > 0 {
			bindOnce(file)
		}
	}
}

func bindOnce(file *ast.SourceFile) {}

func (p *Project) FileExists(name tspath.RootedFilePath) bool { return p.has(string(name)) }

func (p *Project) GetSourceFileForResolvedModule(m *module.ResolvedModule) *ast.SourceFile {
	return p.byPath[string(m.ResolvedFileName)]
}

func (p *Project) GetResolvedModule(file *ast.SourceFile, name string, mode core.ResolutionMode) *module.ResolvedModule {
	return p.resolve(file, name)
}

func (p *Project) GetEmitModuleFormatOfFile(file *ast.SourceFile) core.ModuleKind {
	return ast.GetEmitModuleFormatOfFileWorker(file.FileName(), p.options, p.metaOfFile(file))
}

func (p *Project) GetImpliedNodeFormatForEmit(file *ast.SourceFile) core.ModuleKind {
	return ast.GetImpliedNodeFormatForEmitWorker(file.FileName(), p.options.GetEmitModuleKind(), p.metaOfFile(file))
}

func (p *Project) GetDefaultResolutionModeForFile(file *ast.SourceFile) core.ResolutionMode {
	if importSyntaxAffectsModuleResolution(p.options) {
		return p.GetImpliedNodeFormatForEmit(file)
	}
	return core.ResolutionModeNone
}

func (p *Project) GetEmitSyntaxForUsageLocation(file *ast.SourceFile, location *ast.Node) core.ResolutionMode {
	return emitSyntaxFor(file.FileName(), p.metaOfFile(file), location, p.options)
}

func (p *Project) GetModeForUsageLocation(file *ast.SourceFile, location *ast.Node) core.ResolutionMode {
	return modeForUsage(file.FileName(), p.metaOfFile(file), location, p.options)
}

func (p *Project) GetSourceFileMetaData(path tspath.PathKey) ast.SourceFileMetaData {
	return p.metas[string(path)]
}
func (p *Project) IsSourceFileDefaultLibrary(path tspath.PathKey) bool { return p.libs[string(path)] }
func (p *Project) GetPackagesMap() map[string]bool                     { return nil }
func (p *Project) SourceFileMayBeEmitted(file *ast.SourceFile, force bool) bool {
	return !file.IsDeclarationFile
}
func (p *Project) CommonSourceDirectory() tspath.RootedDirectoryPath { return "/" }
func (p *Project) CaseSensitivity() tspath.CaseSensitivity           { return tspath.CaseSensitive }

func (p *Project) GetProjectReferenceFromOutputDts(path tspath.PathKey) *tsoptions.SourceOutputAndProjectReference {
	return nil
}

func (p *Project) GetProjectReferenceFromSource(path tspath.PathKey) *tsoptions.SourceOutputAndProjectReference {
	return nil
}
func (p *Project) GetRedirectForResolution(file *ast.SourceFile) *tsoptions.ParsedCommandLine {
	return nil
}
func (p *Project) ContentMapperExtensionForFileName(name tspath.RootedFilePath) string { return "" }
func (p *Project) ContentMapperExtensionRewrites() []tspath.ExtensionRewrite           { return nil }

func (p *Project) GetImportHelpersImportSpecifier(path tspath.PathKey) *ast.Node { return nil }

func (p *Project) GetJSXRuntimeImportSpecifier(path tspath.PathKey) (string, *ast.Node) {
	return "", nil
}

func importSyntaxAffectsModuleResolution(options *core.CompilerOptions) bool {
	moduleResolution := options.GetModuleResolutionKind()
	return core.ModuleResolutionKindNode16 <= moduleResolution && moduleResolution <= core.ModuleResolutionKindNodeNext ||
		options.GetResolvePackageJsonExports() || options.GetResolvePackageJsonImports()
}

// The next two are getModeForUsageLocation and getEmitSyntaxForUsageLocationWorker of TypeScript.

func modeForUsage(fileName tspath.RootedFilePath, meta ast.SourceFileMetaData, usage *ast.Node, options *core.CompilerOptions) core.ResolutionMode {
	if ast.IsImportDeclaration(usage.Parent) || ast.IsExportDeclaration(usage.Parent) {
		if ast.IsExclusivelyTypeOnlyImportOrExport(usage.Parent) {
			var override core.ResolutionMode
			var ok bool
			if ast.IsImportDeclaration(usage.Parent) {
				override, ok = usage.Parent.AsImportDeclaration().Attributes.GetResolutionModeOverride(nil)
			} else {
				override, ok = usage.Parent.AsExportDeclaration().Attributes.GetResolutionModeOverride(nil)
			}
			if ok {
				return override
			}
		}
	}
	if ast.IsLiteralTypeNode(usage.Parent) && ast.IsImportTypeNode(usage.Parent.Parent) {
		if override, ok := usage.Parent.Parent.AsImportTypeNode().Attributes.GetResolutionModeOverride(nil); ok {
			return override
		}
	}
	if importSyntaxAffectsModuleResolution(options) {
		return emitSyntaxFor(fileName, meta, usage, options)
	}
	return core.ResolutionModeNone
}

func emitSyntaxFor(fileName tspath.RootedFilePath, meta ast.SourceFileMetaData, usage *ast.Node, options *core.CompilerOptions) core.ResolutionMode {
	if ast.IsRequireCall(usage.Parent, false) || ast.IsExternalModuleReference(usage.Parent) && ast.IsImportEqualsDeclaration(usage.Parent.Parent) {
		return core.ModuleKindCommonJS
	}
	fileEmitMode := ast.GetEmitModuleFormatOfFileWorker(fileName, options, meta)
	if call := ast.WalkUpParenthesizedExpressions(usage.Parent); ast.IsImportCall(call) {
		if ast.IsSourcePhaseImportCall(call) {
			return core.ModuleKindESNext
		}
		if ast.ShouldTransformImportCall(fileName, options, fileEmitMode) {
			return core.ModuleKindCommonJS
		}
		return core.ModuleKindESNext
	}
	if fileEmitMode == core.ModuleKindCommonJS {
		return core.ModuleKindCommonJS
	}
	if fileEmitMode.IsNonNodeESM() || fileEmitMode == core.ModuleKindPreserve {
		return core.ModuleKindESNext
	}
	return core.ModuleKindNone
}

// checkImportedExtension reports imports that name a TypeScript file with its extension.
func (c *Checker) checkImportedExtension(location *ast.Node, errorNode *ast.Node, from *ast.SourceFile, m *module.ResolvedModule, name string, mode core.ResolutionMode) {
	if !m.ResolvedUsingTsExtension || ast.FindAncestor(location, ast.IsEmittableImport) == nil {
		return
	}
	extension := tspath.TryExtractTSExtension(name)
	if tspath.IsDeclarationFileName(name) {
		c.error(errorNode, diagnostics.A_declaration_file_cannot_be_imported_without_import_type_Did_you_mean_to_import_an_implementation_file_0_instead,
			c.getSuggestedImportSource(name, extension, mode))
	} else if !c.compilerOptions.AllowImportingTsExtensionsFrom(from.FileName()) {
		c.error(errorNode, diagnostics.An_import_path_can_only_end_with_a_0_extension_when_allowImportingTsExtensions_is_enabled, extension)
	}
}

// ---- JSON ---------------------------------------------------------------------------------------

// A jsonValue is what a tsconfig.json or package.json says. Its kind is the first character of it.
type jsonValue struct {
	kind  byte
	text  string
	keys  []string
	items []*jsonValue
}

func (v *jsonValue) get(key string) *jsonValue {
	for i, k := range v.keys {
		if k == key {
			return v.items[i]
		}
	}
	return nil
}

type jsonReader struct {
	text string
	pos  int
	// Whether something was there that isn't JSON. It reads on as well as it can.
	isWrong bool
}

func parseJson(text string) *jsonValue {
	r := &jsonReader{text: text}
	return r.value()
}

// IsJson says whether a text is JSON, which may have comments and more commas than it needs, or nothing at all.
func IsJson(text string) bool {
	r := &jsonReader{text: text}
	if r.next() == 0 {
		return true
	}
	r.value()
	return !r.isWrong && r.next() == 0
}

func (r *jsonReader) next() byte {
	for r.pos < len(r.text) {
		c := r.text[r.pos]
		if c == '/' && r.pos+1 < len(r.text) && r.text[r.pos+1] == '/' {
			for r.pos < len(r.text) && r.text[r.pos] != '\n' {
				r.pos++
			}
			continue
		}
		if c == '/' && r.pos+1 < len(r.text) && r.text[r.pos+1] == '*' {
			r.pos += 2
			for r.pos+1 < len(r.text) && !(r.text[r.pos] == '*' && r.text[r.pos+1] == '/') {
				r.pos++
			}
			r.pos += 2
			continue
		}
		if c != ' ' && c != '\n' && c != '\t' && c != '\r' && c != ',' && c != ':' {
			return c
		}
		r.pos++
	}
	return 0
}

func (r *jsonReader) value() *jsonValue {
	c := r.next()
	v := &jsonValue{kind: c}
	switch c {
	case '{', '[':
		r.pos++
		for {
			end := r.next()
			if end == '}' || end == ']' || end == 0 {
				if end == 0 || (end == '}') != (c == '{') {
					r.isWrong = true
				}
				r.pos++
				return v
			}
			if c == '{' {
				key := r.value()
				if key.kind != '"' || r.pos >= len(r.text) || !r.isColonNext() {
					r.isWrong = true
				}
				v.keys = append(v.keys, key.text)
			}
			v.items = append(v.items, r.value())
		}
	case '"':
		r.pos++
		start := r.pos
		for r.pos < len(r.text) && r.text[r.pos] != '"' {
			if r.text[r.pos] == '\\' {
				v.text += r.text[start:r.pos]
				r.pos++
				start = r.pos
			}
			r.pos++
		}
		v.text += r.text[start:r.pos]
		if r.pos >= len(r.text) {
			r.isWrong = true
		}
		r.pos++
	default:
		start := r.pos
		for r.pos < len(r.text) {
			c := r.text[r.pos]
			if c == ',' || c == '}' || c == ']' || c == '\n' || c == ' ' || c == '\r' {
				break
			}
			r.pos++
		}
		if r.pos == start {
			r.pos++
		}
		v.text = r.text[start:r.pos]
		if v.text != "true" && v.text != "false" && v.text != "null" && c != '-' && (c < '0' || c > '9') {
			r.isWrong = true
		}
	}
	return v
}

func (r *jsonReader) isColonNext() bool {
	for i := r.pos; i < len(r.text); i++ {
		c := r.text[i]
		if c != ' ' && c != '\n' && c != '\t' && c != '\r' {
			return c == ':'
		}
	}
	return false
}

func NewOptions() *core.CompilerOptions { return &core.CompilerOptions{} }

func TextOfJson(text string) *jsonValue { return &jsonValue{kind: '"', text: text} }

func TextsOf(texts []string) *jsonValue {
	v := &jsonValue{kind: '['}
	for _, text := range texts {
		v.items = append(v.items, TextOfJson(text))
	}
	return v
}

// ---- Options --------------------------------------------------------------------------------------

func tristate(text string) core.Tristate {
	switch text {
	case "true":
		return core.TSTrue
	case "false":
		return core.TSFalse
	}
	return core.TSUnknown
}

func strings_(v *jsonValue) []string {
	out := []string{}
	for _, item := range v.items {
		out = append(out, item.text)
	}
	return out
}

func SetOption(o *core.CompilerOptions, name string, v *jsonValue) {
	on := tristate(v.text)
	word := shim.Strings_ToLower(v.text)
	switch shim.Strings_ToLower(name) {
	case "allowjs":
		o.AllowJs = on
	case "allowarbitraryextensions":
		o.AllowArbitraryExtensions = on
	case "allowimportingtsextensions":
		o.AllowImportingTsExtensions = on
	case "allowumdglobalaccess":
		o.AllowUmdGlobalAccess = on
	case "allowunreachablecode":
		o.AllowUnreachableCode = on
	case "allowunusedlabels":
		o.AllowUnusedLabels = on
	case "alwaysstrict":
		o.AlwaysStrict = on
	case "checkjs":
		o.CheckJs = on
	case "composite":
		o.Composite = on
	case "declaration":
		o.Declaration = on
	case "emitdecoratormetadata":
		o.EmitDecoratorMetadata = on
	case "erasablesyntaxonly":
		o.ErasableSyntaxOnly = on
	case "exactoptionalpropertytypes":
		o.ExactOptionalPropertyTypes = on
	case "experimentaldecorators":
		o.ExperimentalDecorators = on
	case "importhelpers":
		o.ImportHelpers = on
	case "isolatedmodules":
		o.IsolatedModules = on
	case "isolateddeclarations":
		o.IsolatedDeclarations = on
	case "jsxfactory":
		o.JsxFactory = v.text
	case "jsxfragmentfactory":
		o.JsxFragmentFactory = v.text
	case "jsximportsource":
		o.JsxImportSource = v.text
	case "reactnamespace":
		o.ReactNamespace = v.text
	case "nocheck":
		o.NoCheck = on
	case "noemit":
		o.NoEmit = on
	case "nofallthroughcasesinswitch":
		o.NoFallthroughCasesInSwitch = on
	case "noimplicitany":
		o.NoImplicitAny = on
	case "noimplicitthis":
		o.NoImplicitThis = on
	case "noimplicitreturns":
		o.NoImplicitReturns = on
	case "noimplicitoverride":
		o.NoImplicitOverride = on
	case "nolib":
		o.NoLib = on
	case "nopropertyaccessfromindexsignature":
		o.NoPropertyAccessFromIndexSignature = on
	case "nouncheckedindexedaccess":
		o.NoUncheckedIndexedAccess = on
	case "nouncheckedsideeffectimports":
		o.NoUncheckedSideEffectImports = on
	case "nounusedlocals":
		o.NoUnusedLocals = on
	case "nounusedparameters":
		o.NoUnusedParameters = on
	case "preserveconstenums":
		o.PreserveConstEnums = on
	case "resolvejsonmodule":
		o.ResolveJsonModule = on
	case "resolvepackagejsonexports":
		o.ResolvePackageJsonExports = on
	case "resolvepackagejsonimports":
		o.ResolvePackageJsonImports = on
	case "rewriterelativeimportextensions":
		o.RewriteRelativeImportExtensions = on
	case "skiplibcheck":
		o.SkipLibCheck = on
	case "skipdefaultlibcheck":
		o.SkipDefaultLibCheck = on
	case "strict":
		o.Strict = on
	case "strictbindcallapply":
		o.StrictBindCallApply = on
	case "strictbuiltiniteratorreturn":
		o.StrictBuiltinIteratorReturn = on
	case "strictfunctiontypes":
		o.StrictFunctionTypes = on
	case "strictnullchecks":
		o.StrictNullChecks = on
	case "strictpropertyinitialization":
		o.StrictPropertyInitialization = on
	case "stripinternal":
		o.StripInternal = on
	case "usedefineforclassfields":
		o.UseDefineForClassFields = on
	case "useunknownincatchvariables":
		o.UseUnknownInCatchVariables = on
	case "verbatimmodulesyntax":
		o.VerbatimModuleSyntax = on
	case "allowsyntheticdefaultimports":
		o.AllowSyntheticDefaultImports = on
	case "esmoduleinterop":
		o.ESModuleInterop = on
	case "downleveliteration":
		o.DownlevelIteration = on
	case "outfile":
		o.OutFile = tspath.RootedFilePath(v.text)
	case "outdir":
		o.OutDir = tspath.RootedDirectoryPath(v.text)
	case "lib":
		o.Lib = strings_(v)
		for i := range o.Lib {
			o.Lib[i] = shim.Strings_ToLower(o.Lib[i])
		}
	case "types":
		o.Types = strings_(v)
	case "paths":
		o.Paths = &collections.OrderedMap[string, []string]{}
		for i, pattern := range v.keys {
			o.Paths.Set(pattern, strings_(v.items[i]))
		}
	case "pathsbasepath":
		o.PathsBasePath = tspath.RootedDirectoryPath(v.text)
	case "jsx":
		switch word {
		case "preserve":
			o.Jsx = core.JsxEmitPreserve
		case "react-native":
			o.Jsx = core.JsxEmitReactNative
		case "react":
			o.Jsx = core.JsxEmitReact
		case "react-jsx":
			o.Jsx = core.JsxEmitReactJSX
		case "react-jsxdev":
			o.Jsx = core.JsxEmitReactJSXDev
		}
	case "moduledetection":
		switch word {
		case "auto":
			o.ModuleDetection = core.ModuleDetectionKindAuto
		case "legacy":
			o.ModuleDetection = core.ModuleDetectionKindLegacy
		case "force":
			o.ModuleDetection = core.ModuleDetectionKindForce
		}
	case "target":
		o.Target = targetOf(word)
	case "module":
		switch word {
		case "commonjs":
			o.Module = core.ModuleKindCommonJS
		case "amd":
			o.Module = core.ModuleKindAMD
		case "umd":
			o.Module = core.ModuleKindUMD
		case "system":
			o.Module = core.ModuleKindSystem
		case "es6", "es2015":
			o.Module = core.ModuleKindES2015
		case "es2020":
			o.Module = core.ModuleKindES2020
		case "es2022":
			o.Module = core.ModuleKindES2022
		case "esnext":
			o.Module = core.ModuleKindESNext
		case "node16":
			o.Module = core.ModuleKindNode16
		case "node18":
			o.Module = core.ModuleKindNode18
		case "node20":
			o.Module = core.ModuleKindNode20
		case "nodenext":
			o.Module = core.ModuleKindNodeNext
		case "preserve":
			o.Module = core.ModuleKindPreserve
		}
	case "moduleresolution":
		switch word {
		case "classic":
			o.ModuleResolution = core.ModuleResolutionKindClassic
		case "node", "node10":
			o.ModuleResolution = core.ModuleResolutionKindNode10
		case "node16":
			o.ModuleResolution = core.ModuleResolutionKindNode16
		case "nodenext":
			o.ModuleResolution = core.ModuleResolutionKindNodeNext
		case "bundler":
			o.ModuleResolution = core.ModuleResolutionKindBundler
		}
	}
}

func targetOf(word string) core.ScriptTarget {
	switch word {
	case "es5":
		return core.ScriptTargetES5
	case "es6", "es2015":
		return core.ScriptTargetES2015
	case "es2016":
		return core.ScriptTargetES2016
	case "es2017":
		return core.ScriptTargetES2017
	case "es2018":
		return core.ScriptTargetES2018
	case "es2019":
		return core.ScriptTargetES2019
	case "es2020":
		return core.ScriptTargetES2020
	case "es2021":
		return core.ScriptTargetES2021
	case "es2022":
		return core.ScriptTargetES2022
	case "es2023":
		return core.ScriptTargetES2023
	case "es2024":
		return core.ScriptTargetES2024
	case "es2025":
		return core.ScriptTargetES2025
	case "esnext":
		return core.ScriptTargetESNext
	}
	return core.ScriptTargetNone
}

// What the {@link Name} in the comments of a file name, by file.
var linkedNames = map[*ast.Node]map[string]bool{}

func (c *Checker) isReferenced(symbol *ast.Symbol) bool {
	if c.symbolReferenceLinks.Get(symbol).referenceKinds != 0 {
		return true
	}
	for _, declaration := range symbol.Declarations() {
		if linksOf(ast.GetSourceFileOfNode(declaration))[symbol.Name()] {
			return true
		}
	}
	return false
}

func linksOf(file *ast.SourceFile) map[string]bool {
	node := file.AsNode()
	names := linkedNames[node]
	if names == nil {
		names = map[string]bool{}
		for i, part := range strings.Split(file.Text(), "{@link") {
			if i == 0 {
				continue
			}
			from := 0
			for from < len(part) && part[from] >= 'a' && part[from] <= 'z' {
				from++
			}
			for from < len(part) && (part[from] == ' ' || part[from] == '\t' || part[from] == '\n' || part[from] == '\r' || part[from] == '*') {
				from++
			}
			to := from
			for to < len(part) && (part[to] == '_' || part[to] == '$' || part[to] >= '0' && part[to] <= '9' || part[to] >= 'A' && part[to] <= 'Z' || part[to] >= 'a' && part[to] <= 'z' || part[to] >= 128) {
				to++
			}
			names[part[from:to]] = true
		}
		linkedNames[node] = names
	}
	return names
}
