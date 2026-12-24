import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';

export type TokenProblem = 'EXPIRED' | 'WRONG_AUDIENCE' | 'WRONG_ISSUER' | 'BAD_SIGNATURE' | 'MALFORMED' | 'KEYS_UNAVAILABLE';

export class TokenError extends Error {
  constructor(readonly problem: TokenProblem) {
    super(`Token rejected: ${problem}`);
    this.name = 'TokenError';
  }
}

export interface VerifiedToken {
  sub: string;
  username: string | null;
  /** The OAuth client the token was issued to. */
  client: string;
  scopes: ReadonlySet<string>;
  /** client_id in may_act: who the user allowed to act for them. */
  mayAct: string | null;
  /** client_id in act: who is acting for the user. */
  actor: string | null;
  issuedAt: number;
  expiresAt: number;
}

const clientIdOf = (claim: unknown): string | null => {
  const id = claim !== null && typeof claim === 'object' ? (claim as Record<string, unknown>)['client_id'] : undefined;
  return typeof id === 'string' ? id : null;
};

export const keycloakKeys = (issuer: string): JWTVerifyGetKey =>
  createRemoteJWKSet(new URL(`${issuer}/protocol/openid-connect/certs`), { timeoutDuration: 5000 });

/** Checks signature, algorithm, issuer, audience and lifetime of a Keycloak access token. */
export class TokenVerifier {
  constructor(
    private readonly issuer: string,
    private readonly audience: string,
    private readonly keys: JWTVerifyGetKey,
  ) {}

  async verify(token: string): Promise<VerifiedToken> {
    let p: JWTPayload;
    try {
      ({ payload: p } = await jwtVerify(token, this.keys, {
        issuer: this.issuer,
        audience: this.audience,
        algorithms: ['RS256'],
        clockTolerance: 5,
        requiredClaims: ['sub', 'exp', 'iat', 'azp'],
      }));
    } catch (e) {
      throw new TokenError(problemOf(e));
    }
    // Keycloak marks access tokens "Bearer". ID and refresh tokens must not work here.
    if (p['typ'] !== 'Bearer' || typeof p['azp'] !== 'string' || !p.sub) throw new TokenError('MALFORMED');
    return {
      sub: p.sub,
      username: typeof p['preferred_username'] === 'string' ? p['preferred_username'] : null,
      client: p['azp'],
      scopes: new Set(typeof p['scope'] === 'string' ? p['scope'].split(' ').filter(Boolean) : []),
      mayAct: clientIdOf(p['may_act']),
      actor: clientIdOf(p['act']),
      issuedAt: p.iat!,
      expiresAt: p.exp!,
    };
  }
}

function problemOf(e: unknown): TokenProblem {
  if (e instanceof errors.JWTExpired) return 'EXPIRED';
  if (e instanceof errors.JWTClaimValidationFailed) return e.claim === 'aud' ? 'WRONG_AUDIENCE' : e.claim === 'iss' ? 'WRONG_ISSUER' : 'MALFORMED';
  if (e instanceof errors.JWSSignatureVerificationFailed || e instanceof errors.JWKSNoMatchingKey) return 'BAD_SIGNATURE';
  if (e instanceof errors.JWKSTimeout || !(e instanceof errors.JOSEError) || e.code === 'ERR_JOSE_GENERIC') return 'KEYS_UNAVAILABLE';
  return 'MALFORMED';
}

/** Reads the token from an Authorization header. Returns null when there is none. */
export const bearerToken = (header: string | undefined): string | null => /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i.exec(header ?? '')?.[1] ?? null;
