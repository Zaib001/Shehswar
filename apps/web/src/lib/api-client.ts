/**
 * SHEHSWAR ONE360 - Enterprise API Client
 *
 * Provides type-safe REST communication with the backend API, automatic
 * correlationId generation, compact JWT bearer token attachment, single-flight
 * automatic refresh-token rotation, and safe HTTP 401 / 431 error recovery
 * without JSON parsing crashes or redirect loops.
 */
import { ApiResponse, PaginatedResponse } from '@shehswar/types';

export const TOKEN_STORAGE_KEY = 'shehswar_token';
export const REFRESH_TOKEN_STORAGE_KEY = 'shehswar_refresh_token';
export const ACTIVE_COMPANY_STORAGE_KEY = 'shehswar_active_company';
export const ACTIVE_COMPANY_NAME_STORAGE_KEY = 'shehswar_active_company_name';
export const ACTIVE_COMPANY_BRANDING_KEY = 'shehswar_active_company_branding';

/**
 * Compact access tokens issued by AuthService are ~350-450 bytes.
 * Any stored token above 4 KB (e.g., legacy 19.5 KB tokens containing embedded
 * permission arrays) risks HTTP 431 Request Header Fields Too Large and must be
 * transparently exchanged via /api/v1/auth/refresh before sending API headers.
 */
export const MAX_SAFE_JWT_LENGTH = 4096;

export class ApiHttpError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface ApiRequestOptions {
  omitCompanyHeader?: boolean;
  skipAuthRefresh?: boolean;
}

/**
 * Safely decodes a JWT payload, handling unpadded base64url strings cleanly.
 */
export function decodeJwtPayload(token: string | null): Record<string, any> | null {
  if (!token || typeof token !== 'string') return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const base64Url = parts[1];
    let base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const pad = base64.length % 4;
    if (pad > 0) {
      base64 += '='.repeat(4 - pad);
    }
    const decoded =
      typeof atob === 'function'
        ? atob(base64)
        : Buffer.from(base64, 'base64').toString('binary');
    const jsonPayload = decodeURIComponent(
      decoded
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join(''),
    );
    const parsed = JSON.parse(jsonPayload);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Checks if a JWT token has reached or passed its expiration timestamp.
 */
export function isJwtExpired(token: string | null, skewSeconds = 0): boolean {
  if (!token) return true;
  const parsed = decodeJwtPayload(token);
  if (!parsed) return true;
  if (typeof parsed.exp !== 'number') return false;
  return Math.floor(Date.now() / 1000) + skewSeconds >= parsed.exp;
}

/**
 * Detects legacy bloated JWTs (e.g., 19,501-character tokens carrying full
 * permission arrays) so ApiClient can exchange them via /auth/refresh before
 * Node's 16 KB header limit rejects the request with HTTP 431.
 */
export function isLegacyOversizedJwt(token: string | null): boolean {
  if (!token) return false;
  if (token.length > MAX_SAFE_JWT_LENGTH) return true;
  const parsed = decodeJwtPayload(token);
  if (!parsed) return false;
  return Array.isArray(parsed.permissions) && parsed.permissions.length > 0;
}

/**
 * Safely parses HTTP response text without throwing SyntaxError on empty or
 * plain-text error responses (such as Node.js HTTP 431, 502, 504, or 204).
 */
async function parseResponseBody(res: Response): Promise<{ parsed: any; rawText: string; isJson: boolean }> {
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return { parsed: null, rawText: '', isJson: false };
  }

  const trimmed = rawText.trim();
  if (!trimmed) {
    return { parsed: null, rawText: '', isJson: false };
  }

  try {
    return { parsed: JSON.parse(trimmed), rawText, isJson: true };
  } catch {
    return { parsed: null, rawText: trimmed, isJson: false };
  }
}

function isPublicAuthPath(path: string): boolean {
  return path.includes('/auth/login') || path.includes('/auth/refresh');
}

function buildFriendlyHttpError(status: number, statusText: string, parsed: any, rawText: string): ApiHttpError {
  const code = parsed?.error?.code || parsed?.code;
  const details = parsed?.error?.details || parsed?.details;

  if (status === 431) {
    return new ApiHttpError(
      431,
      'Session header exceeded server size limit (HTTP 431). Your session has been refreshed or reset — please sign in again if prompted.',
      code || 'REQUEST_HEADER_FIELDS_TOO_LARGE',
      details,
    );
  }

  const msg =
    parsed?.error?.message ||
    (Array.isArray(parsed?.message) ? parsed.message.join(', ') : parsed?.message) ||
    (Array.isArray(parsed?.error) ? parsed.error.join(', ') : null) ||
    (rawText && rawText.length < 300 ? rawText : null) ||
    `HTTP ${status}: ${statusText || 'Request failed'}`;

  return new ApiHttpError(status, msg, code, details);
}

