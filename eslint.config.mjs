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
      "preserve-caught-error": "off"
    }
  },
  {
    ignores: ["js/vendor/**", "node_modules/**", "tests/playwright-report/**", "tests/test-results/**"]
  }
];