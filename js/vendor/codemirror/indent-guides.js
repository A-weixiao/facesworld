// CodeMirror 5 智能缩进线插件 (极简版)
(function(mod) {
  if (typeof exports == "object" && typeof module == "object") // CommonJS
    mod(require("../../lib/codemirror"));
  else if (typeof define == "function" && define.amd) // AMD
    define(["../../lib/codemirror"], mod);
  else // Plain browser env
    mod(CodeMirror);
})(function(CodeMirror) {
  "use strict";

  var GUTTER_ID = "CodeMirror-indent-guides";

  CodeMirror.defineOption("indentGuides", false, function(cm, val, old) {
    if (old == CodeMirror.Init) old = false;
    if (!old == !val) return;
    if (val) {
      cm.addOverlay(indentGuidesOverlay);
    } else {
      cm.removeOverlay(indentGuidesOverlay);
    }
  });

  function indentGuidesOverlay(options) {
    return {
      token: function(stream, state) {
        if (stream.eatSpace()) {
          var ch = stream.peek();
          if (ch === " " || ch === "\t") {
            // 匹配缩进层级（这里简单以 2 个空格或 1 个 Tab 为一级）
            if (stream.column() % 2 === 0) {
              return "indent-guides";
            }
          }
        }
        stream.skipToEnd();
        return null;
      }
    };
  }
});