export class ApiClient {
  private static refreshPromise: Promise<string | null> | null = null;
  private static isRedirectingToLogin = false;

  private static get baseUrl(): string {
    const envUrl = process.env.NEXT_PUBLIC_API_URL;
    if (envUrl && envUrl.trim().length > 0) {
      return envUrl.replace(/\/$/, '');
    }
    // In browser on Render, automatically route directly to the deployed API
    if (typeof window !== 'undefined') {
      if (window.location.hostname.includes('shehswar-web') || window.location.hostname.includes('onrender.com')) {
        return 'https://shehswar-api.onrender.com';
      }
      return '';
    }
    const serverTarget = process.env.BACKEND_API_URL || process.env.INTERNAL_API_URL;
    if (serverTarget) {
      if (serverTarget.includes('shehswar-api') && !serverTarget.includes('.')) {
        return 'https://shehswar-api.onrender.com';
      }
      return serverTarget.startsWith('http')
        ? serverTarget.replace(/\/$/, '')
        : `http://${serverTarget.replace(/\/$/, '')}`;
    }
    return process.env.NODE_ENV === 'production'
      ? 'https://shehswar-api.onrender.com'
      : 'http://localhost:4000';
  }

  public static resetRedirectGuard(): void {
    this.isRedirectingToLogin = false;
  }

  /**
   * Clears all persisted auth & active company session keys cleanly.
   */
  public static clearAuthStorage(): void {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
    localStorage.removeItem(ACTIVE_COMPANY_STORAGE_KEY);
    localStorage.removeItem(ACTIVE_COMPANY_NAME_STORAGE_KEY);
    localStorage.removeItem(ACTIVE_COMPANY_BRANDING_KEY);
  }

  /**
   * Cleans invalid/expired credentials and redirects to login page ONCE without
   * redirect loops across concurrent API calls.
   */
  public static handleUnauthorized(path?: string, reason: 'expired' | 'token_oversized' = 'expired'): void {
    if (typeof window === 'undefined') return;
    if (path && path.includes('/auth/login')) return;

    this.clearAuthStorage();
    window.dispatchEvent(new CustomEvent('shehswar:auth:expired', { detail: { reason } }));

    const currentPath = window.location.pathname;
    if (currentPath === '/login' || this.isRedirectingToLogin) {
      return;
    }

    this.isRedirectingToLogin = true;
    const params = new URLSearchParams();
    params.set('expired', '1');
    if (reason === 'token_oversized') {
      params.set('reason', 'token_oversized');
    }
    if (currentPath && currentPath.startsWith('/') && currentPath !== '/' && currentPath !== '/login') {
      params.set('next', currentPath);
    }
    window.location.replace(`/login?${params.toString()}`);
  }

