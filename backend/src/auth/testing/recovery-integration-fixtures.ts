import { Prisma, PrismaClient } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import type { MailService } from '../../common/services/mail.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  criarContadorTentativas,
  criarObservadorErros,
  lerUsuario,
  type ContadorTentativas,
  type ObservadorErros,
  type UsuarioFixture,
} from '../../usuarios/testing/reset-manual-database-fixtures';
import { RecoveryService } from '../recovery.service';

export const PREFIXO_IT_V362A = 'IT_V362A_';
export const VARIAVEL_HABILITACAO_RECUPERACAO =
  'RUN_RECOVERY_INTEGRATION_TESTS';
export const VARIAVEL_HABILITACAO_RATE_LIMIT =
  'RUN_RATE_LIMIT_INTEGRATION_TESTS';
export const ENDPOINT_RATE_LIMIT = 'auth/esqueci-senha';
export const LIMITE_RATE_LIMIT = 5;
export const JANELA_RATE_LIMIT_MS = 15 * 60 * 1000;
export const IP_AUDITORIA_FIXTURE = '203.0.113.10';

/** Habilitação explícita: somente o valor exato 'true' ativa a suíte. */
export function integracaoRecuperacaoHabilitada(
  valor = process.env[VARIAVEL_HABILITACAO_RECUPERACAO],
): boolean {
  return valor === 'true';
}

export function integracaoRateLimitHabilitada(
  valor = process.env[VARIAVEL_HABILITACAO_RATE_LIMIT],
): boolean {
  return valor === 'true';
}

/** Prefixo único por execução, usado também para derivar IPs sintéticos. */
export function criarRunId(): string {
  return `${PREFIXO_IT_V362A}${randomUUID()}`;
}

/**
 * IPv6 válido exigido por IpUtil (que rejeita o prefixo textual IT_V362A_ no
 * cabeçalho interno). Os dois IPs compartilham o prefixo da execução.
 */
export function ipsSinteticos(runId: string): [string, string] {
  const uuid = runId.startsWith(PREFIXO_IT_V362A)
    ? runId.slice(PREFIXO_IT_V362A.length)
    : runId;
  const hex = uuid.replace(/-/g, '').slice(0, 8).padEnd(8, '0');
  const grupoA = hex.slice(0, 4);
  const grupoB = hex.slice(4, 8);
  return [
    `fd00:362a:${grupoA}:${grupoB}::1`,
    `fd00:362a:${grupoA}:${grupoB}::2`,
  ];
}

export type TokenAtivoFixture = {
  id: string;
  usuarioId: string;
  token: string;
  tokenHash: string;
  expiresAt: Date;
};

export type EstadoToken = {
  id: string;
  userId: string;
  tokenHash: string | null;
  expiresAt: Date | null;
  usedAt: Date | null;
  pendingTokenHash: string | null;
  pendingExpiresAt: Date | null;
  pendingRequestId: string | null;
  pendingCreatedAt: Date | null;
};

export type EstadoUsuario = {
  senha: string;
  versaoAutorizacao: number;
};

/**
 * Cria exatamente uma linha ativa para o usuário fixture e devolve o token
 * bruto. O helper existente criarTokenRecuperacao('ativo') descarta o bruto.
 */
export async function criarTokenAtivo(
  prisma: PrismaClient,
  usuarioId: string,
  token = randomBytes(32).toString('hex'),
): Promise<TokenAtivoFixture> {
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

  const criado = await prisma.passwordResetToken.create({
    data: { userId: usuarioId, tokenHash, expiresAt },
    select: { id: true, userId: true, tokenHash: true, expiresAt: true },
  });

  const total = await prisma.passwordResetToken.count({
    where: { userId: usuarioId },
  });
  if (total !== 1) {
    throw new Error(
      `Esperava exatamente uma linha de PasswordResetToken para ${usuarioId}; encontradas=${total}.`,
    );
  }

  return {
    id: criado.id,
    usuarioId: criado.userId,
    token,
    tokenHash: criado.tokenHash!,
    expiresAt: criado.expiresAt!,
  };
}

