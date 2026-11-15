// 临时诊断 2：直接返回，不经过 next()，对比 body 是否还在。
// 放在 functions/api/ 下，与其它端点同样受 _middleware 影响。

export async function onRequest(context) {
  const { request } = context;
  const out = {
    method: request.method,
    contentType: request.headers.get('content-type'),
    contentLength: request.headers.get('content-length'),
  };

  try {
    const txt = await request.text();
    out.textLen = txt.length;
    out.textPreview = txt.slice(0, 120);
    try {
      out.parsed = JSON.parse(txt);
    } catch (e) {
      out.parseError = String(e.message);
    }
  } catch (e) {
    out.textError = String(e.message);
  }

  return new Response(JSON.stringify(out), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
