// POST /api/logout

import { json, getCookie, deleteSession, makeClearCookie } from '../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const token = getCookie(request, 'sid');
  if (token) await deleteSession(env, token);
  return json(
    { success: true },
    200,
    { 'Set-Cookie': makeClearCookie('sid', env) }
  );
}