export function lerToken(
  prisma: PrismaClient,
  usuarioId: string,
): Promise<EstadoToken | null> {
  return prisma.passwordResetToken.findFirst({ where: { userId: usuarioId } });
}

export async function lerEstadoUsuario(
  prisma: PrismaClient,
  usuarioId: string,
): Promise<EstadoUsuario> {
  const usuario: UsuarioFixture = await lerUsuario(prisma, usuarioId);
  return {
    senha: usuario.senha,
    versaoAutorizacao: usuario.versaoAutorizacao,
  };
}

export type GanchosTransacao = {
  aoIniciarTransacao?: (pid: number) => void;
  aoFalharTransacao?: (erro: unknown) => void;
  aoIniciarQueryRaw?: (indice: number) => void;
  aposConcluirQueryRaw?: (indice: number) => Promise<void> | void;
};

type OpcoesTransacao = {
  maxWait?: number;
  timeout?: number;
  isolationLevel?: Prisma.TransactionIsolationLevel;
};

type OpcoesCliente = {
  instrumentar?: (tx: Prisma.TransactionClient) => Prisma.TransactionClient;
  aoIniciarTransacao?: (pid: number) => void;
  aoFalharTransacao?: (erro: unknown) => void;
  tempoMaximoTransacaoMs?: number;
};

/**
 * Instrumentação das consultas cruas dentro da transação. O índice 1 é o
 * SELECT ... FOR UPDATE sobre "Usuario" e o índice 2 é o FOR UPDATE sobre
 * "PasswordResetToken" em redefinirSenha.
 */
function instrumentarConsultas(
  tx: Prisma.TransactionClient,
  ganchos: GanchosTransacao,
): Prisma.TransactionClient {
  if (!ganchos.aoIniciarQueryRaw && !ganchos.aposConcluirQueryRaw) {
    return tx;
  }

  let consultas = 0;
  return new Proxy(tx, {
    get(alvo, propriedade, receptor): unknown {
      if (propriedade !== '$queryRaw') {
        return Reflect.get(alvo, propriedade, receptor) as unknown;
      }
      const original = Reflect.get(alvo, propriedade, receptor) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      return async (...args: unknown[]): Promise<unknown> => {
        consultas += 1;
        const indice = consultas;
        ganchos.aoIniciarQueryRaw?.(indice);
        const resultado = (await original.apply(alvo, args)) as unknown;
        await ganchos.aposConcluirQueryRaw?.(indice);
        return resultado;
      };
    },
  });
}

function instrumentarAuditoria(
  tx: Prisma.TransactionClient,
  aoCriar: () => never,
): Prisma.TransactionClient {
  return new Proxy(tx, {
    get(alvo, propriedade, receptor): unknown {
      if (propriedade !== 'auditoriaLog') {
        return Reflect.get(alvo, propriedade, receptor) as unknown;
      }
      const auditoria = Reflect.get(alvo, propriedade, receptor) as object;
      return new Proxy(auditoria, {
        get(alvoAuditoria, propAuditoria, receptorAuditoria): unknown {
          if (propAuditoria === 'create') return aoCriar;
          return Reflect.get(
            alvoAuditoria,
            propAuditoria,
            receptorAuditoria,
          ) as unknown;
        },
      });
    },
  });
}

/**
 * Cliente de teste que preserva a transação real e expõe seus ganchos.
 *
 * O alvo do Proxy é o PrismaClient real: todas as delegates (incluindo
 * `passwordResetToken`, consultada por `redefinirSenha` antes da transação) e
 * as demais propriedades são encaminhadas para o cliente real. Apenas
 * `$transaction` é substituído pela versão instrumentada, que mantém
 * BEGIN/COMMIT/ROLLBACK no PostgreSQL real.
 */
