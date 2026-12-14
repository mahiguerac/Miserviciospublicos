const ACCENTS_FROM = 'áéíóúüñàèìòù';
const ACCENTS_TO = 'aeiouunaeiou';

/**
 * Normaliza una cadena de búsqueda:
 * - Limpia espacios
 * - Elimina prefijos '#' (ej. '#1000' -> '1000')
 * - Convierte a minúsculas sin tildes ni diacríticos
 * - Divide en hasta 5 tokens para búsquedas multi-término en cualquier orden
 */
export function normalizeSearchQuery(raw) {
  const rawStr = String(raw ?? '').trim();
  const clean = rawStr.replace(/^#+/, '').trim();
  const folded = clean
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const tokens = folded.split(/\s+/).filter(Boolean).slice(0, 5);
  return { raw: rawStr, clean, folded, tokens };
}

/**
 * Expresión SQL nativa (sin extensiones PostgreSQL) para plegado de tildes y minúsculas.
 */
export function sqlFold(expr) {
  return `translate(lower(COALESCE(${expr}, '')), '${ACCENTS_FROM}', '${ACCENTS_TO}')`;
}

/**
 * Construye una cláusula AND con un LIKE por token sobre concat_ws(' ', ...searchableExprs).
 */
export function buildMultiTokenSearch(searchableExprs, rawQuery, startParamIdx) {
  const { clean, folded, tokens } = normalizeSearchQuery(rawQuery);
  if (!clean || tokens.length === 0) {
    return { clean: '', folded: '', tokens: [], clause: '', params: [] };
  }

  const combined = sqlFold(`concat_ws(' ', ${searchableExprs.join(', ')})`);
  const params = [];
  const tokenClauses = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const idx = startParamIdx + i;
    params.push(`%${tokens[i]}%`);
    tokenClauses.push(`${combined} LIKE $${idx}`);
  }

  return {
    clean,
    folded,
    tokens,
    clause: `(${tokenClauses.join(' AND ')})`,
    params,
  };
}
