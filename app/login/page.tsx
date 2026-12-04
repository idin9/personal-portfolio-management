import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { prisma } from "@/lib/db";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";
import { login, register } from "./actions";

// Reads cookies()/searchParams at request time — allowed to be a blocking route
// instead of producing a static shell (this Next version's `instant` config).
export const instant = false;

const MESSAGES: Record<string, string> = {
  wrong: "Incorrect username or password.",
  invite: "Invalid invite code.",
  taken: "That username is already taken.",
  short: "Password must be at least 8 characters.",
  username: "Username must be 3–32 characters: letters, numbers, _ - .",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string; retry?: string; mode?: string }>;
}) {
  await connection(); // everything below (cookies, db, session expiry) is request-time only

  const { error, next, retry, mode } = await searchParams;
  const jar = await cookies();
  if (await verifySessionToken(jar.get(SESSION_COOKIE)?.value)) redirect("/");

  const target = next?.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/";
  // No accounts yet → the only possible screen is registration.
  const registerMode = mode === "register" || (await prisma.user.count()) === 0;
  const inviteRequired = Boolean(process.env.INVITE_CODE);
  const message =
    error === "locked" ? `Too many attempts — wait ${retry ?? "60"} seconds.` : error ? MESSAGES[error] ?? null : null;
  const switchHref = registerMode ? `/login?next=${encodeURIComponent(target)}` : `/login?mode=register&next=${encodeURIComponent(target)}`;

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-full border">
            <Lock className="size-4 text-muted-foreground" />
          </div>
          <CardTitle className="text-lg">Portfolio Manager</CardTitle>
          <CardDescription>
            {registerMode ? "Create an account to open your portfolio" : "Sign in to open your portfolio"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={registerMode ? register : login} className="space-y-4">
            <input type="hidden" name="next" value={target} />
            <div className="grid gap-2">
              <Label htmlFor="username">Username</Label>
              <Input id="username" name="username" autoComplete="username" autoFocus required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={registerMode ? "new-password" : "current-password"}
                required
              />
            </div>
            {registerMode && inviteRequired && (
              <div className="grid gap-2">
                <Label htmlFor="invite">Invite code</Label>
                <Input id="invite" name="invite" autoComplete="off" required />
              </div>
            )}
            {message && (
              <p role="alert" className="text-sm text-destructive">
                {message}
              </p>
            )}
            <Button type="submit" className="w-full">
              {registerMode ? "Create account" : "Sign in"}
            </Button>
          </form>
          <p className="mt-4 text-center text-sm text-muted-foreground">
            <Link href={switchHref} className="underline underline-offset-4 hover:text-foreground">
              {registerMode ? "Have an account? Sign in" : "First time? Create an account"}
            </Link>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
