/** Grava um evento em rdo_historicos. Nunca receber senha, token ou segredo em `detalhes`. */
export async function registrarHistorico(client, rdo, evento, usuarioId, detalhes = {}) {
  await client.query(
    `INSERT INTO rdo_historicos (rdo_id, usuario_id, evento, detalhes)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [rdo.id, usuarioId ?? null, evento, JSON.stringify({ status: rdo.status, numero: rdo.numero ?? null, ...detalhes })]
  );
}
