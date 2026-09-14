import { json, getUserFromRequest } from '../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const user = await getUserFromRequest(request, env);
  return json({ user: user || null });
}