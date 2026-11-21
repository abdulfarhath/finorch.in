import type { Metadata } from "next";
import { z } from "zod";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Log in" };

// Only same-site paths; anything else goes home (no open redirect).
const nextPath = z.string().regex(/^\/(?![/\\])[\w\-./?=&%]*$/).catch("/");

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <LoginForm next={nextPath.parse(typeof next === "string" ? next : "/")} />;
}
