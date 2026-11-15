// 临时诊断端点：回声它实际看到的请求方法与上下文结构。
// 确认部署后立即删除。

export async function onRequest(context) {
  const req = context.request;
  return new Response(
    JSON.stringify({
      sawMethod: req.method,
      type: typeof req.method,
      keys: Object.keys(context),
      hasRequest: !!req,
      url: req.url,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } },
  );
}

export async function onRequestPost(context) {
  return new Response(JSON.stringify({ route: 'onRequestPost', method: context.request.method }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
