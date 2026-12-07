import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { canSee } from "@/lib/access";
import { userTokenFor } from "@/lib/apiRoute";
import { handoffCallbackUrl, hrDocsServiceBase, isHrDocsEnabled, isValidHandoffToken } from "@/lib/hrDocs/model";
import { OrcaApiError, orcaApiRequest } from "@/lib/orcaApi";

/**
 * GET /hr-requests/handoff?state=… : the HR documents service sends an HR approver here to sign in.
 * This server asks the ORCA API (with this app's key and the approver's user token, both server-side)
 * for a single-use, 60-second code bound to `state`, then sends the browser to the service's callback.
 * The code is never logged, and the redirect target comes from configuration, never the request.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const redirect = (url: string | URL) => NextResponse.redirect(url, { status: 303, headers: NO_STORE });

export async function GET(request: NextRequest) {
  // The pilot is off: this route doesn't exist (and never asks the ORCA API for anything).
  if (!isHrDocsEnabled()) return new NextResponse("Not found", { status: 404, headers: NO_STORE });
  // A set-but-invalid service address is a visible configuration error, never a fallback.
  const base = hrDocsServiceBase();
  if (!base.ok) return new NextResponse("HR documents isn't configured correctly. Tell IT.", { status: 503, headers: NO_STORE });

  const state = request.nextUrl.searchParams.get("state");
  const page = new URL("/hr-requests", request.nextUrl.origin);
  if (!isValidHandoffToken(state)) {
    page.searchParams.set("signin", "invalid");
    return redirect(page);
  }
  const signIn = new URL("/sign-in", request.nextUrl.origin);
  signIn.searchParams.set("callbackUrl", `/hr-requests/handoff?state=${state}`);

  const session = await auth();
  if (!session?.user) return redirect(signIn);
  if (!canSee(session.user.roles ?? [], "hr-requests")) return new NextResponse("Not found", { status: 404, headers: NO_STORE });
  const userToken = await userTokenFor(request);
  if (!userToken) return redirect(signIn);

  let code: unknown;
  try {
    ({ code } = await orcaApiRequest<{ code?: unknown }>("/v1/identity/handoffs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audience: "hrdocs", state }),
      userToken,
    }));
  } catch (error) {
    if (error instanceof OrcaApiError && error.status === 401) return redirect(signIn);
    console.error("[hr-requests] handoff failed", { status: error instanceof OrcaApiError ? error.status : null });
    page.searchParams.set("signin", "failed");
    return redirect(page);
  }
  if (!isValidHandoffToken(code)) {
    console.error("[hr-requests] handoff returned no usable code");
    page.searchParams.set("signin", "failed");
    return redirect(page);
  }
  return redirect(handoffCallbackUrl(base.baseUrl, code, state));
}
