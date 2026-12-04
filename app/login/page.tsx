import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";
import { login } from "./actions";

// Reads cookies()/searchParams at request time — allowed to be a blocking route
// instead of producing a static shell (this Next version's `instant` config).
export const instant = false;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string; retry?: string }>;
}) {
  const expected = process.env.APP_PASSWORD;
  if (!expected) redirect("/"); // auth disabled

  await connection(); // everything below (cookies, session expiry) is request-time only

  const { error, next, retry } = await searchParams;
  const jar = await cookies();
  if (await verifySession(jar.get(SESSION_COOKIE)?.value, process.env.SESSION_SECRET || expected)) redirect("/");

  const target = next?.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/";
  const message =
    error === "locked" ? `Too many attempts — wait ${retry ?? "60"} seconds.` : error === "wrong" ? "Incorrect password — try again." : null;

  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="space-y-1 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-full border">
            <Lock className="size-4 text-muted-foreground" />
          </div>
          <CardTitle className="text-lg">Portfolio Manager</CardTitle>
          <CardDescription>Enter the password to open your portfolio</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={login} className="space-y-4">
            <input type="hidden" name="next" value={target} />
            <div className="grid gap-2">
              <Label htmlFor="password">Password</Label>
              <Input id="password" name="password" type="password" autoComplete="current-password" autoFocus required />
            </div>
            {message && (
              <p role="alert" className="text-sm text-destructive">
                {message}
              </p>
            )}
            <Button type="submit" className="w-full">
              Sign in
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
