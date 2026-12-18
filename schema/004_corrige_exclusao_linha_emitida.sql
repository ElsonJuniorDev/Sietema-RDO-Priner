-- Corrige fn_bloquear_exclusao_linha_emitida (criada em 001_init.sql).
--
-- Problema: a funcao e usada nas tabelas rdo_servicos, rdo_equipes e rdo_itens_executados,
-- mas avaliava `OLD.obrigatorio` na mesma condicao que TG_TABLE_NAME. O PL/pgSQL nao faz
-- curto-circuito e resolve o campo ao avaliar a expressao; como `obrigatorio` existe somente em
-- rdo_equipes, QUALQUER DELETE em rdo_servicos ou rdo_itens_executados falhava com
-- `record "old" has no field "obrigatorio"` (SQLSTATE 42703), inclusive linhas ainda nao emitidas.
--
-- Efeito: as regras "excluir linha so se incluido_em_versao IS NULL" e "nao remover integrante
-- obrigatorio" continuam as mesmas; apenas deixam de quebrar fora de rdo_equipes.
--
-- Idempotente (CREATE OR REPLACE). Os triggers existentes continuam apontando para a funcao.

CREATE OR REPLACE FUNCTION fn_bloquear_exclusao_linha_emitida()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.incluido_em_versao IS NOT NULL THEN
    RAISE EXCEPTION 'linha ja emitida nao pode ser excluida';
  END IF;
  IF TG_TABLE_NAME = 'rdo_equipes' THEN
    IF OLD.obrigatorio = TRUE THEN
      RAISE EXCEPTION 'integrante obrigatorio do emitente nao pode ser removido';
    END IF;
  END IF;
  RETURN OLD;
END;
$$;
