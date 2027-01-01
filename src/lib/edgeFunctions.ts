import { supabase } from "@/integrations/supabase/client";

export interface EdgeFunctionError extends Error {
  code?: string;
}

/** Invoke a Supabase edge function and surface error messages + structured errorCode from the response body. */
export async function invokeEdgeFunction<T = unknown>(
  name: string,
  options?: { body?: Record<string, unknown> | FormData },
): Promise<T> {
  const { data, error, response } = await supabase.functions.invoke(name, options);

  if (error) {
    let message = error.message || `Edge function "${name}" failed`;
    let errorCode: string | undefined;
    if (response) {
      try {
        const body = await response.clone().json();
        if (body?.error) message = String(body.error);
        if (body?.errorCode) errorCode = String(body.errorCode);
      } catch {
        /* ignore parse errors */
      }
    }
    const err: EdgeFunctionError = new Error(message);
    if (errorCode) err.code = errorCode;
    throw err;
  }

  if (data && typeof data === "object" && "error" in data && (data as { error?: string }).error) {
    const payload = data as { error: string; errorCode?: string };
    const err: EdgeFunctionError = new Error(String(payload.error));
    if (payload.errorCode) err.code = String(payload.errorCode);
    throw err;
  }

  return data as T;
}