  /**
   * Single-flight token refresh using POST /api/v1/auth/refresh.
   * Sends the compact refresh token in the JSON body (NEVER in Authorization header),
   * allowing transparent self-healing even when the stored access token is oversized (19.5 KB).
   *
   * Returns:
   *  - new compact accessToken string on success
   *  - null when no valid refresh token exists or server rejects with 401/403
   * Throws ApiHttpError on transient network / 5xx errors so callers don't wipe valid sessions.
   */
  public static async refreshAccessToken(): Promise<string | null> {
    if (typeof window === 'undefined') return null;

    if (this.refreshPromise) {
      return this.refreshPromise;
    }

    this.refreshPromise = (async () => {
      const storedRefreshToken = localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
      if (!storedRefreshToken || isJwtExpired(storedRefreshToken, 0)) {
        return null;
      }

      const correlationId =
        typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'web-refresh-req';

      let res: Response;
      try {
        res = await fetch(`${this.baseUrl}/api/v1/auth/refresh`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Correlation-ID': correlationId,
          },
          body: JSON.stringify({ refreshToken: storedRefreshToken }),
        });
      } catch (networkErr: any) {
        throw new ApiHttpError(0, networkErr?.message || 'Network error while refreshing session');
      }

      const { parsed, rawText } = await parseResponseBody(res);

      if (res.status === 401 || res.status === 403 || res.status === 400) {
        return null;
      }

      if (!res.ok) {
        throw buildFriendlyHttpError(res.status, res.statusText, parsed, rawText);
      }

      const tokens = parsed?.data || parsed;
      const newAccessToken: string | undefined = tokens?.accessToken;
      const newRefreshToken: string | undefined = tokens?.refreshToken;

      if (!newAccessToken || typeof newAccessToken !== 'string') {
        return null;
      }

      localStorage.setItem(TOKEN_STORAGE_KEY, newAccessToken);
      if (newRefreshToken && typeof newRefreshToken === 'string') {
        localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, newRefreshToken);
      }
      this.isRedirectingToLogin = false;
      window.dispatchEvent(new CustomEvent('shehswar:auth:refreshed'));
      return newAccessToken;
    })().finally(() => {
      this.refreshPromise = null;
    });

    return this.refreshPromise;
  }

  /**
   * Ensures a compact, non-expired access token is available before sending an
   * authenticated request. Transparently refreshes expired or legacy bloated tokens.
   */
  private static async resolveValidAccessToken(
    path: string,
    skipAuthRefresh?: boolean,
  ): Promise<{ token: string | null; blockedOversized: boolean }> {
    if (typeof window === 'undefined' || isPublicAuthPath(path)) {
      return { token: null, blockedOversized: false };
    }

    let token = localStorage.getItem(TOKEN_STORAGE_KEY);
    const hasRefresh = Boolean(localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY));

    const needsRefresh =
      !token || isJwtExpired(token, 30) || isLegacyOversizedJwt(token);

    if (needsRefresh && hasRefresh && !skipAuthRefresh) {
      try {
        const refreshed = await this.refreshAccessToken();
        if (refreshed) {
          return { token: refreshed, blockedOversized: false };
        }
      } catch (err) {
        // Transient network / 5xx refresh failure: fall through to non-oversized token if still valid
        if (token && !isJwtExpired(token, 0) && token.length <= MAX_SAFE_JWT_LENGTH) {
          return { token, blockedOversized: false };
        }
        throw err;
      }
      // Refresh explicitly rejected (401/403)
      token = null;
    }

    // Never send a guaranteed-HTTP-431 legacy bloated token over the wire
    if (token && token.length > MAX_SAFE_JWT_LENGTH) {
      return { token: null, blockedOversized: true };
    }

    if (token && isJwtExpired(token, 0)) {
      return { token: null, blockedOversized: false };
    }

    return { token, blockedOversized: false };
  }

  private static buildHeaders(
    token: string | null,
    customHeaders?: Record<string, string>,
    options?: { omitCompanyHeader?: boolean; isMultipart?: boolean },
  ): Record<string, string> {
    const headers: Record<string, string> = {
      'X-Correlation-ID':
        typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'web-client-req',
      ...customHeaders,
    };

    if (!options?.isMultipart && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (options?.isMultipart) {
      delete headers['Content-Type'];
    }

    if (token && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    if (typeof window !== 'undefined' && !options?.omitCompanyHeader && !headers['X-Company-ID']) {
      const activeCompanyId = localStorage.getItem(ACTIVE_COMPANY_STORAGE_KEY);
      if (activeCompanyId) {
        headers['X-Company-ID'] = activeCompanyId;
      }
    }

    return headers;
  }

  private static async executeRequest<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    params: {
      body?: unknown;
      formData?: FormData;
      headers?: Record<string, string>;
      options?: ApiRequestOptions;
      _retried?: boolean;
    } = {},
  ): Promise<T> {
    const { body, formData, headers: customHeaders, options, _retried } = params;
    const isPublic = isPublicAuthPath(path);

    let accessToken: string | null = null;
    if (!isPublic) {
      const resolved = await this.resolveValidAccessToken(path, options?.skipAuthRefresh);
      if (resolved.blockedOversized) {
        this.handleUnauthorized(path, 'token_oversized');
        throw new ApiHttpError(
          431,
          'Stored session token exceeded safe header size and could not be refreshed. Please sign in again.',
          'TOKEN_OVERSIZED',
        );
      }
      accessToken = resolved.token;
    }

    const requestHeaders = this.buildHeaders(accessToken, customHeaders, {
      omitCompanyHeader: options?.omitCompanyHeader || isPublic,
      isMultipart: Boolean(formData),
    });

    const fetchInit: RequestInit = {
      method,
      headers: requestHeaders,
    };

    if (formData) {
      fetchInit.body = formData;
    } else if (body !== undefined) {
      fetchInit.body = JSON.stringify(body);
    }

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, fetchInit);
    } catch (networkErr: any) {
      throw new ApiHttpError(0, networkErr?.message || 'Unable to reach API server. Please check your connection.');
    }

    // Transparent single-flight refresh & one-time retry on HTTP 401 or HTTP 431
    if ((res.status === 401 || res.status === 431) && !isPublic && !_retried && !options?.skipAuthRefresh) {
      let refreshedToken: string | null = null;
      let transientRefreshError: unknown = null;

      try {
        refreshedToken = await this.refreshAccessToken();
      } catch (err) {
        transientRefreshError = err;
      }

      if (refreshedToken) {
        return this.executeRequest<T>(method, path, {
          ...params,
          _retried: true,
        });
      }

      if (transientRefreshError) {
        throw transientRefreshError;
      }

      const { parsed, rawText } = await parseResponseBody(res);
      this.handleUnauthorized(path, res.status === 431 ? 'token_oversized' : 'expired');
      throw buildFriendlyHttpError(res.status, res.statusText, parsed, rawText);
    }

    const { parsed, rawText } = await parseResponseBody(res);

    if (!res.ok) {
      if ((res.status === 401 || res.status === 431) && !isPublic) {
        this.handleUnauthorized(path, res.status === 431 ? 'token_oversized' : 'expired');
      }
      throw buildFriendlyHttpError(res.status, res.statusText, parsed, rawText);
    }

    if (parsed !== null) {
      return parsed as T;
    }

    return { success: true, data: undefined, meta: {} } as unknown as T;
  }

  static async get<T>(
    path: string,
    headers?: Record<string, string>,
    options?: ApiRequestOptions,
  ): Promise<ApiResponse<T>> {
    return this.executeRequest<ApiResponse<T>>('GET', path, { headers, options });
  }

  static async post<T, B = unknown>(
    path: string,
    body: B,
    headers?: Record<string, string>,
    options?: ApiRequestOptions,
  ): Promise<ApiResponse<T>> {
    return this.executeRequest<ApiResponse<T>>('POST', path, { body, headers, options });
  }

  static async patch<T, B = unknown>(
    path: string,
    body?: B,
    headers?: Record<string, string>,
    options?: ApiRequestOptions,
  ): Promise<ApiResponse<T>> {
    return this.executeRequest<ApiResponse<T>>('PATCH', path, { body, headers, options });
  }

  static async put<T, B = unknown>(
    path: string,
    body?: B,
    headers?: Record<string, string>,
    options?: ApiRequestOptions,
  ): Promise<ApiResponse<T>> {
    return this.executeRequest<ApiResponse<T>>('PUT', path, { body, headers, options });
  }

  static async delete<T, B = unknown>(
    path: string,
    body?: B,
    headers?: Record<string, string>,
    options?: ApiRequestOptions,
  ): Promise<ApiResponse<T>> {
    return this.executeRequest<ApiResponse<T>>('DELETE', path, { body, headers, options });
  }

  static async getPaginated<T>(
    path: string,
    headers?: Record<string, string>,
    options?: ApiRequestOptions,
  ): Promise<PaginatedResponse<T>> {
    return this.executeRequest<PaginatedResponse<T>>('GET', path, { headers, options });
  }

  static async uploadFile<T>(
    path: string,
    formData: FormData,
    customHeaders?: Record<string, string>,
    options?: ApiRequestOptions,
  ): Promise<ApiResponse<T>> {
    return this.executeRequest<ApiResponse<T>>('POST', path, {
      formData,
      headers: customHeaders,
      options,
    });
  }

  /**
   * Fetches an authenticated binary/image resource as an Object URL with full
   * compact-token & 401/431 auto-refresh handling.
   */
  static async fetchBlobUrl(path: string): Promise<string | null> {
    if (!path) return null;
    if (path.startsWith('data:') || path.startsWith('blob:')) return path;
    const isAbsolute = /^https?:\/\//i.test(path);
    const url = isAbsolute ? path : `${this.baseUrl}${path}`;

    const attempt = async (retried: boolean): Promise<string | null> => {
      const { token, blockedOversized } = await this.resolveValidAccessToken(path, retried);
      if (blockedOversized) return null;
      const headers = this.buildHeaders(token, undefined, { isMultipart: true });
      const res = await fetch(url, { headers });
      if ((res.status === 401 || res.status === 431) && !retried) {
        const refreshed = await this.refreshAccessToken().catch(() => null);
        if (refreshed) return attempt(true);
        return null;
      }
      if (!res.ok) return null;
      const blob = await res.blob();
      return URL.createObjectURL(blob);
    };

    try {
      return await attempt(false);
    } catch {
      return null;
    }
  }
}
