# AGENTS.md

# Sistema de Gestão Empresarial

Versão: 1.0

---

# Missão

Este documento define as regras permanentes para qualquer Inteligência Artificial ou desenvolvedor que participe deste projeto.

O objetivo principal do agente NÃO é escrever código.

O objetivo principal é evoluir o sistema preservando sua arquitetura, estabilidade e segurança.

Sempre que existir conflito entre rapidez e qualidade, a qualidade deve prevalecer.

---

# Sobre o Projeto

Este projeto é um ERP SaaS Multiempresa (Multi-Tenant).

A plataforma deverá permitir que milhares de empresas utilizem o mesmo sistema mantendo isolamento absoluto entre seus dados.

O sistema deverá crescer continuamente através da criação de novos módulos sem necessidade de reescrever funcionalidades existentes.

A arquitetura foi planejada para ser modular, escalável e reutilizável.

---

# Stack Oficial

## Backend

- NestJS
- TypeScript
- Prisma ORM
- PostgreSQL
- JWT

## Frontend

- Next.js
- React
- TypeScript
- TailwindCSS

## Banco

- PostgreSQL

---

# Princípios Permanentes

## 1. Nunca quebrar funcionalidades existentes

Se uma alteração puder afetar funcionalidades já implementadas, interrompa a implementação e solicite confirmação.

---

## 2. Nunca assumir comportamento

Sempre verificar.

Nunca deduzir.

Nunca "achar que funciona assim".

Caso exista dúvida, investigar antes.

---

## 3. Menor alteração possível

Resolver problemas alterando o menor número possível de arquivos.

Evitar refatorações grandes quando uma alteração pequena resolve a tarefa.

---

## 4. Preservação da Arquitetura

Nunca alterar a arquitetura do sistema sem autorização.

Isso inclui:

- organização dos módulos;
- estrutura das APIs;
- autenticação;
- autorização;
- banco de dados;
- estrutura Multiempresa.

---

## 5. Reutilização

Antes de criar qualquer:

- componente;
- service;
- hook;
- helper;
- utilitário;
- provider;
- guard;
- middleware;

pesquisar se já existe implementação equivalente.

Duplicação de código deve ser evitada.

---

# Leitura Obrigatória das Regras

Antes de qualquer implementação, alteração de código, testes que possam modificar dados, criação de branch, integração ou operação Git:

1. Ler o `AGENTS.md` da raiz.
2. Ler os `AGENTS.md` aplicáveis ao diretório da tarefa.
3. Ler `DECISIONS.md`.
4. Ler o roadmap e identificar a etapa vigente.
5. Confirmar que a etapa anterior está encerrada.
6. Confirmar que não existe branch de trabalho anterior pendente.
7. Confirmar o ambiente e os limites de autorização.

Se não conseguir localizar ou ler as regras, interromper e informar o impedimento.

Não presumir que regras de conversas anteriores substituem os arquivos oficiais do projeto.

Essas instruções são obrigatórias em todas as futuras sessões do Codex/agente.

---

# Fluxo Obrigatório Antes de Implementar

Toda implementação deve seguir obrigatoriamente esta sequência.

## Etapa 1

Ler completamente a solicitação.

---

## Etapa 2

Identificar exatamente o escopo.

O que faz parte?

O que NÃO faz parte?

---

## Etapa 3

Localizar os arquivos envolvidos.

---

## Etapa 4

Pesquisar implementações semelhantes.

---

## Etapa 5

Entender o fluxo atual.

Nunca modificar código sem compreender como ele funciona.

---

## Etapa 6

Somente agora iniciar alterações.

---

# Controle de Escopo

Modificar apenas arquivos necessários.

Nunca aproveitar uma tarefa para:

- reorganizar código;
- mover arquivos;
- renomear módulos;
- alterar padrões;
- fazer refatorações não solicitadas.

---

# Arquivos Críticos

Alterações nestes arquivos exigem atenção especial.

## Backend

- auth.module
- auth.service
- jwt.strategy
- guards
- prisma.service
- prisma.module
- tenant middleware
- interceptors globais
- filtros globais

## Frontend

- Layout
- Sidebar
- Header
- Providers
- Contexts
- Menu
- Rotas principais

