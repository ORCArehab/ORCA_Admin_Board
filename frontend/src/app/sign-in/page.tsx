import type { Metadata } from "next";
import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { signIn } from "@/auth";
import { PILOT_PROVIDER_ID } from "@/lib/pilotSignInGate";
import { pilotGate } from "@/lib/session";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const { callbackUrl } = await searchParams;
  // Same-site paths only, so the sign-in link can't bounce anyone to another site.
  const pilot = pilotGate();
  const redirectTo = typeof callbackUrl === "string" && callbackUrl.startsWith("/") && !callbackUrl.startsWith("//") ? callbackUrl : "/";

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1>ORCA Admin</h1>
        <p>Rehab operations</p>
        <form
          action={async () => {
            "use server";
            await signIn("google", { redirectTo });
          }}
        >
          <button type="submit" className="button-primary">
            Continue with Google
          </button>
        </form>
        <p className="fine-print">For ORCA admins. Sign in with your ORCA Rehab Google Workspace account.</p>
        {pilot.enabled && (
          <form
            className="pilot-signin"
            data-testid="pilot-signin-form"
            action={async (formData: FormData) => {
              "use server";
              try {
                await signIn(PILOT_PROVIDER_ID, { email: String(formData.get("email") ?? ""), redirectTo });
              } catch (error) {
                // A refused pilot sign-in throws (CredentialsSignin); success throws Next's redirect, which must pass through.
                if (error instanceof AuthError) redirect("/access-denied?error=CredentialsSignin");
                throw error;
              }
            }}
          >
            <strong>HR docs pilot · local only</strong>
            <p>Synthetic @{pilot.emailDomain} accounts on the pilot ORCA API. Not available in production.</p>
            <input name="email" type="email" required placeholder={`someone@${pilot.emailDomain}`} data-testid="pilot-signin-email" />
            <button type="submit" className="button" data-testid="pilot-signin-submit">
              Pilot sign-in
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
