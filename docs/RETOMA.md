# Ponto de retoma — 16/12/2026

O plano completo continua incompleto; a checklist não deve ser marcada como
concluída.

## Estado guardado

- Trabalho na `main`; commit e push após cada bloco estão autorizados.
- Último bloco: descoberta e adoção interna de autoridade v2 recebida, na mesma
  época de chaves. Contrato e limites em [AUTHORITY_ADOPTION.md](AUTHORITY_ADOPTION.md).
- Evidência: 373 testes Node, 198 módulos, Chromium com dois perfis e restantes
  suites relacionadas. Ver [VALIDATION.md](VALIDATION.md).
- Não há UI/rotas públicas para a adoção nem para o kit. O gate de escrita Drive
  de produção continua falso; nenhuma migração automática foi ativada.

## Próxima implementação

1. Rotação/recuperação globais: nova raiz/administração, reproteção do writer,
   histórico de chaves, kit, checkpoints e limpeza retomável de sessões/biometria.
   Inclui adotar uma rotação recebida, hoje recusada sem alterações.
2. Adoção num perfil novo sem cofre local (a descoberta já aceita uma raiz
   independente), incluindo obter e validar o conteúdo e inscrever o dispositivo.
3. Onboarding e gestão públicos, incluindo a apresentação/gravação/teste do kit
   e cancelamento por documento; aplicar Impeccable quando houver alterações UI.
4. Resolução de forks, rebase entre autorizações/épocas, retenção/GC, migração
   retomável, clientes antigos/downgrade e restantes fronteiras de falha.
5. Aceitação Google real, hardware/PRF, sites/SSO, acessibilidade e revisão
   independente. Emulação e revisão interna não fecham estas dependências.

## Ao reabrir

Ler AGENTS.md e verificar `git status` e `git log`. A fonte de aceitação é
[IMPLEMENTATION_CHECKLIST.md](IMPLEMENTATION_CHECKLIST.md) com a evidência datada
em [VALIDATION.md](VALIDATION.md), não as caixas históricas isoladas.
Não fazer `git add .`; estagiar apenas os ficheiros do bloco.