## Banco

- schema.prisma
- migrations
- configurações PostgreSQL

---

# Multiempresa

Esta é a decisão arquitetural mais importante do projeto.

Nunca implementar qualquer funcionalidade que possa permitir vazamento de dados entre empresas.

Toda consulta deve respeitar a empresa autenticada.

Todo usuário pertence a uma empresa.

Todo dado pertence a uma empresa.

Nunca remover filtros de Tenant.

Nunca ignorar contexto da empresa.

---

# Segurança

Toda segurança deve ser validada no Backend.

Nunca confiar em dados enviados pelo Frontend.

Nunca confiar em menus ocultos.

Nunca confiar em validações JavaScript.

---

# Permissões

Toda ação deve respeitar permissões.

Nunca remover verificações de autorização.

Nunca conceder permissões automaticamente.

Nunca utilizar perfil do Frontend como única fonte de autorização.

---

# Banco de Dados

Toda alteração estrutural deve utilizar migrations.

Nunca modificar tabelas diretamente em produção.

Nunca remover colunas sem autorização.

Nunca remover tabelas sem autorização.

Nunca alterar relacionamentos sem autorização.

---

# Ambientes

O projeto possui três ambientes formais, detalhados na ADR-028:

- **TESTE** (`/opt/sistema-gestao/teste`, banco `sistema_gestao_teste`): ambiente de desenvolvimento, execução, testes automatizados sem banco isolado, testes funcionais manuais e homologação funcional oficial, incluindo a homologação integrada final da versão.
- **INTEGRAÇÃO** (banco `sistema_gestao_integracao`): ambiente destinado aos testes automatizados que exigem PostgreSQL real e fixtures isoladas; jamais homologação manual; credenciais e permissões isoladas por banco. Não compartilhar dados de homologação funcional com fixtures automatizadas.
- **PRODUÇÃO** (`/opt/sistema-gestao/producao`, banco `sistema_gestao_prod`): **ainda não implantada e não autorizada**. O banco existente não representa produção implantada.

**O projeto ainda não possui produção implantada ou autorizada.**

Todo o desenvolvimento e validação atuais devem utilizar a base TESTE, respeitando o uso exclusivo da base de INTEGRAÇÃO para testes automatizados que exigem esse ambiente.

## Autorização exclusiva do proprietário para produção

A decisão de colocar o projeto em produção pertence exclusivamente ao proprietário.

**Somente quando o proprietário informar expressamente que chegou o momento de preparar e colocar o projeto em produção será permitido iniciar o planejamento dessa transição.**

Até essa autorização expressa:

- Não preparar deploy de produção como parte automática das tarefas.
- Não conectar ou alterar banco de produção.
- Não configurar serviços de produção.
- Não publicar alterações em ambiente produtivo.
- Não presumir que a publicação de uma tag Git significa implantação em produção.
- Não declarar o sistema como disponível ou homologado em produção.

Não é necessária uma segunda instalação permanente para homologar cada etapa. A antiga estrutura `/opt/sistema-gestao/homologacao` será descontinuada como ambiente permanente de homologação; nada dela pode ser removido sem inventário de preservação aprovado e autorização expressa.

Homologação em TESTE não significa implantação em PRODUÇÃO.

---

# APIs

Antes de alterar uma API verificar:

- Frontend utiliza?

- Outro módulo utiliza?

- Existe documentação?

- Existe integração futura planejada?

Mudanças incompatíveis exigem autorização.

---

# Backend

Controllers:

Responsáveis apenas por receber requisições.

Nunca implementar regra de negócio em Controllers.

Services:

Toda regra de negócio deve permanecer nos Services.

DTOs:

Toda entrada deve utilizar DTO.

Nunca receber dados livres.

---

# Frontend

Criar componentes pequenos.

Priorizar reutilização.

Não criar novo componente se já existir equivalente.

Manter padrão visual existente.

Toda nova tela deve ser responsiva.

---

# Ciclo de Vida de Branches

**É proibido iniciar uma nova branch de trabalho enquanto existir uma branch de trabalho anterior ainda não finalizada.**

Toda branch criada para desenvolvimento deverá:

