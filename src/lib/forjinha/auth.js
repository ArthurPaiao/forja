'use strict';
/*
 * Só quem está logado no Forja pode usar o Forjinha: isso protege a cota grátis
 * do Gemini. O app já tem a sessão do Supabase; aqui conferimos o token dela.
 * A URL e a chave publicável do Supabase são públicas (já estão no index.html).
 */

const SB_URL = process.env.SUPABASE_URL || 'https://hvlimwgmpkjfenlzyctw.supabase.co';
const SB_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_eMbWB8kzqZMWy9QY8HIuNA_wfrxbRcC';

/**
 * @param {string} authHeader valor do cabeçalho Authorization ("Bearer ...")
 * @param {Function} [fetchImpl]
 * @returns {Promise<{id: string}|null>} usuário ou null se o token não vale
 */
async function verifyUser(authHeader, fetchImpl) {
  const m = /^Bearer\s+([A-Za-z0-9._-]{20,4096})$/.exec(String(authHeader || ''));
  if (!m) return null;
  try {
    const res = await (fetchImpl || fetch)(SB_URL + '/auth/v1/user', {
      headers: { apikey: SB_KEY, Authorization: 'Bearer ' + m[1] }
    });
    if (!res.ok) return null;
    const u = await res.json();
    return u && typeof u.id === 'string' ? { id: u.id } : null;
  } catch (e) {
    return null;
  }
}

module.exports = { verifyUser };
