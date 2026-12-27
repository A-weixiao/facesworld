// 灰度基准表 —— 单一事实来源
//
// 为什么不用 getComputedStyle 读 common.css 的变量：
//   1. 自定义配色本身也是写在 :root 上的，读回来的是"已经上过色"的值，
//      二次计算会在旧结果上再叠一次，颜色越算越偏，极端情况下饱和度
//      归零，表现为"配色突然变回默认"。
//   2. 样式标签刚被移除时，getComputedStyle 在同一次任务里不一定立刻
//      反映新值，读到的可能是过期数据。这解释了"有时"才出问题的现象。
//   3. custom-color-early.js 在 <head> 里执行时样式表还没解析完，
//      根本读不到，只能用静态表——两处必须共用同一份数据，否则
//      首屏套色与运行期重算会得出不同结果。
//
// 数值来源：common.css 中 :root（暗色）与 [data-theme="light"] 下
// 各颜色变量的十六进制颜色，换算成 HSL 的亮度百分比（保留整数）。
//
// 维护：改 common.css 的颜色变量时，同步更新这里。

window.FW_COLOR_LUMA = {
  dark: {
    '--tab-active-bg': 14,
    '--bg-body': 6,
    '--bg-wrapper': 9,
    '--bg-content': 11,
    '--bg-sidebar': 7,
    '--bg-nav': 12,
    '--bg-card': 12,
    '--text-primary': 90,
    '--text-secondary': 78,
    '--text-muted': 60,
    '--text-link': 75,
    '--text-link-hover': 95,
    '--text-placeholder': 57,
    '--border-main': 23,
    '--border-light': 19,
    '--border-dashed': 26,
    '--border-dotted': 22,
    '--border-hover': 49,
    '--link-hover-border': 50,
    '--toggle-bg': 16,
    '--toggle-color': 83,
    '--toggle-hover-bg': 23,
    '--nav-hover-bg': 18,
    '--nav-active-bg': 23,
    '--switch-bg': 10,
    '--switch-border': 23,
    '--switch-option-active-bg': 24,
    '--switch-option-color': 47,
    '--switch-option-active-color': 88,
    '--switch-option-hover-bg': 18,
    '--modal-bg': 8,
    '--modal-border': 23,
    '--modal-text': 75,
    '--modal-title': 83,
    '--modal-btn-bg': 10,
    '--modal-btn-hover': 18,
    '--modal-btn-border': 23,
    '--modal-btn-text': 69,
    '--modal-btn-hover-text': 88,
  },
  light: {
    '--tab-active-bg': 91,
    '--bg-body': 92,
    '--bg-wrapper': 97,
    '--bg-content': 100,
    '--bg-sidebar': 86,
    '--bg-nav': 92,
    '--bg-card': 96,
    '--text-primary': 15,
    '--text-secondary': 25,
    '--text-muted': 45,
    '--text-link': 33,
    '--text-link-hover': 12,
    '--text-placeholder': 50,
    '--border-main': 81,
    '--border-light': 88,
    '--border-dashed': 83,
    '--border-dotted': 86,
    '--border-hover': 50,
    '--link-hover-border': 45,
    '--toggle-bg': 82,
    '--toggle-color': 20,
    '--toggle-hover-bg': 75,
    '--nav-hover-bg': 69,
    '--nav-active-bg': 63,
    '--switch-bg': 85,
    '--switch-border': 73,
    '--switch-option-active-bg': 72,
    '--switch-option-color': 53,
    '--switch-option-active-color': 13,
    '--switch-option-hover-bg': 78,
    '--modal-bg': 86,
    '--modal-border': 67,
    '--modal-text': 20,
    '--modal-title': 13,
    '--modal-btn-bg': 78,
    '--modal-btn-hover': 72,
    '--modal-btn-border': 67,
    '--modal-btn-text': 27,
    '--modal-btn-hover-text': 10,
  },
};