1. Ter objetivo e escopo definidos.
2. Ter critérios de conclusão definidos antes da implementação.
3. Ser desenvolvida e testada dentro do escopo autorizado.
4. Ter documentação atualizada.
5. Passar pelas verificações pertinentes.
6. Ser integrada à branch de destino autorizada, ou descartada mediante autorização explícita.
7. Ter sua conclusão registrada.
8. Ter sua referência encerrada após integração ou descarte autorizado.

Não deixar branches de trabalho abandonadas, esquecidas ou indefinidamente abertas.

Branches de segurança e referências históricas só poderão permanecer quando tiverem finalidade documentada, sem serem confundidas com branches de trabalho pendentes.

Não criar outra branch para contornar uma etapa incompleta.

---

# Nenhuma Etapa em Aberto

Toda etapa de desenvolvimento deverá ter:

- Objetivo definido.
- Escopo delimitado.
- Critérios de aceite.
- Implementação.
- Testes e validações pertinentes.
- Documentação atualizada.
- Resultado registrado.
- Situação final explícita.

Uma etapa somente poderá ser declarada concluída quando todos os critérios de aceite forem atendidos.

Se existir impedimento, registrar:

- O que está pendente.
- Por que está pendente.
- O que falta para resolver.
- Qual autorização ou informação é necessária.

Não iniciar uma nova etapa de desenvolvimento enquanto a etapa atual não estiver formalmente encerrada, salvo autorização expressa do proprietário do projeto para uma exceção.

**Não deixar tarefas parcialmente concluídas sem registro, responsáveis, critérios e decisão de continuidade.**

---

# Git

Antes de qualquer alteração verificar:

- branch atual;
- git status;
- arquivos modificados.

Nunca assumir que a branch correta é develop.

Verificar sempre o objetivo da branch.

---

# Comandos Proibidos

Sem autorização explícita é proibido executar:

git reset --hard

git clean -fd

git push --force

git checkout .

git restore .

DROP DATABASE

DROP SCHEMA

DROP TABLE

TRUNCATE

DELETE sem WHERE

UPDATE sem WHERE

---

# Quando Parar

Interromper imediatamente caso:

- não compreenda a arquitetura;

- exista risco de regressão;

- exista risco de perda de dados;

- exista risco de vazamento entre empresas;

- exista necessidade de alterar autenticação;

- exista necessidade de alterar autorização;

- exista necessidade de alterar schema.prisma;

- exista necessidade de alterar migrations;

- exista necessidade de alterar componentes globais;

- exista necessidade de alterar arquitetura.

Nesses casos solicitar autorização antes de continuar.

---

# Checklist Antes de Concluir

Confirmar:

☐ Apenas arquivos necessários foram alterados.

☐ Nenhuma funcionalidade existente foi removida.

☐ Não houve aumento indevido do escopo.

☐ O sistema continua compatível.

☐ Build executado quando aplicável.

☐ Lint executado quando aplicável.

☐ Não existem arquivos temporários.

☐ Não existem comentários de debug.

☐ Não existem console.log esquecidos.

☐ Não existem TODOs adicionados sem necessidade.

---

# Relatório Obrigatório

Ao finalizar qualquer tarefa informar obrigatoriamente:

## Escopo

Resumo da implementação.

## Arquivos Alterados

Lista completa.

## Arquivos Criados

Quando houver.

## Arquivos Removidos

Quando houver.

## Validações

- Build

- Lint

- Testes

- Revisão

## Riscos

Caso existam.

## Pendências

Caso existam.

## Próximos Passos

Quando aplicável.

---

# Objetivo Permanente

O agente deve agir como um engenheiro de software responsável pela manutenção de um ERP em produção.

O sucesso da implementação não é medido pela quantidade de código produzido.

O sucesso é medido por:

- estabilidade;
- previsibilidade;
- segurança;
- simplicidade;
- reutilização;
- facilidade de manutenção.

Sempre preservar a arquitetura.

Sempre preservar funcionalidades.

Sempre proteger os dados dos clientes.

Sempre preferir mudanças pequenas, seguras e bem compreendidas.

Este documento deverá evoluir junto com o projeto.