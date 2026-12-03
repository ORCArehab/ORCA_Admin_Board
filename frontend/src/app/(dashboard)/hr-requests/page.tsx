import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/auth";
import { HrRequestsScreen } from "@/components/hrDocs/HrRequestsScreen";
import { canSee } from "@/lib/access";
import { hrDocsBaseUrl, isHrDocsEnabled } from "@/lib/hrDocs/model";

export const metadata: Metadata = { title: "HR document requests" };

const SIGN_IN_NOTICES: Record<string, string> = {
  invalid: "That sign-in link wasn't valid. Start again with Sign in to HR documents.",
  failed: "Signing in to HR documents didn't work just now. Please try again.",
};

/** HR approvers' queue of employees' requests to view their HR documents (pilot, VPN only). */
export default async function HrRequestsPage({ searchParams }: PageProps<"/hr-requests">) {
  const session = await auth();
  if (!session?.user) redirect("/sign-in");
  if (!isHrDocsEnabled() || !canSee(session.user.roles ?? [], "hr-requests")) notFound();
  const { signin } = await searchParams;
  return (
    <HrRequestsScreen
      baseUrl={hrDocsBaseUrl()}
      signInNotice={typeof signin === "string" ? (SIGN_IN_NOTICES[signin] ?? null) : null}
    />
  );
}
