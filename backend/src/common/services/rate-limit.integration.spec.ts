import { ForbiddenException } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import type { Request } from 'express';
import {
  criarClienteIntegracao,
  desconectarClientes,
  obterUrlIntegracao,
  validarClienteIntegracao,
} from '../../usuarios/testing/reset-manual-database-fixtures';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ENDPOINT_RATE_LIMIT,
  JANELA_RATE_LIMIT_MS,
  LIMITE_RATE_LIMIT,
  criarRunId,
  integracaoRateLimitHabilitada,
  ipsSinteticos,
} from '../../auth/testing/recovery-integration-fixtures';
import { IpUtil } from '../utils/ip.util';
import { RateLimitService } from './rate-limit.service';

const executarIntegracao = integracaoRateLimitHabilitada()
  ? describe
  : describe.skip;

type ChaveJanela = {
  clientIp: string;
  endpoint: string;
  windowStart: Date;
};

/** Mesmo alinhamento de janela da implementação de produção. */
function janelaAtual(): Date {
  return new Date(
    Math.floor(Date.now() / JANELA_RATE_LIMIT_MS) * JANELA_RATE_LIMIT_MS,
  );
}

function reqComIp(ip: string): Request {
  return {
    headers: { 'x-sge-validated-ip': ip },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as Request;
}

function mesmaChave(a: ChaveJanela, b: ChaveJanela): boolean {
  return (
    a.clientIp === b.clientIp &&
    a.endpoint === b.endpoint &&
    a.windowStart.getTime() === b.windowStart.getTime()
  );
}

function logEvidencia(cenario: string, dados: Record<string, unknown>): void {
  console.log(`[IT_V362A][${cenario}] ${JSON.stringify(dados)}`);
}

/** Preserva a falha principal e anexa a falha de limpeza como `cause`. */
function anexarCausa(principal: unknown, causa: unknown): Error {
  const erroPrincipal =
    principal instanceof Error ? principal : new Error(String(principal));
  if (!(principal instanceof Error)) {
    (erroPrincipal as Error & { cause?: unknown }).cause = causa;
    return erroPrincipal;
  }
  if (principal.cause === undefined) {
    Object.defineProperty(principal, 'cause', {
      value: causa,
      configurable: true,
      writable: true,
    });
    return principal;
  }
  return new AggregateError([principal, causa], principal.message);
}

/** Aborta se a janela de 15 minutos virou em qualquer ponto de T5. */
function exigirJanelaEsperada(janela: Date, momento: string): void {
  const atual = janelaAtual();
  if (atual.getTime() !== janela.getTime()) {
    throw new Error(
      `A janela de 15 minutos mudou ${momento} (esperada=${janela.toISOString()}, atual=${atual.toISOString()}); repetir a execução.`,
    );
  }
}

executarIntegracao(
  'Rate limit — PostgreSQL real (integração isolada V3.6.2-A)',
  () => {
    jest.setTimeout(180_000);

    let url: string;

    beforeAll(() => {
      url = obterUrlIntegracao();
    });

    it('T5 rate limit persistido limiares', async () => {
      const runId = criarRunId();
      const [ipSequencial, ipConcorrente] = ipsSinteticos(runId);
      if (ipSequencial === ipConcorrente) {
        throw new Error('Os IPs sintéticos de T5 não são distintos.');
      }
      const janelaInicial = janelaAtual();
      const chaves: ChaveJanela[] = [
        {
          clientIp: ipSequencial,
          endpoint: ENDPOINT_RATE_LIMIT,
          windowStart: janelaInicial,
        },
        {
          clientIp: ipConcorrente,
          endpoint: ENDPOINT_RATE_LIMIT,
          windowStart: janelaInicial,
        },
      ];

      let prisma: PrismaClient | undefined;
      let falhouTeste = false;
      let erroDoTeste: unknown;
      // Só libera a limpeza depois de comprovar baseline zero para os IPs
      // exclusivos desta execução. Assim, linhas preexistentes nunca são
      // apagadas e o baseline é preservado em caso de falha.
      let escritaAutorizada = false;

      try {
        prisma = criarClienteIntegracao(url);
        await validarClienteIntegracao(prisma);

        const indice = await prisma.$queryRaw<Array<{ indexname: string }>>`
          SELECT indexname
          FROM pg_indexes
          WHERE schemaname = 'public'
            AND tablename = 'RateLimit'
            AND indexname = 'uq_rate_limit_window'
        `;
        if (indice.length === 0) {
          throw new Error(
            'Índice uq_rate_limit_window ausente; abortando antes de qualquer escrita.',
          );
        }

        // Baseline zero dos IPs exclusivos da execução, antes de qualquer
        // escrita. Qualquer linha aqui é resíduo/interferência e impede o teste.
        const baseline = await prisma.rateLimit.count({
          where: {
            clientIp: { in: [ipSequencial, ipConcorrente] },
            endpoint: ENDPOINT_RATE_LIMIT,
          },
        });
        if (baseline !== 0) {
          throw new Error(
            `Baseline não é zero para os IPs sintéticos de ${runId}: ${baseline} linha(s); abortando antes de qualquer escrita.`,
          );
        }
        escritaAutorizada = true;

        const servico = new RateLimitService(
          prisma as unknown as PrismaService,
          new IpUtil(),
        );

        let sucessosSequenciais = 0;
        let bloqueiosSequenciais = 0;
        for (let i = 0; i < LIMITE_RATE_LIMIT + 1; i += 1) {
          exigirJanelaEsperada(janelaInicial, 'durante a fase sequencial');
          try {
            await servico.checkLimit(
              reqComIp(ipSequencial),
              ENDPOINT_RATE_LIMIT,
              LIMITE_RATE_LIMIT,
            );
            sucessosSequenciais += 1;
          } catch (erro) {
            if (erro instanceof ForbiddenException) {
              bloqueiosSequenciais += 1;
            } else {
              throw erro;
            }
          }
        }
        expect(sucessosSequenciais).toBe(5);
        expect(bloqueiosSequenciais).toBe(1);

        exigirJanelaEsperada(janelaInicial, 'antes da fase concorrente');

        const resultadosConcorrentes = await Promise.allSettled(
          Array.from({ length: LIMITE_RATE_LIMIT + 3 }, () =>
            servico.checkLimit(
              reqComIp(ipConcorrente),
              ENDPOINT_RATE_LIMIT,
              LIMITE_RATE_LIMIT,
            ),
          ),
        );

        // Lê e registra as linhas efetivamente criadas ANTES das assertions
        // finais. Se a janela virar, as chaves reais já estão em `chaves` e a
        // limpeza exata continua possível.
        const linhas = await prisma.rateLimit.findMany({
          where: {
            clientIp: { in: [ipSequencial, ipConcorrente] },
            endpoint: ENDPOINT_RATE_LIMIT,
          },
        });
        for (const linha of linhas) {
          const chave: ChaveJanela = {
            clientIp: linha.clientIp,
            endpoint: linha.endpoint,
            windowStart: linha.windowStart,
          };
          if (!chaves.some((candidata) => mesmaChave(candidata, chave))) {
            chaves.push(chave);
          }
        }

        exigirJanelaEsperada(janelaInicial, 'após a fase concorrente');

        const sucessosConcorrentes = resultadosConcorrentes.filter(
          (resultado) => resultado.status === 'fulfilled',
        ).length;
        const bloqueiosConcorrentes = resultadosConcorrentes.filter(
          (resultado) =>
            resultado.status === 'rejected' &&
            resultado.reason instanceof ForbiddenException,
        ).length;
        expect(resultadosConcorrentes).toHaveLength(8);
        expect(sucessosConcorrentes).toBe(5);
        expect(bloqueiosConcorrentes).toBe(3);
        expect(
          resultadosConcorrentes.every(
            (resultado) =>
              resultado.status === 'fulfilled' ||
              resultado.reason instanceof ForbiddenException,
          ),
        ).toBe(true);

        expect(linhas).toHaveLength(2);
        const linhaSequencial = linhas.find(
          (linha) => linha.clientIp === ipSequencial,
        );
        const linhaConcorrente = linhas.find(
          (linha) => linha.clientIp === ipConcorrente,
        );
        expect(linhaSequencial).toBeDefined();
        expect(linhaConcorrente).toBeDefined();
        expect(linhaSequencial?.count).toBe(6);
        expect(linhaConcorrente?.count).toBe(8);
        expect(linhaSequencial?.clientIp).not.toBe(linhaConcorrente?.clientIp);
        for (const linha of [linhaSequencial, linhaConcorrente]) {
          if (!linha) continue;
          expect(linha.windowEnd.getTime() - linha.windowStart.getTime()).toBe(
            JANELA_RATE_LIMIT_MS,
          );
          expect(linha.windowStart.getTime()).toBe(janelaInicial.getTime());
        }

        logEvidencia('T5', {
          runId,
          ipSequencial,
          ipConcorrente,
          endpoint: ENDPOINT_RATE_LIMIT,
          windowStart: janelaInicial.toISOString(),
          sucessosSequenciais,
          bloqueiosSequenciais,
          sucessosConcorrentes,
          bloqueiosConcorrentes,
          contagemSequencial: linhaSequencial?.count,
          contagemConcorrente: linhaConcorrente?.count,
        });
      } catch (erro) {
        falhouTeste = true;
        erroDoTeste = erro;
      }

      let erroDeLimpeza: unknown;
      try {
        if (prisma && escritaAutorizada) {
          const chavesParaLimpar = new Map<string, ChaveJanela>();
          const registrar = (chave: ChaveJanela): void => {
            const identificador = `${chave.clientIp}|${chave.endpoint}|${chave.windowStart.toISOString()}`;
            chavesParaLimpar.set(identificador, chave);
          };
          for (const chave of chaves) registrar(chave);

          // Qualquer linha remanescente nos IPs exclusivos desta execução
          // pertence ao próprio teste (o baseline zero foi comprovado antes da
          // escrita); registra a chave exata — inclusive de outra janela — para
          // remoção por tripla.
          const remanescentes = await prisma.rateLimit.findMany({
            where: {
              clientIp: { in: [ipSequencial, ipConcorrente] },
              endpoint: ENDPOINT_RATE_LIMIT,
            },
            select: { clientIp: true, endpoint: true, windowStart: true },
          });
          for (const linha of remanescentes) registrar(linha);

          for (const chave of Array.from(chavesParaLimpar.values())) {
            await prisma.rateLimit.deleteMany({
              where: {
                clientIp: chave.clientIp,
                endpoint: chave.endpoint,
                windowStart: chave.windowStart,
              },
            });
          }

          const residuo = await prisma.rateLimit.count({
            where: {
              clientIp: { in: [ipSequencial, ipConcorrente] },
              endpoint: ENDPOINT_RATE_LIMIT,
            },
          });
          if (residuo !== 0) {
            throw new Error(
              `Resíduo após a limpeza de T5: ${residuo} linha(s) para os IPs ${ipSequencial} / ${ipConcorrente}.`,
            );
          }
        }
      } catch (erro) {
        erroDeLimpeza = erro;
      } finally {
        if (prisma) await desconectarClientes([prisma]);
      }

      if (falhouTeste) {
        if (erroDeLimpeza !== undefined) {
          throw anexarCausa(erroDoTeste, erroDeLimpeza);
        }
        throw erroDoTeste instanceof Error
          ? erroDoTeste
          : new Error(
              typeof erroDoTeste === 'string'
                ? erroDoTeste
                : JSON.stringify(erroDoTeste),
            );
      }
      if (erroDeLimpeza !== undefined) {
        throw erroDeLimpeza instanceof Error
          ? erroDeLimpeza
          : new Error(
              typeof erroDeLimpeza === 'string'
                ? erroDeLimpeza
                : JSON.stringify(erroDeLimpeza),
            );
      }
    });
  },
);
