// 临时诊断：捕获 request.json() 的真实异常信息。

export async function onRequest(context) {
  const { request } = context;
  const out = { step: 'start' };

  try {
    out.contentType = request.headers.get('content-type');
    out.contentLength = request.headers.get('content-length');
    out.method = request.method;
    out.bodyUsed = request.bodyUsed;
    out.hasBody = !!request.body;

    // 1. 试 clone 后读
    try {
      const cloned = request.clone();
      const txt = await cloned.text();
      out.cloneText = txt.slice(0, 100);
      out.cloneTextLen = txt.length;
    } catch (e) {
      out.cloneError = String(e && e.message);
    }

    // 2. 直接 request.json()
    try {
      const j = await request.json();
      out.json = j;
    } catch (e) {
      out.jsonError = String(e && e.message);
      out.jsonErrorName = String(e && e.name);
    }
  } catch (e) {
    out.fatal = String(e && e.message);
  }

  return new Response(JSON.stringify(out), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
