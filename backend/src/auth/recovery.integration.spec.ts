import {
  BadRequestException,
  ConflictException,
  HttpException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import {
  comContextoReset,
  criarContadorTentativas,
  criarObservadorErros,
  obterUrlIntegracao,
} from '../usuarios/testing/reset-manual-database-fixtures';
import {
  IP_AUDITORIA_FIXTURE,
  criarServicoRecuperacaoComEmail,
  criarServicoRecuperacaoComErroNaAuditoria,
  criarServicoRecuperacaoComGanchos,
  criarTokenAtivo,
  integracaoRecuperacaoHabilitada,
  lerEstadoUsuario,
  lerToken,
} from './testing/recovery-integration-fixtures';

const executarIntegracao = integracaoRecuperacaoHabilitada()
  ? describe
  : describe.skip;

const SENHA_VENCEDORA = 'V362aVencedora#12345';
const SENHA_PERDEDORA = 'V362aPerdedora#12345';
const SENHA_REPLAY = 'V362aReplay#12345';
const SENHA_CONSUMO = 'V362aConsumo#12345';
const SENHA_RETRY = 'V362aRetry#12345';

type Sinal = { promessa: Promise<void>; resolver: () => void };

function criarSinal(): Sinal {
  let resolver!: () => void;
  const promessa = new Promise<void>((resolverInterno) => {
    resolver = resolverInterno;
  });
  return { promessa, resolver };
}

/**
 * Limite de espera por sinal/PID. É apenas guarda contra teste pendurado;
 * a prova de concorrência vem de pg_stat_activity/pg_blocking_pids, nunca do
 * tempo decorrido.
 */
async function comLimite<T>(
  promessa: Promise<T>,
  ms: number,
  mensagem: string,
): Promise<T> {
  let temporizador: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promessa,
      new Promise<never>((_, rejeitar) => {
        temporizador = setTimeout(() => rejeitar(new Error(mensagem)), ms);
        temporizador.unref();
      }),
    ]);
  } finally {
    if (temporizador) clearTimeout(temporizador);
  }
}

type ResultadoExecucao<T> =
  | { status: 'sucesso'; valor: T }
  | { status: 'erro'; erro: unknown };

function capturarResultado<T>(
  promessa: Promise<T>,
): Promise<ResultadoExecucao<T>> {
  return promessa.then(
    (valor): ResultadoExecucao<T> => ({ status: 'sucesso', valor }),
    (erro: unknown): ResultadoExecucao<T> => ({ status: 'erro', erro }),
  );
}

function exigirErro<T>(
  resultado: ResultadoExecucao<T>,
): Extract<ResultadoExecucao<T>, { status: 'erro' }> {
  if (resultado.status !== 'erro') {
    throw new Error('Esperava uma falha, mas a operação concluiu com sucesso.');
  }
  return resultado;
}

function exigirSucesso<T>(
  resultado: ResultadoExecucao<T>,
): Extract<ResultadoExecucao<T>, { status: 'sucesso' }> {
  if (resultado.status !== 'sucesso') {
    throw new Error('Esperava sucesso, mas a operação falhou.');
  }
  return resultado;
}

function respostaDe(erro: unknown): Record<string, unknown> {
  if (erro instanceof HttpException) {
    return erro.getResponse() as Record<string, unknown>;
  }
  throw erro;
}

function contarAuditoriasRecuperacao(
  prisma: PrismaClient,
  usuarioId: string,
): Promise<number> {
  return prisma.auditoriaLog.count({
    where: {
      acao: 'REDEFINICAO_SENHA_CONCLUIDA',
      entidade: 'Usuario',
      entidadeId: usuarioId,
    },
  });
}

function logEvidencia(cenario: string, dados: Record<string, unknown>): void {
  console.log(`[IT_V362A][${cenario}] ${JSON.stringify(dados)}`);
}

type SessaoPg = {
  pid: number;
  estado: string | null;
  tipoDeEspera: string | null;
  eventoDeEspera: string | null;
  bloqueadores: number[];
  consulta: string | null;
};

