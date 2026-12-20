import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { completeNewPassword, refreshTokens, signIn, tokenClaims, type CognitoConfig, type Tokens } from "./cognitoSrp";

/**
 * Which Node API the browser talks to.
 * - "local": the Vite proxy at /api (local Hono + FastAPI). No sign-in.
 * - "aws": the deployed API Gateway HTTP API, signed in with Cognito (Authorization: Bearer <ID token>).
 *
 * Values are public build-time configuration (apps/web/.env.local); none of them is a secret.
 */
const env = import.meta.env;
export const AWS_CONFIG = {
  apiBaseUrl: (env.VITE_AWS_API_BASE_URL as string | undefined) ?? "https://famg9qopkl.execute-api.ap-south-1.amazonaws.com",
  cognito: {
    region: (env.VITE_COGNITO_REGION as string | undefined) ?? "ap-south-1",
    userPoolId: (env.VITE_COGNITO_USER_POOL_ID as string | undefined) ?? "ap-south-1_p2qWkse7E",
    clientId: (env.VITE_COGNITO_CLIENT_ID as string | undefined) ?? "",
  } satisfies CognitoConfig,
};

/** Hosted builds (Amplify) set VITE_AWS_ONLY=true: there is no local API there, so AWS mode is fixed. */
export const AWS_ONLY = (env.VITE_AWS_ONLY as string | undefined) === "true";

export type ApiMode = "local" | "aws";

interface ApiTarget {
  mode: ApiMode;
  setMode: (mode: ApiMode) => void;
  /** Missing configuration that blocks AWS mode, or null. */
  awsConfigProblem: string | null;
  signedInAs: string | null;
  /** Cognito user id (sub) of the signed-in user. */
  userSub: string | null;
  pendingNewPassword: boolean;
  signIn: (username: string, password: string) => Promise<string | null>;
  setNewPassword: (password: string) => Promise<string | null>;
  signOut: () => void;
  /** Base URL plus headers for the current mode; refreshes the token when it is about to expire. */
  request: (path: string, init?: RequestInit) => Promise<Response>;
  baseLabel: string;
}

const MODE_KEY = "shaadise.web.apiMode.v1";
// Tokens live in sessionStorage: they are dropped when the tab closes, and never written to localStorage.
const TOKENS_KEY = "shaadise.web.auth.v1";

const ApiTargetContext = createContext<ApiTarget | null>(null);

function readTokens(): Tokens | null {
  try {
    const raw = sessionStorage.getItem(TOKENS_KEY);
    return raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    return null;
  }
}

export function ApiTargetProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ApiMode>(() => (AWS_ONLY || localStorage.getItem(MODE_KEY) === "aws" ? "aws" : "local"));
  const [tokens, setTokens] = useState<Tokens | null>(readTokens);
  const [challenge, setChallenge] = useState<{ username: string; session: string } | null>(null);
  const config = AWS_CONFIG.cognito;
  const awsConfigProblem = config.clientId ? null : "Set VITE_COGNITO_CLIENT_ID in apps/web/.env.local (the public Cognito app client ID from Mann's Terraform output) and restart the dev server.";

  useEffect(() => {
    if (tokens) sessionStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
    else sessionStorage.removeItem(TOKENS_KEY);
  }, [tokens]);

  const setMode = useCallback((next: ApiMode) => {
    if (AWS_ONLY) return;
    localStorage.setItem(MODE_KEY, next);
    setModeState(next);
  }, []);

  const doSignIn = useCallback(async (username: string, password: string) => {
    if (awsConfigProblem) return awsConfigProblem;
    try {
      const result = await signIn(config, username.trim(), password);
      if (result.kind === "signed-in") { setTokens(result.tokens); setChallenge(null); return null; }
      setChallenge({ username: result.username, session: result.session });
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Sign-in failed.";
    }
  }, [config, awsConfigProblem]);

  const setNewPassword = useCallback(async (password: string) => {
    if (!challenge) return "Start sign-in again.";
    try {
      setTokens(await completeNewPassword(config, challenge.username, challenge.session, password));
      setChallenge(null);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Could not set the new password.";
    }
  }, [challenge, config]);

  const signOut = useCallback(() => { setTokens(null); setChallenge(null); }, []);

  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    if (mode === "local") return fetch(`/api${path}`, init);
    if (awsConfigProblem) throw new Error(awsConfigProblem);
    let current = tokens;
    if (!current) throw new Error("Sign in to the AWS API first.");
    if (current.expiresAt - Date.now() < 60_000) {
      if (!current.refreshToken) { setTokens(null); throw new Error("Your session expired. Sign in again."); }
      try {
        current = await refreshTokens(config, current.refreshToken);
        setTokens(current);
      } catch (e) {
        setTokens(null);
        throw e;
      }
    }
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${current.idToken}`);
    return fetch(`${AWS_CONFIG.apiBaseUrl}${path}`, { ...init, headers });
  }, [mode, tokens, config, awsConfigProblem]);

  const claims = tokens ? tokenClaims(tokens.idToken) : null;
  const signedInAs = claims ? String(claims.email ?? claims["cognito:username"] ?? claims.sub ?? "signed in") : null;
  const userSub = claims && typeof claims.sub === "string" ? claims.sub : null;

  const value = useMemo<ApiTarget>(() => ({
    mode, setMode, awsConfigProblem, signedInAs, userSub, pendingNewPassword: Boolean(challenge),
    signIn: doSignIn, setNewPassword, signOut, request,
    baseLabel: mode === "local" ? "local Node API (via /api)" : `deployed AWS API (${new URL(AWS_CONFIG.apiBaseUrl).host})`,
  }), [mode, setMode, awsConfigProblem, signedInAs, userSub, challenge, doSignIn, setNewPassword, signOut, request]);

  return <ApiTargetContext.Provider value={value}>{children}</ApiTargetContext.Provider>;
}

export function useApiTarget(): ApiTarget {
  const ctx = useContext(ApiTargetContext);
  if (!ctx) throw new Error("useApiTarget must be used inside <ApiTargetProvider>");
  return ctx;
}
