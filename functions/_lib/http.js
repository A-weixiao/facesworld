// 接口响应与请求工具
//
// 从 _lib/auth.js 拆出来的原因：
//   · auth.js 负责会话、密码、权限守卫（"你是谁"）
//   · 多数端点要的只是 json() / readJsonBody() / checkContentLength()
//     这类"怎么回话"的样板，却不得不 import 整个 auth.js，
//     让鉴权模块成了事实上的工具箱，依赖边界变糊。
//
// 本文件只依赖平台 Response / Request，不碰 D1、Cookie 或会话。
// auth.js 仍重导出这几个名字（向后兼容），但端点应当优先从这里取用。

export function json(obj, status, extraHeaders) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign(
      {
        'Content-Type': 'application/json; charset=utf-8',
      },
      extraHeaders || {},
    ),
  });
}

export async function readJsonBody(request) {
  try {
    return { body: await request.json() };
  } catch (e) {
    return { error: json({ error: '请求格式错误' }, 400) };
  }
}

// Content-Length 预检。超过 limitBytes 时返回 413 响应。
export function checkContentLength(request, limitBytes) {
  const cl = request.headers.get('content-length');
  if (cl && parseInt(cl, 10) > limitBytes) {
    return json({ error: '请求过大' }, 413);
  }
  return null;
}
