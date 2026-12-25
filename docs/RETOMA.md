# Ponto de retoma — 16/12/2026

O plano completo continua incompleto; a checklist não deve ser marcada como
concluída.

## Estado guardado

- Trabalho na `main`; commit e push após cada bloco estão autorizados, sem atribuição.
- Implementado e testado em emulação: rotação/recuperação globais, convergência
  v2, migração, criação e ligação de cofre, kit, forks, retenção e a interface de
  gestão. Ver [DRIVE_LIFECYCLE.md](DRIVE_LIFECYCLE.md), [GLOBAL_ROTATION.md](GLOBAL_ROTATION.md)
  e [VALIDATION.md](VALIDATION.md): 410 testes Node, 219 módulos, 27 suites Chromium; cobertura por cenário em [SCENARIO_COVERAGE.md](SCENARIO_COVERAGE.md).
- `reviewedForProduction` em `src/sync/driveRuntime.js` continua `false`. Nenhum
  utilizador alcança estas funções enquanto assim for.

## O que falta (depende de ti ou de terceiros)

1. Autorização Google real e teste com contas descartáveis (quotas, 401/403/429).
2. Revisão independente do protocolo; só depois abrir a porta de escrita.
3. PRF/autenticadores físicos, sites reais/SSO, leitor de ecrã, teclado.
4. Linhas SC/SD reconciliadas com a evidência emulada; as restantes (SC05, 08, 11, 13, 17, 18, 20, 21, 29, 31, 35, 42, 44, 46, 50 a 54, 57 e todas as AF) continuam abertas.

## Ao reabrir

Ler AGENTS.md e verificar `git status` e `git log`. Não fazer `git add .`.
