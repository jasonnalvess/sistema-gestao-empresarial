# Changelog

Todas as alterações relevantes do Sistema de Gestão Empresarial são documentadas neste arquivo.

## [V3.6 consolidado] - 2026-12-01

### Consolidado (V3.6.1–V3.6.7, ambiente TESTE)

- **V3.6.1 — Contrato e Arquitetura:** contrato aprovado e documentado; invariantes de tenant, RBAC, RH, troca obrigatória e versão; escopo negativo preservado.
- **V3.6.2 — Recuperação de Senha e SMTP:** fluxo de recuperação seguro, tokens/hash/expiração/uso único, SMTP, rate limit persistido. **V3.6.2-A COMPROVADA EM INTEGRAÇÃO**: migrations/estrutura PostgreSQL comprovadas em TESTE; T1–T5 aprovados em PostgreSQL real `sistema_gestao_integracao` (2026-12-01, guarda de identidade confirmada) cobrindo concorrência, replay, pendência obsoleta e esgotamento de retry/rate limit; homologação manual informada com evidência documental pendente.
- **V3.6.3 — Administração e Reset de Senha:** reset manual administrativo, senha temporária exibida uma única vez, `trocaSenhaObrigatoria`, incremento `versaoAutorizacao`, invalidação de tokens, auditoria transacional; homologada em TESTE.
- **V3.6.4 — Trial, Expiração e Bloqueio:** validade comercial/trial, legado preservado, enforcement centralizado, regularização por SUPER_ADMIN; migration `20261111000000_v3_6_4_validade_comercial`; homologada em TESTE.
- **V3.6.6-A — Páginas administrativas:** `/empresas`, `/modulos`, `/configuracoes`; gating por perfil; tratamento P2002 CNPJ; homologada em TESTE.
- **V3.6.6 — Landing Page, Identidade Visual e UX Pública:** landing Enterprise Tech, metadata pt-BR, ícone próprio, CTAs públicos; homologada em TESTE.
- **V3.6.5 — Cadastro Público e Onboarding:** provisionamento transacional, verificação de e-mail, `/cadastro` e `/cadastro/verificar`; migration `20261114000000_v3_6_5_cadastro_publico`; 14 testes integração PostgreSQL real aprovados; homologada em TESTE com ressalvas não bloqueantes registradas.
- **V3.6.7 — Homologação Integrada:** regressão integrada/homologação funcional em TESTE (15/11/2026), gates G1–G8 aprovados; ressalvas de organização Git registradas para consolidação separada.

### Validação/homologação

- Homologação funcional TESTE pós-atualização controlada de 01/12/2026: **realizada pelo usuário**, que confirmou sistema normal e de acordo com as últimas alterações. Registro manual informado; não substitui evidência automatizada; não declara produção atualizada/pronta.

### Limites

- V3.6.2-A comprovada em integração por T1–T5 (PG real, 2026-12-01); T6 mock complementar.
- Nenhuma implantação em produção realizada por esta consolidação.
- Itens A3 pendentes preservados no snapshot A1 (`safety/wip-fechamento-20261201`).

## [2.0.0] - 2026-08-05

### Adicionado

- Arquitetura SaaS multiempresa.
- Isolamento de dados por empresa.
- Contexto empresarial explícito.
- Autenticação JWT.
- RBAC granular por permissões.
- Catálogo de módulos e permissões.
- Gestão de empresas, usuários e módulos.
- Clientes.
- Fornecedores.
- Produtos.
- Categorias de Produtos.
- Marcas.
- Unidades de Medida.
- Depósitos.
- Estoque.
- Movimentações de Estoque.
- Inventários.
- Pedidos de Compra.
- Contas a Pagar.
- Contas a Receber.
- Financeiro.
- Caixas.
- Agenda.
- Ordens de Serviço.
- Vendas.
- Dashboard empresarial.
- Auditoria empresarial e global.
- Sanitização de dados sensíveis da Auditoria.
- Query keys tenant-aware.
- Proteções de concorrência e locks transacionais.
- Seed seguro com autorização explícita.

### Alterado

- Módulos legados migrados para `EmpresaContextoGuard`.
- Controllers migrados para `PermissionsGuard`.
- `SUPER_ADMIN` passou a exigir empresa selecionada em módulos empresariais.
- Frontend migrado para `EmpresaSelecionadaContext`.
- Caches globais substituídos por caches isolados por empresa.
- Numeração de Vendas e Contas a Receber serializada.
- Paginação do histórico de aberturas de Caixa.
- Tratamento de `P2002` refinado.
- Mocks e tipagens dos testes saneados.
- ESLint zerado no backend e frontend.

### Segurança

- Bloqueio de seed em produção.
- Allowlist do banco de teste.
- Remoção de credenciais previsíveis.
- Proteção contra descoberta de recursos de outra empresa.
- Resposta 404 uniforme para recursos externos.
- Locks contendo `empresaId`.
- Ausência de SQL unsafe.
- Sanitização de senha, token, authorization, API keys, cookies, secrets e `DATABASE_URL`.
- Auditoria best-effort sem comprometer a resposta principal.

### Qualidade

- 59 suítes de testes.
- 945 testes aprovados.
- TypeScript backend aprovado.
- TypeScript frontend aprovado.
- Build backend aprovado.
- Build frontend aprovado.
- ESLint backend com zero diagnósticos.
- ESLint frontend com zero diagnósticos.
- 37 migrations aplicadas e schema atualizado.

### Limitações conhecidas

- Módulos Fiscal e Funcionários ainda não implementados funcionalmente.
- Gestão completa de Perfis ainda não possui interface administrativa dedicada.
- Validação E2E visual com navegador ainda é limitada.
- Produção não foi atualizada durante as sprints de encerramento.
- Integrações fiscais, bancárias e externas ficam para versões futuras.
