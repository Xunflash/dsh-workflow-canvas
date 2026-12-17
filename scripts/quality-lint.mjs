import { ESLint } from 'eslint'
import { absolute, root, sourceFiles } from './quality-files.mjs'
import { unusedRule } from './quality-eslint.mjs'

const unusedLocals = process.argv.includes('--unused-locals')
const eslint = new ESLint({
  cwd: root,
  overrideConfigFile: unusedLocals ? true : absolute('scripts/quality-eslint.mjs'),
  ...(unusedLocals ? { overrideConfig: [{ files: ['**/*.{js,mjs,cjs}'], linterOptions: { noInlineConfig: true }, rules: { 'no-unused-vars': unusedRule, 'no-unreachable': 'error' } }] } : {}),
})
const files = sourceFiles(/\.[cm]?js$/)
const results = await eslint.lintFiles(files)
const errors = results.reduce((sum, result) => sum + result.errorCount + result.warningCount, 0)
if (errors) console.log(await (await eslint.loadFormatter('stylish')).format(results))
console.log(`${unusedLocals ? 'unused-locals' : 'lint'}: ${files.length} JavaScript files, ${errors} findings`)
if (unusedLocals) console.log('Coverage: ESLint lexical bindings and unreachable statements; no cross-module export or dynamic API reachability proof.')
process.exitCode = errors ? 1 : 0
