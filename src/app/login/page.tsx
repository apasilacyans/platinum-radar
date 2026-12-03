// src/app/login/page.tsx
import { AuthForm } from "@/components/AuthForm";
import { loginAction } from "@/lib/auth/actions";

export default function LoginPage() {
  return <AuthForm action={loginAction} title="Log in" intro="Platinum Radar" submitLabel="Log in" passwordAutoComplete="current-password" />;
}
