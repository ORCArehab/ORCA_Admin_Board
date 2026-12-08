import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { homeFor } from "@/lib/access";

/** No overview page any more: send everyone to the first section their roles open. */
export default async function Home() {
  const session = await auth();
  if (!session?.user) redirect("/sign-in");
  redirect(homeFor(session.user.roles ?? []));
}
