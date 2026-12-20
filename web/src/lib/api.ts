export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export interface ApiClient {
  get<T = any>(path: string, params?: Record<string, string | number | undefined | null>): Promise<T>;
  post<T = any>(path: string, body?: unknown): Promise<T>;
  patch<T = any>(path: string, body?: unknown): Promise<T>;
  download(path: string, filename: string): Promise<void>;
}

export function createApi(base: string, getToken: () => Promise<string | null>): ApiClient {
  const url = (path: string, params?: Record<string, string | number | undefined | null>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    const q = qs.toString();
    return `${base.replace(/\/$/, '')}${path}${q ? `?${q}` : ''}`;
  };
  const req = async (method: string, path: string, body?: unknown, params?: Record<string, any>) => {
    const token = await getToken();
    const res = await fetch(url(path, params), {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let msg = `שגיאה ${res.status}`;
      try { msg = (await res.json()).error ?? msg; } catch { /* not json */ }
      throw new ApiError(res.status, msg);
    }
    return res;
  };
  return {
    get: async (p, params) => (await req('GET', p, undefined, params)).json(),
    post: async (p, b) => (await req('POST', p, b ?? {})).json(),
    patch: async (p, b) => (await req('PATCH', p, b ?? {})).json(),
    download: async (p, filename) => {
      const blob = await (await req('POST', p, {})).blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
  };
}