async function lerSessaoPg(
  prisma: PrismaClient,
  pid: number,
): Promise<SessaoPg | null> {
  const [linha] = await prisma.$queryRaw<
    Array<{
      pid: number;
      estado: string | null;
      tipoDeEspera: string | null;
      eventoDeEspera: string | null;
      bloqueadores: string | null;
      consulta: string | null;
    }>
  >`
    SELECT
      a.pid,
      a.state AS "estado",
      a.wait_event_type AS "tipoDeEspera",
      a.wait_event AS "eventoDeEspera",
      array_to_string(pg_blocking_pids(a.pid), ',') AS "bloqueadores",
      a.query AS "consulta"
    FROM pg_stat_activity a
    WHERE a.datname = current_database()
      AND a.pid = ${pid}
  `;
  if (!linha) return null;
  return {
    pid: Number(linha.pid),
    estado: linha.estado,
    tipoDeEspera: linha.tipoDeEspera,
    eventoDeEspera: linha.eventoDeEspera,
    bloqueadores: (linha.bloqueadores ?? '')
      .split(',')
      .filter((valor) => valor.length > 0)
      .map(Number),
    consulta: linha.consulta,
  };
}

function ehLockDeUsuarioForUpdate(consulta: string | null): boolean {
  if (!consulta) return false;
  return /FROM\s+"Usuario"/i.test(consulta) && /FOR\s+UPDATE/i.test(consulta);
}

async function aguardarSobreposicaoDeLocks(
  prisma: PrismaClient,
  pidBloqueado: number,
  pidBloqueador: number,
  timeoutMs = 5_000,
): Promise<SessaoPg> {
  const prazo = Date.now() + timeoutMs;
  let ultima: SessaoPg | null = null;
  for (;;) {
    ultima = await lerSessaoPg(prisma, pidBloqueado);
    if (
      ultima &&
      ultima.tipoDeEspera === 'Lock' &&
      ultima.bloqueadores.includes(pidBloqueador) &&
      ehLockDeUsuarioForUpdate(ultima.consulta)
    ) {
      return ultima;
    }
    if (Date.now() > prazo) {
      throw new Error(
        `Timeout aguardando sobreposição: sessão ${pidBloqueado} não bloqueada por ${pidBloqueador} em "Usuario" (estado=${ultima?.estado ?? 'ausente'}, espera=${ultima?.tipoDeEspera ?? 'nenhuma'}, bloqueadores=[${ultima?.bloqueadores.join(',') ?? ''}]).`,
      );
    }
    await new Promise<void>((resolver) => setTimeout(resolver, 25));
  }
}

async function exigirSessaoDentroDaTransacao(
  prisma: PrismaClient,
  pid: number,
): Promise<void> {
  const sessao = await lerSessaoPg(prisma, pid);
  expect(sessao).not.toBeNull();
  expect(['active', 'idle in transaction']).toContain(sessao?.estado);
  expect(ehLockDeUsuarioForUpdate(sessao?.consulta ?? null)).toBe(true);
}

function erroDeConcorrencia(tentativa: number): Error {
  // clientVersion é obrigatório apenas pelo construtor do Prisma; nenhuma
  // assertion do teste depende dele (ajuste A1).
  if (tentativa === 1) {
    return new Prisma.PrismaClientKnownRequestError('P2034 controlado', {
      code: 'P2034',
      clientVersion: 'integration-test',
      meta: { code: '40001' },
    });
  }
  if (tentativa === 2) {
    return new Prisma.PrismaClientKnownRequestError('P2010/40001 controlado', {
      code: 'P2010',
      clientVersion: 'integration-test',
      meta: { code: '40001' },
    });
  }
  return new Prisma.PrismaClientKnownRequestError('P2010/40P01 controlado', {
    code: 'P2010',
    clientVersion: 'integration-test',
    meta: { code: '40P01' },
  });
}

