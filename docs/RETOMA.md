# Ponto de retoma — 09/11/2026

O utilizador pediu para terminar o bloco em curso e parar até ao reset de 5h.
Não iniciar outro bloco antes de nova instrução. O plano completo continua
incompleto; a checklist não deve ser marcada como concluída.

## Estado guardado

- Trabalho na `main`; fazer commit e push após cada bloco continua autorizado.
- Último bloco: controlador interno de ativação/remoção do kit, com teste real,
  confirmação de gravação, draft vinculado/expirável, transação e replay.
- Evidência final deste bloco: 364 testes Node, 193 módulos, Chromium de ativação
  no worker com reinício real do browser, transações/entrega v2, geral/PRF e
  Settings; empacotamento e whitespace aprovados. Ver limites em VALIDATION.md.
- O código impresso não é guardado no draft, Chrome storage ou IndexedDB.
- Não há UI/rotas públicas para este controlador. O gate de escrita Drive de
  produção continua falso; nenhuma migração automática foi ativada.
- Commits anteriores: `b3b69f7` (material do kit/histórico), `abe1355` (transações
  v2), `61686c7` (wire/entrega administrativa v2). Consultar `git log -5 --oneline`
  para identificar o commit que contém este ponto de retoma.

## Próxima implementação

1. Descoberta completa e vinculada à conta de autoridade recebida v2, verificação
   independente de raiz/checkpoint e adoção sem perder cofre/fila/ramos locais.
   Preservar forks; nunca escolher pelo timestamp ou tratar leitura incompleta
   como fonte vazia.
2. Rotação/recuperação globais: nova raiz/administração, reproteção do writer,
   histórico de chaves, kit, checkpoints e limpeza retomável de sessões/biometria.
3. Onboarding e gestão públicos, incluindo a apresentação/gravação/teste do kit
   e cancelamento por documento; aplicar Impeccable quando houver alterações UI.
4. Rebase entre autorizações/épocas, retenção/GC, migração retomável, clientes
   antigos/downgrade e restantes fronteiras de falha.
5. Aceitação Google real, hardware/PRF, sites/SSO, acessibilidade e revisão
   independente. Emulação e revisão interna não fecham estas dependências.

## Ao reabrir

Ler AGENTS.md, verificar `git status`, `git log` e o estado/frescura do Graphify;
usar query focada antes de novos caminhos. A fonte de aceitação é
[IMPLEMENTATION_CHECKLIST.md](IMPLEMENTATION_CHECKLIST.md) com a evidência datada
em [VALIDATION.md](VALIDATION.md), não as caixas históricas isoladas.

Preservar as alterações auxiliares preexistentes de `graphify-out/` (caches,
backups, sidecars e ficheiros removidos). Estagiar apenas outputs canónicos e
artefactos semânticos do bloco; não fazer `git add .`. Suites visuais reescrevem
screenshots: restaurar os que não correspondem a alterações UI intencionais.
Atualizar o grafo de código e os documentos semanticamente antes do commit.
