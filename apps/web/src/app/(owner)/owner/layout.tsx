import type { ReactNode } from "react";
import { OwnerConsole } from "@/components/owner-console";

export default function OwnerLayout({ children }: { children: ReactNode }) {
  return <OwnerConsole>{children}</OwnerConsole>;
}
