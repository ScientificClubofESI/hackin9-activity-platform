"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { Button, startNavigationProgress } from "@/components/ui";
import { apiFetch } from "@/lib/api/client";
import { UI_TEXT } from "@/lib/i18n";

export interface LogoutButtonProps {
  className?: string;
}

export function LogoutButton({ className = "" }: LogoutButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleLogout() {
    setLoading(true);
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
      startNavigationProgress();
      router.push("/");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button
      variant="ghost"
      size="md"
      onClick={handleLogout}
      loading={loading}
      className={className}
    >
      <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{UI_TEXT.common.logout}</span>
    </Button>
  );
}