function montarClienteRecuperacao(
  prisma: PrismaClient,
  opcoes: OpcoesCliente = {},
): PrismaService {
  const executarTransacao = prisma.$transaction.bind(prisma) as unknown as (
    arg: unknown,
    opcoesTransacao?: OpcoesTransacao,
  ) => Promise<unknown>;
  const instrumentar = opcoes.instrumentar ?? ((tx) => tx);

  const transacaoInstrumentada = (
    arg: unknown,
    opcoesTransacao?: OpcoesTransacao,
  ): Promise<unknown> => {
    const opcoesEfetivas =
      opcoes.tempoMaximoTransacaoMs === undefined
        ? opcoesTransacao
        : {
            ...(opcoesTransacao ?? {}),
            timeout: opcoes.tempoMaximoTransacaoMs,
          };

    const executar = async (): Promise<unknown> => {
      if (typeof arg !== 'function') {
        return executarTransacao(arg, opcoesEfetivas);
      }
      return executarTransacao(async (tx: Prisma.TransactionClient) => {
        const [sessao] = await tx.$queryRaw<Array<{ pid: number }>>`
          SELECT pg_backend_pid()::int AS pid
        `;
        if (!sessao) {
          throw new Error(
            'pg_backend_pid() não retornou a sessão da transação.',
          );
        }
        opcoes.aoIniciarTransacao?.(Number(sessao.pid));
        return (arg as (t: Prisma.TransactionClient) => Promise<unknown>)(
          instrumentar(tx),
        );
      }, opcoesEfetivas);
    };

    return executar().catch((erro: unknown) => {
      opcoes.aoFalharTransacao?.(erro);
      throw erro;
    });
  };

  return new Proxy(prisma, {
    get(alvo, propriedade): unknown {
      if (propriedade === '$transaction') {
        return transacaoInstrumentada;
      }
      const valor = Reflect.get(alvo, propriedade, alvo) as unknown;
      // Funções são ligadas ao cliente real para não perderem o `this` do
      // PrismaClient ao serem acessadas através do Proxy.
      return typeof valor === 'function' ? valor.bind(alvo) : valor;
    },
  }) as unknown as PrismaService;
}

function criarMailStub(
  mail?: Pick<MailService, 'sendPasswordResetEmail'>,
): MailService {
  return {
    sendPasswordResetEmail: () => Promise.resolve(),
    ...(mail ?? {}),
  } as unknown as MailService;
}

export function criarServicoRecuperacaoComGanchos(
  prisma: PrismaClient,
  ganchos: GanchosTransacao,
  opcoes?: { tempoMaximoTransacaoMs?: number },
): RecoveryService {
  return new RecoveryService(
    montarClienteRecuperacao(prisma, {
      instrumentar: (tx) => instrumentarConsultas(tx, ganchos),
      aoIniciarTransacao: ganchos.aoIniciarTransacao,
      aoFalharTransacao: ganchos.aoFalharTransacao,
      tempoMaximoTransacaoMs: opcoes?.tempoMaximoTransacaoMs,
    }),
    criarMailStub(),
    new AuditoriaService(prisma as unknown as PrismaService),
  );
}

/** Serviço real com SMTP controlado por sinal/latch do próprio teste. */
export function criarServicoRecuperacaoComEmail(
  prisma: PrismaClient,
  mailService: Pick<MailService, 'sendPasswordResetEmail'>,
): RecoveryService {
  return new RecoveryService(
    prisma as unknown as PrismaService,
    criarMailStub(mailService),
    new AuditoriaService(prisma as unknown as PrismaService),
  );
}

/**
 * Injeção de erros genuínos dentro da transação real, no ponto em que a
 * auditoria é gravada (após as escritas de senha/token). O retry do
 * RecoveryService é exercitado com rollback efetivo a cada tentativa.
 */
export function criarServicoRecuperacaoComErroNaAuditoria(
  prisma: PrismaClient,
  erroPorTentativa: (tentativa: number) => Error,
  contador: ContadorTentativas,
  observador: ObservadorErros,
): RecoveryService {
  return new RecoveryService(
    montarClienteRecuperacao(prisma, {
      instrumentar: (tx) =>
        instrumentarAuditoria(tx, () => {
          throw erroPorTentativa(contador.total());
        }),
      aoIniciarTransacao: contador.registrar,
      aoFalharTransacao: (erro) => observador.registrar(erro),
    }),
    criarMailStub(),
    new AuditoriaService(prisma as unknown as PrismaService),
  );
}

export { criarContadorTentativas, criarObservadorErros, lerUsuario };
