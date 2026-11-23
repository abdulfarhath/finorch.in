import { redirect } from "next/navigation";
import { apiKeys, inArray } from "@orchesh/db";
import { withRequestUser } from "@/lib/session";

/**
 * Landing after sign-in (FX8.6 / D-28): a user with no usable API key (active or spare) goes to /welcome, everyone
 * else to the command deck. Sign-up's email link lands on /welcome directly.
 */
export default async function AfterLogin() {
  const hasKey = await withRequestUser(async (tx) =>
    (await tx.select({ id: apiKeys.id }).from(apiKeys).where(inArray(apiKeys.status, ["active", "spare"])).limit(1)).length > 0);
  redirect(hasKey ? "/" : "/welcome");
}
