import globals from "globals";
import pluginJs from "@eslint/js";

export default [
  pluginJs.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.node,
        caches: "readonly",
        Request: "readonly",
        Response: "readonly",
        crypto: "readonly",
        HTMLRewriter: "readonly",
        fw: "writable",
        CodeMirror: "readonly",
        marked: "readonly",
        DOMPurify: "readonly",
        hljs: "readonly"
      }
    },
    rules: {
      "no-undef": "error",
      // 允许未使用变量，只要以 _ 开头；允许在 catch 中不使用 e
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", caughtErrors: "none" }],
      "no-console": "off",
      "no-control-regex": "off",
      // 允许空 catch 块（比如 `catch (e) {}`）
      "no-empty": ["error", { allowEmptyCatch: true }],
      // 允许不必要的转义字符（正则里的 \- \. 等）
      "no-useless-escape": "off",
      // 允许赋值后未被使用（比如先声明后赋值）
      "no-useless-assignment": "off",
      // 允许抛出错误时不带 cause
      "preserve-caught-error": "off",

      // —— 代码风格约束（防止回退到 var / 可提升为 const 的写法）——
      // var 会提升到函数作用域，容易造成 resync-username.js 那类
      // "变量在别的分支里" 的错误，一律禁止。
      "no-var": "error",
      // 声明后不再重新赋值的 let 必须写成 const。
      // 注意：只约束"从未重新赋值"的情况，需要重新赋值的仍可用 let。
      "prefer-const": ["error", { destructuring: "all" }],
      // 禁止与外部作用域同名变量（重复声明常常是复制粘贴残留）
      "no-shadow-restricted-names": "error",
      // 禁止在 case 里不加花括号声明变量
      "no-case-declarations": "error",
      // 要求 for-in 里过滤原型链属性
      "guard-for-in": "warn"
    }
  },
  {
    ignores: ["js/vendor/**", "node_modules/**", "tests/playwright-report/**", "tests/test-results/**"]
  }
];