executarIntegracao(
  'Recuperação de senha — PostgreSQL real (integração isolada V3.6.2-A)',
  () => {
    jest.setTimeout(180_000);

    let url: string;

    beforeAll(() => {
      url = obterUrlIntegracao();
    });

    it('T2 replay sequencial token consumido', async () => {
      await comContextoReset(url, async (contexto) => {
        const token = await criarTokenAtivo(contexto.prisma, contexto.alvo.id);
        const baseline = await lerEstadoUsuario(
          contexto.prisma,
          contexto.alvo.id,
        );
        const tokenAntes = await lerToken(contexto.prisma, contexto.alvo.id);
        const auditoriasAntes = await contarAuditoriasRecuperacao(
          contexto.prisma,
          contexto.alvo.id,
        );
        expect(tokenAntes?.usedAt).toBeNull();
        expect(tokenAntes?.tokenHash).toBe(token.tokenHash);

        const servico = criarServicoRecuperacaoComGanchos(contexto.prisma, {});

        await servico.redefinirSenha(
          token.token,
          SENHA_REPLAY,
          IP_AUDITORIA_FIXTURE,
        );

        const depoisPrimeira = await lerEstadoUsuario(
          contexto.prisma,
          contexto.alvo.id,
        );
        const tokenDepoisPrimeira = await lerToken(
          contexto.prisma,
          contexto.alvo.id,
        );
        const auditoriasDepoisPrimeira = await contarAuditoriasRecuperacao(
          contexto.prisma,
          contexto.alvo.id,
        );

        expect(depoisPrimeira.versaoAutorizacao).toBe(
          baseline.versaoAutorizacao + 1,
        );
        expect(depoisPrimeira.senha).not.toBe(baseline.senha);
        await expect(
          bcrypt.compare(SENHA_REPLAY, depoisPrimeira.senha),
        ).resolves.toBe(true);
        expect(tokenDepoisPrimeira?.usedAt).not.toBeNull();
        expect(tokenDepoisPrimeira?.tokenHash).toBe(token.tokenHash);
        expect(tokenDepoisPrimeira?.pendingTokenHash).toBeNull();
        expect(tokenDepoisPrimeira?.pendingExpiresAt).toBeNull();
        expect(tokenDepoisPrimeira?.pendingRequestId).toBeNull();
        expect(tokenDepoisPrimeira?.pendingCreatedAt).toBeNull();
        expect(auditoriasDepoisPrimeira).toBe(auditoriasAntes + 1);

        const resultadoReplay = await capturarResultado(
          servico.redefinirSenha(
            token.token,
            SENHA_REPLAY,
            IP_AUDITORIA_FIXTURE,
          ),
        );
        const erro = exigirErro(resultadoReplay);
        expect(erro.erro).toBeInstanceOf(BadRequestException);
        expect(respostaDe(erro.erro)).toMatchObject({
          message: 'Este token expirou ou já foi utilizado.',
        });

        const depoisSegunda = await lerEstadoUsuario(
          contexto.prisma,
          contexto.alvo.id,
        );
        const tokenDepoisSegunda = await lerToken(
          contexto.prisma,
          contexto.alvo.id,
        );
        expect(depoisSegunda).toEqual(depoisPrimeira);
        expect(tokenDepoisSegunda).toEqual(tokenDepoisPrimeira);
        expect(
          await contarAuditoriasRecuperacao(contexto.prisma, contexto.alvo.id),
        ).toBe(auditoriasDepoisPrimeira);

        logEvidencia('T2', {
          runId: contexto.runId,
          versaoAntes: baseline.versaoAutorizacao,
          versaoDepois: depoisPrimeira.versaoAutorizacao,
          auditoriasAntes,
          auditoriasDepois: auditoriasDepoisPrimeira,
          replayBloqueado: true,
        });
      });
    });

    it('T1 concorrencia consumo mesmo token', async () => {
      await comContextoReset(url, async (contexto) => {
        const token = await criarTokenAtivo(contexto.prisma, contexto.alvo.id);
        const baseline = await lerEstadoUsuario(
          contexto.prisma,
          contexto.alvo.id,
        );
        const auditoriasAntes = await contarAuditoriasRecuperacao(
          contexto.prisma,
          contexto.alvo.id,
        );

        const primeiraNoLock = criarSinal();
        const segundaIniciouLock = criarSinal();
        const segundaAdquiriuLock = { valor: false };
        let pidPrimeira: number | undefined;
        let pidSegunda: number | undefined;
        let liberarPrimeira!: () => void;
        const pausaPrimeira = new Promise<void>((resolver) => {
          liberarPrimeira = resolver;
        });
        const pendentes: Array<Promise<unknown>> = [];

        try {
          const primeira = capturarResultado(
            criarServicoRecuperacaoComGanchos(
              contexto.prisma,
              {
                aoIniciarTransacao: (pid) => {
                  pidPrimeira = pid;
                },
                aposConcluirQueryRaw: async (indice) => {
                  if (indice !== 1) return;
                  primeiraNoLock.resolver();
                  await pausaPrimeira;
                },
              },
              { tempoMaximoTransacaoMs: 20_000 },
            ).redefinirSenha(
              token.token,
              SENHA_VENCEDORA,
              IP_AUDITORIA_FIXTURE,
            ),
          );
          pendentes.push(primeira);

          await comLimite(
            primeiraNoLock.promessa,
            10_000,
            'A primeira operação não adquiriu o lock do usuário.',
          );

          const segunda = capturarResultado(
            criarServicoRecuperacaoComGanchos(
              contexto.auxiliares[0],
              {
                aoIniciarTransacao: (pid) => {
                  pidSegunda = pid;
                },
                aoIniciarQueryRaw: (indice) => {
                  if (indice === 1) segundaIniciouLock.resolver();
                },
                aposConcluirQueryRaw: (indice) => {
                  if (indice === 1) segundaAdquiriuLock.valor = true;
                },
              },
              { tempoMaximoTransacaoMs: 20_000 },
            ).redefinirSenha(
              token.token,
              SENHA_PERDEDORA,
              IP_AUDITORIA_FIXTURE,
            ),
          );
          pendentes.push(segunda);

          await comLimite(
            segundaIniciouLock.promessa,
            10_000,
            'A segunda operação não iniciou a disputa pelo lock do usuário.',
          );

          if (pidPrimeira === undefined || pidSegunda === undefined) {
            throw new Error('PIDs das transações concorrentes não capturados.');
          }
          expect(pidSegunda).not.toBe(pidPrimeira);

          const sessaoBloqueada = await aguardarSobreposicaoDeLocks(
            contexto.auxiliares[1],
            pidSegunda,
            pidPrimeira,
          );
          await exigirSessaoDentroDaTransacao(
            contexto.auxiliares[1],
            pidPrimeira,
          );
          expect(segundaAdquiriuLock.valor).toBe(false);

          logEvidencia('T1', {
            runId: contexto.runId,
            pidBloqueador: pidPrimeira,
            pidBloqueado: pidSegunda,
            espera: sessaoBloqueada.tipoDeEspera,
            evento: sessaoBloqueada.eventoDeEspera,
            bloqueadores: sessaoBloqueada.bloqueadores,
            consultaBloqueada: sessaoBloqueada.consulta,
          });

          liberarPrimeira();

          const resultados = await Promise.all([primeira, segunda]);
          const sucessos = resultados.filter(
            (resultado) => resultado.status === 'sucesso',
          );
          const falhas = resultados.filter(
            (resultado) => resultado.status === 'erro',
          );
          expect(sucessos).toHaveLength(1);
          expect(falhas).toHaveLength(1);
          exigirSucesso(sucessos[0]);

          const falha = exigirErro(falhas[0]);
          expect(falha.erro).toBeInstanceOf(BadRequestException);
          expect(respostaDe(falha.erro)).toMatchObject({
            message: 'Este token expirou ou já foi utilizado.',
          });

          const alvo = await lerEstadoUsuario(
            contexto.prisma,
            contexto.alvo.id,
          );
          expect(alvo.versaoAutorizacao).toBe(baseline.versaoAutorizacao + 1);
          await expect(
            bcrypt.compare(SENHA_VENCEDORA, alvo.senha),
          ).resolves.toBe(true);
          await expect(
            bcrypt.compare(SENHA_PERDEDORA, alvo.senha),
          ).resolves.toBe(false);

          const tokenFinal = await lerToken(contexto.prisma, contexto.alvo.id);
          expect(tokenFinal?.usedAt).not.toBeNull();
          expect(tokenFinal?.tokenHash).toBe(token.tokenHash);
          expect(
            await contarAuditoriasRecuperacao(
              contexto.prisma,
              contexto.alvo.id,
            ),
          ).toBe(auditoriasAntes + 1);
        } finally {
          liberarPrimeira();
          await Promise.allSettled(pendentes);
        }
      });
    });

    it('T3 pendencia obsoleta nao reativa token', async () => {
      await comContextoReset(url, async (contexto) => {
        const token = await criarTokenAtivo(contexto.prisma, contexto.alvo.id);
        const baseline = await lerEstadoUsuario(
          contexto.prisma,
          contexto.alvo.id,
        );
        const auditoriasAntes = await contarAuditoriasRecuperacao(
          contexto.prisma,
          contexto.alvo.id,
        );

        const emailReservado = criarSinal();
        let liberarSmtp!: () => void;
        const smtpLiberado = new Promise<void>((resolver) => {
          liberarSmtp = resolver;
        });
        const tokenSolicitado = { valor: '' };
        let solicitacao: Promise<ResultadoExecucao<unknown>> | undefined;

        try {
          const servicoSolicitacao = criarServicoRecuperacaoComEmail(
            contexto.prisma,
            {
              sendPasswordResetEmail: async (_email, rawToken) => {
                tokenSolicitado.valor = rawToken;
                emailReservado.resolver();
                await comLimite(
                  smtpLiberado,
                  15_000,
                  'Timeout aguardando liberação do SMTP no T3.',
                );
              },
            },
          );

          solicitacao = capturarResultado(
            servicoSolicitacao.solicitarRecuperacao(
              contexto.alvo.email,
              IP_AUDITORIA_FIXTURE,
            ),
          );

          // O sinal do SMTP é emitido depois do commit da reserva pendente.
          await comLimite(
            emailReservado.promessa,
            10_000,
            'A reserva pendente não foi observada antes da liberação do SMTP.',
          );

          const pendenciaAntesConsumo = await lerToken(
            contexto.prisma,
            contexto.alvo.id,
          );
          expect(pendenciaAntesConsumo?.pendingRequestId).not.toBeNull();
          expect(pendenciaAntesConsumo?.pendingTokenHash).not.toBeNull();
          expect(pendenciaAntesConsumo?.tokenHash).toBe(token.tokenHash);
          expect(pendenciaAntesConsumo?.usedAt).toBeNull();
          expect(tokenSolicitado.valor).not.toBe('');

          // Consome o token ativo antigo enquanto a pendência nova está em voo.
          await criarServicoRecuperacaoComEmail(contexto.prisma, {
            sendPasswordResetEmail: () => Promise.resolve(),
          }).redefinirSenha(token.token, SENHA_CONSUMO, IP_AUDITORIA_FIXTURE);

          const depoisConsumo = await lerToken(
            contexto.prisma,
            contexto.alvo.id,
          );
          expect(depoisConsumo?.usedAt).not.toBeNull();
          expect(depoisConsumo?.tokenHash).toBe(token.tokenHash);
          expect(depoisConsumo?.pendingTokenHash).toBeNull();
          expect(depoisConsumo?.pendingExpiresAt).toBeNull();
          expect(depoisConsumo?.pendingRequestId).toBeNull();
          expect(depoisConsumo?.pendingCreatedAt).toBeNull();

          logEvidencia('T3-antigo', {
            runId: contexto.runId,
            requestIdReservado: pendenciaAntesConsumo?.pendingRequestId,
            tokenHashInalterado: depoisConsumo?.tokenHash === token.tokenHash,
            usedAt: depoisConsumo?.usedAt?.toISOString(),
          });

          liberarSmtp();
          const resultadoSolicitacao = await comLimite(
            solicitacao,
            15_000,
            'A promoção tardia não concluiu dentro do limite.',
          );
          expect(resultadoSolicitacao.status).toBe('sucesso');

          const tokenFinal = await lerToken(contexto.prisma, contexto.alvo.id);
          expect(tokenFinal).toEqual(depoisConsumo);
          expect(tokenFinal?.usedAt?.getTime()).toBe(
            depoisConsumo?.usedAt?.getTime(),
          );

          const usuarioFinal = await lerEstadoUsuario(
            contexto.prisma,
            contexto.alvo.id,
          );
          expect(usuarioFinal.versaoAutorizacao).toBe(
            baseline.versaoAutorizacao + 1,
          );
          await expect(
            bcrypt.compare(SENHA_CONSUMO, usuarioFinal.senha),
          ).resolves.toBe(true);
          expect(
            await contarAuditoriasRecuperacao(
              contexto.prisma,
              contexto.alvo.id,
            ),
          ).toBe(auditoriasAntes + 1);

          logEvidencia('T3', {
            runId: contexto.runId,
            promocaoPerdeuCondicao: true,
            versaoAntes: baseline.versaoAutorizacao,
            versaoDepois: usuarioFinal.versaoAutorizacao,
          });
        } finally {
          liberarSmtp();
          if (solicitacao) await Promise.allSettled([solicitacao]);
        }
      });
    });

    it('T4 esgotamento retry RecoveryService', async () => {
      await comContextoReset(url, async (contexto) => {
        const token = await criarTokenAtivo(contexto.prisma, contexto.alvo.id);
        const baseline = await lerEstadoUsuario(
          contexto.prisma,
          contexto.alvo.id,
        );
        const tokenAntes = await lerToken(contexto.prisma, contexto.alvo.id);
        const auditoriasAntes = await contarAuditoriasRecuperacao(
          contexto.prisma,
          contexto.alvo.id,
        );

        const contador = criarContadorTentativas();
        const observador = criarObservadorErros();
        const servico = criarServicoRecuperacaoComErroNaAuditoria(
          contexto.prisma,
          erroDeConcorrencia,
          contador,
          observador,
        );

        const resultado = await capturarResultado(
          servico.redefinirSenha(
            token.token,
            SENHA_RETRY,
            IP_AUDITORIA_FIXTURE,
          ),
        );
        const erro = exigirErro(resultado);
        expect(erro.erro).toBeInstanceOf(ConflictException);
        expect(respostaDe(erro.erro)).toMatchObject({
          message: 'Alteração concorrente. Tente novamente.',
        });

        expect(contador.total()).toBe(3);
        expect(observador.codigos()).toEqual(['P2034', 'P2010', 'P2010']);
        expect(observador.sqlstates()).toContain('40001');
        expect(observador.sqlstates()).toContain('40P01');

        const usuarioFinal = await lerEstadoUsuario(
          contexto.prisma,
          contexto.alvo.id,
        );
        expect(usuarioFinal).toEqual(baseline);
        const tokenFinal = await lerToken(contexto.prisma, contexto.alvo.id);
        expect(tokenFinal).toEqual(tokenAntes);
        expect(tokenFinal?.usedAt).toBeNull();
        expect(
          await contarAuditoriasRecuperacao(contexto.prisma, contexto.alvo.id),
        ).toBe(auditoriasAntes);

        logEvidencia('T4', {
          runId: contexto.runId,
          transacoesIniciadas: contador.total(),
          codigos: observador.codigos(),
          sqlstates: observador.sqlstates(),
          rollbackIntegral: true,
        });
      });
    });
  },
);
