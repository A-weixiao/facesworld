// CodeMirror 5 智能缩进线插件
(function(mod) {
  if (typeof exports == "object" && typeof module == "object") // CommonJS
    mod(require("../../lib/codemirror"));
  else if (typeof define == "function" && define.amd) // AMD
    define(["../../lib/codemirror"], mod);
  else // Plain browser env
    mod(CodeMirror);
})(function(CodeMirror) {
  "use strict";

  CodeMirror.defineOption("indentGuides", false, function(cm, val, old) {
    if (old == CodeMirror.Init) old = false;
    if (!old == !val) return;
    if (val) {
      // opaque: false 保证不破坏原有的代码高亮
      cm.addOverlay(indentGuidesOverlay, { opaque: false });
    } else {
      cm.removeOverlay(indentGuidesOverlay);
    }
  });

  function indentGuidesOverlay(options) {
    return {
      token: function(stream, state) {
        var start = stream.pos;
        // 吃掉行首的所有的空格
        stream.eatSpace();
        var end = stream.pos;
        
        // 如果确实有空格，返回 class
        if (end > start) {
          return "indent-guides";
        }
        stream.skipToEnd();
        return null;
      }
    };
  }
});